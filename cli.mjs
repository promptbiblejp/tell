#!/usr/bin/env node
// Usage: node cli.mjs <launch address> --rpc <url> [--at <block>] [--from <block>] [--logs-from <address,…>] [--max-requests <n>] [--max-calls <n>] [--json] [--progress]
// Reads only. Sends nothing.

import { audit } from './core/audit.mjs';
import { toMarkdown } from './core/report.mjs';
import { HttpRpc } from './core/rpc.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const address = args.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
const url = flag('rpc') ?? process.env.TELL_RPC;

if (!address || !url) {
  console.error('Usage: node cli.mjs <launch address> --rpc <url> [--at <block>] [--from <block>] [--logs-from <address,…>] [--max-requests <n>] [--max-calls <n>] [--json] [--progress]');
  process.exit(2);
}

const num = (v) => (v === undefined ? undefined : Number(v));
try {
  // --progress writes one line per step to stderr, so the report on stdout stays clean.
  const onStatus = args.includes('--progress') ? (line) => console.error(line) : undefined;
  const report = await audit(new HttpRpc(url, { retries: 7 }), address, { at: num(flag('at')), from: num(flag('from')), maxRequests: num(flag('max-requests')), logsFrom: flag('logs-from')?.split(','), maxCalls: num(flag('max-calls')), onStatus });
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : toMarkdown(report));
  process.exit(report.verdict.pass ? 0 : 1);
} catch (err) {
  console.error(`tell: ${err.message}`);
  process.exit(2);
}
