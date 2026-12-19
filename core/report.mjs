// Turns an audit result into the report format OpenFour asks module developers to attach to a
// submission (Findings as Location / Condition / Impact / Fix, then Residual risk and Verdict).

import { formatAmount } from './audit.mjs';

const TAG = { High: 'H', Medium: 'M', Low: 'L' };
const shortAddr = (h) => `${h.slice(0, 8)}…${h.slice(-4)}`;

export function toMarkdown(r, meta = {}) {
  const amount = (wei, unit = r.symbol) => (wei === null ? '—' : `${formatAmount(BigInt(wei))} ${unit}`);
  const lines = [];
  lines.push('# Tell privacy audit', '');
  if (meta.label) lines.push(`> ${meta.label}`, '');
  lines.push(`- Date: ${new Date(r.blockTime * 1000).toISOString().replace('.000', '')} (time of block ${r.block})`);
  lines.push(`- Scope: ${r.address} on chain ${r.chainId}, blocks ${r.fromBlock}–${r.block}, ${r.calls} call(s)`);
  lines.push(`- Phase at this block: ${r.phase}`);
  lines.push('- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.');
  if (r.scheme) lines.push(`- Commitment, as learned from the reveals: \`${r.scheme}\`${r.saltBits !== null ? ` (largest salt seen: ${r.saltBits} bits)` : ''}`);
  lines.push('');

  if (r.bidders.length) {
    lines.push('## What an observer holds', '');
    lines.push('| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |', '| --- | --- | --- | --- |');
    for (const b of r.bidders) lines.push(`| ${shortAddr(b.address)} | ${amount(b.deposit)} | ${amount(b.recovered, r.bidSymbol)} | ${amount(b.revealed, r.bidSymbol)} |`);
    lines.push('');
  }

  lines.push('## Findings', '');
  if (!r.findings.length) lines.push('None.', '');
  for (const f of r.findings) {
    lines.push(`### [${TAG[f.severity]}] ${f.title}`);
    lines.push(`- Location: ${f.location}`);
    lines.push(`- Condition: ${f.condition}`);
    lines.push(`- Impact: ${f.impact}`);
    lines.push(`- Fix: ${f.fix}`);
    if (f.evidence.length) {
      lines.push('- Evidence:');
      for (const e of f.evidence) lines.push(`  - ${e}`);
    }
    lines.push('');
  }

  if (r.passed.length) {
    lines.push('## Checks passed', '');
    for (const p of r.passed) lines.push(`- ${p}`);
    lines.push('');
  }
  if (r.unchecked.length) {
    lines.push('## Not checkable at this block', '');
    for (const u of r.unchecked) lines.push(`- ${u}`);
    lines.push('');
  }
  lines.push('## Residual risk', '');
  if (!r.residual.length) lines.push('- Not assessed: no commitment was found.');
  for (const x of r.residual) lines.push(`- ${x}`);
  for (const n of r.notes) lines.push(`- Note: ${n}`);
  lines.push('');
  lines.push('## Verdict', '');
  lines.push(`- ${r.verdict.text}`);
  lines.push(`- Ready for official submit: ${r.verdict.pass ? 'yes, on privacy grounds; this is not a security audit' : 'no'}`);
  lines.push('');
  return lines.join('\n');
}
