'use strict';
/**
 * Can Meeting Copilot reach Google Gemini, and how fast do answers stream?
 *
 *   node tools/check-gemini.js
 */
const store = require('../src/main/store');
const { GeminiEngine } = require('../src/main/gemini');

function line() { console.log('  ' + '-'.repeat(66)); }

(async () => {
  console.log('');
  console.log('  Meeting Copilot - Google Gemini connection check');
  line();
  const s = store.getSettings().brain;
  const e = new GeminiEngine(s);
  if (!e.configured) {
    console.log('  No Gemini API key is set.');
    console.log('');
    console.log('  Get a key from https://aistudio.google.com/apikey and paste it into');
    console.log('  Dashboard -> Settings -> Gemini API key.');
    console.log('');
    process.exit(1);
  }
  console.log('  Model :', e.model);
  console.log('  Key   : set (' + e.apiKey.slice(0, 6) + '…)');
  line();

  e.setSystem('You help someone answer live in a meeting. Reply in one short spoken sentence.');
  for (let i = 0; i < 2; i++) {
    const t0 = Date.now();
    let ttft = 0;
    try {
      const text = await e.send(
        'THEY JUST SAID: Can you start next week?\nWrite what my person should say back.',
        () => { if (!ttft) ttft = Date.now() - t0; }
      );
      console.log(`  answer ${i + 1}: first word ${ttft || (Date.now() - t0)} ms | complete ${Date.now() - t0} ms  "${text.slice(0, 70)}"`);
    } catch (err) {
      console.log('  RESULT: cannot reach Gemini');
      console.log('  reason:', err.message);
      console.log('');
      process.exit(1);
    }
  }
  line();
  console.log('  RESULT: Google Gemini is working.');
  console.log('');
})();
