// JSON-RPC access. Three sources share one interface, `call(method, params)`:
//   HttpRpc   a live endpoint
//   Recorder  wraps another source and keeps every answer
//   Replay    answers from a recording, with no network at all

// Public endpoints answer 429, 502, 503 or 504 now and then, or say "rate limit" in a JSON-RPC
// error. With `retries` set, such an answer is asked again after a pause; any other error is
// final at once. The default is no retry, which is what a local node wants.
const BUSY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_PAUSE_MS = 30000;
const CALM_RUN = 25;
const BUSY_WORDS = /rate.?limit|too many requests|timeout|timed out|temporar|try again|busy|overload/i;

export class HttpRpc {
  constructor(url, { retries = 0, pauseMs = 400, timeoutMs = 15000, parallel = 8, sleep, now } = {}) {
    this.url = url;
    this.id = 0;
    this.retries = retries;
    this.pauseMs = pauseMs;
    this.timeoutMs = timeoutMs;
    this.sleep = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = now ?? (() => Date.now());
    this.retried = 0;
    // How many requests may be out at once. Each busy answer halves it, down to one. A run of
    // answers without trouble widens it again, one step at a time, and closes the gap.
    this.parallel = parallel;
    this.widest = parallel;
    this.calm = 0;
    this.out = 0;
    this.waiting = [];
    // After a busy answer, requests also start at least this far apart.
    this.gapMs = 0;
    this.nextStart = 0;
  }

  async slot() {
    while (this.out >= this.parallel) await new Promise((go) => this.waiting.push(go));
    this.out++;
    if (this.gapMs) {
      const now = this.now();
      const wait = Math.max(0, this.nextStart - now);
      this.nextStart = Math.max(now, this.nextStart) + this.gapMs;
      if (wait) await this.sleep(wait);
    }
  }

  release() {
    this.out--;
    const go = this.waiting.shift();
    if (go) go();
  }

  async once(method, params) {
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
        signal: this.retries > 0 ? AbortSignal.timeout(this.timeoutMs) : undefined,
      });
    } catch (err) {
      // No answer at all: the network, or the time limit.
      throw Object.assign(new Error(`${method}: ${err.message}`), { busy: true });
    }
    if (!res.ok) {
      // An endpoint may say how long to stay away.
      const after = Number(res.headers?.get?.('retry-after'));
      throw Object.assign(new Error(`${method}: HTTP ${res.status}`), { busy: BUSY_STATUS.has(res.status), waitMs: after > 0 ? Math.min(after, 60) * 1000 : 0 });
    }
    const body = await res.json();
    if (body.error) throw Object.assign(new Error(`${method}: ${body.error.message}`), { busy: BUSY_WORDS.test(String(body.error.message)) });
    return body.result;
  }

  async call(method, params = []) {
    if (this.retries === 0) return this.once(method, params);
    let pause = 0;
    for (let attempt = 0; ; attempt++) {
      await this.slot();
      try {
        const result = await this.once(method, params);
        if (++this.calm >= CALM_RUN) {
          this.calm = 0;
          this.parallel = Math.min(this.widest, this.parallel + 1);
          this.gapMs = this.gapMs > 50 ? Math.floor(this.gapMs / 2) : 0;
        }
        return result;
      } catch (err) {
        if (!err.busy || attempt >= this.retries) throw err;
        this.retried++;
        this.calm = 0;
        this.parallel = Math.max(1, Math.floor(this.parallel / 2));
        this.gapMs = Math.min(1000, Math.max(100, this.gapMs * 2));
        pause = Math.max(err.waitMs || 0, Math.min(MAX_PAUSE_MS, this.pauseMs * 3 ** attempt));
      } finally {
        this.release();
      }
      await this.sleep(pause);
    }
  }
}

const key = (method, params) => JSON.stringify([method, params]);

export class Recorder {
  constructor(inner) {
    this.inner = inner;
    this.answers = {};
  }

  async call(method, params = []) {
    const k = key(method, params);
    try {
      const result = await this.inner.call(method, params);
      this.answers[k] = { result };
      return result;
    } catch (err) {
      this.answers[k] = { error: err.message };
      throw err;
    }
  }
}

export class Replay {
  constructor(answers) {
    this.answers = answers;
  }

  async call(method, params = []) {
    const hit = this.answers[key(method, params)];
    if (!hit) throw new Error(`${method}: not in the recording`);
    if (hit.error) throw new Error(hit.error);
    return hit.result;
  }
}

export const hex = (n) => '0x' + BigInt(n).toString(16);
