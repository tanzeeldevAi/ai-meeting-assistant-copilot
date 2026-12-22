'use strict';
// A single trailing task groups short transcript fragments. The first response
// is immediate. Replies to typed questions never use this timer.
class Pace {
  constructor(now = Date.now) { this.now = now; this.clear(); }
  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.pending = [];
    this.last = null;
    this.send = null;
    this.context = null;
  }
  setInterval(seconds) {
    this.gap = Math.max(0,Math.min(60, Number(seconds) || 0)) * 1000;
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending.length) return;
    const wait = this.last === null ? 0 : this.last + this.gap - this.now();
    if (wait > 0) this.timer = setTimeout(() => this.flush(), wait);
    else this.flush();
  }
  flush() {
    this.timer = null;
    if (!this.pending.length) return;
    const batch = this.pending.splice(0).join(' ');
    if (this.send(batch, this.context) != null) this.last = this.now();
  }
  add(text, context, seconds, send) {
    if (!this.pending.length) this.context = context;
    this.send = send;
    this.pending.push(text);
    this.setInterval(seconds);
  }
}

module.exports = { Pace };
