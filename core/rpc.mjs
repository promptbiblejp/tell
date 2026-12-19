// JSON-RPC access. Three sources share one interface, `call(method, params)`:
//   HttpRpc   a live endpoint
//   Recorder  wraps another source and keeps every answer
//   Replay    answers from a recording, with no network at all

export class HttpRpc {
  constructor(url) {
    this.url = url;
    this.id = 0;
  }

  async call(method, params = []) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
    });
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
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
