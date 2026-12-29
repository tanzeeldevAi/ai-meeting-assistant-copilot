'use strict';
/**
 * Google Gemini brain, through the Gemini REST API (Google AI Studio).
 *
 * Streams responses over Server-Sent Events using Node's built-in fetch so no
 * extra SDK package is required. Supports a free-tier or pay-as-you-go key
 * from aistudio.google.com (or GEMINI_API_KEY / GOOGLE_API_KEY in the env).
 *
 * Stateless, like the OpenAI engine: every request carries the brief and the
 * recent transcript, so there is no session to keep warm or resynchronise.
 */

const DEFAULT_MODEL = 'gemini-2.5-flash';
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

class GeminiEngine {
  constructor(settings = {}, log = () => {}) {
    this.apiKey = (settings.geminiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
    this.model = (settings.geminiModel || '').trim() || DEFAULT_MODEL;
    this.log = log;
    this.system = '';
    this._abort = null;
  }

  get configured() {
    return !!this.apiKey;
  }

  setSystem(system) {
    this.system = system || '';
  }

  /** Cancel an in-flight answer -- used when a newer question arrives. */
  abort() {
    if (this._abort) {
      try { this._abort.abort(); } catch { /* already gone */ }
      this._abort = null;
    }
  }

  /**
   * Stream one completion.
   * onDelta(chunk, full) is called as text arrives; resolves with the full text.
   */
  async send(userText, onDelta, opts = {}) {
    if (!this.configured) {
      throw new Error('No Gemini API key set. Add one in Dashboard - Settings.');
    }

    this.abort();
    const controller = new AbortController();
    this._abort = controller;

    const requestedMax = opts.maxTokens || 400;
    const generationConfig = {
      temperature: opts.temperature != null ? opts.temperature : 0.4,
      maxOutputTokens: requestedMax,
    };

    if (opts.json) {
      generationConfig.responseMimeType = 'application/json';
    }

    // Gemini 2.5 models include thinking tokens inside maxOutputTokens.
    // - On 2.5 Flash, disable thinking for live answers (lowest TTFT).
    // - On 2.5 Pro, thinking cannot be 0 (minimum is 128), so pin to 128 for
    //   live answers and add token headroom so thinking never truncates output.
    // - For deep one-shot tasks (disableThinking: false), cap thinking at 1024
    //   and ensure plenty of output token headroom for full JSON replies.
    if (/^gemini-2\.5-flash/i.test(this.model)) {
      if (opts.disableThinking !== false) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      } else {
        generationConfig.thinkingConfig = { thinkingBudget: 1024 };
        generationConfig.maxOutputTokens = Math.max(requestedMax + 1024, 2048);
      }
    } else if (/^gemini-2\.5-pro/i.test(this.model)) {
      const budget = opts.disableThinking !== false ? 128 : 1024;
      generationConfig.thinkingConfig = { thinkingBudget: budget };
      generationConfig.maxOutputTokens = Math.max(requestedMax + budget + 128, opts.disableThinking === false ? 2048 : requestedMax + 256);
    }

    const body = {
      contents: [
        { role: 'user', parts: [{ text: userText }] },
      ],
      generationConfig,
    };
    if (this.system) {
      body.systemInstruction = { parts: [{ text: this.system }] };
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch { /* ignore */ }
    }, opts.timeoutMs || 45000);

    const url = `${BASE_URL}/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      this._abort = null;
      if (timedOut) throw new Error('Gemini took too long to respond.');
      if (e.name === 'AbortError') return '';
      throw new Error('Could not reach Gemini: ' + (e.message || e));
    }

    if (!res.ok) {
      clearTimeout(timer);
      this._abort = null;
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
      if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|invalid api key/i.test(detail)) {
        throw new Error(`Gemini rejected the API key (${res.status}). Check it in Settings.`);
      }
      if (res.status === 429) {
        throw new Error('Gemini rate limit or quota exceeded (429). ' + detail);
      }
      throw new Error('Gemini request failed (' + res.status + '). ' + detail);
    }

    // Server-sent events: "data: {json}\n\n".
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let blockReason = '';
    let streamError = '';

    const handleLine = (line) => {
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      try {
        const j = JSON.parse(payload);
        if (j.error) {
          streamError = (j.error.message || JSON.stringify(j.error)).slice(0, 200);
          return;
        }
        if (j.promptFeedback && j.promptFeedback.blockReason) {
          blockReason = j.promptFeedback.blockReason;
        }
        const cand = j.candidates && j.candidates[0];
        if (!cand) return;
        if (cand.finishReason === 'SAFETY' || cand.finishReason === 'RECITATION' || cand.finishReason === 'PROHIBITED_CONTENT') {
          blockReason = blockReason || cand.finishReason;
        }
        const parts = cand.content && cand.content.parts;
        if (!Array.isArray(parts)) return;
        let piece = '';
        for (const part of parts) {
          if (part && !part.thought && typeof part.text === 'string') piece += part.text;
        }
        if (piece) {
          full += piece;
          if (onDelta) onDelta(piece, full);
        }
      } catch {
        // A partial JSON chunk split across reads; the next loop completes it.
      }
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          handleLine(buffer.slice(0, nl).trim());
          buffer = buffer.slice(nl + 1);
        }
      }
      if (buffer.trim()) handleLine(buffer.trim());
    } catch (e) {
      if (timedOut) throw new Error('Gemini took too long to respond.');
      if (e.name !== 'AbortError') throw e;
    } finally {
      clearTimeout(timer);
      this._abort = null;
    }

    if (streamError && !full) throw new Error('Gemini stream error: ' + streamError);
    if (blockReason && !full) throw new Error(`Gemini blocked the response (${blockReason}).`);

    return full.trim();
  }
}

module.exports = { GeminiEngine, DEFAULT_MODEL, BASE_URL };
