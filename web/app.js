// Page logic. The auditor itself is in tell.js (built from core/); this file only picks the
// input, runs it, and draws the result.

(function () {
  'use strict';
  const { audit, toMarkdown, HttpRpc, Replay, formatAmount } = window.Tell;
  const recordings = window.TELL_RECORDINGS || [];
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const short = (h) => `${h.slice(0, 8)}…${h.slice(-4)}`;

  // The page can be opened on a given launch and block: #launch=SoundLaunch&stage=final
  const wanted = new URLSearchParams(location.hash.slice(1));
  let stage = wanted.get('stage') === 'final' ? 'final' : 'sealed';
  let current = null;
  let run = 0;

  function status(text, isError) {
    const el = $('status');
    el.hidden = !text;
    el.textContent = text || '';
    el.classList.toggle('err', !!isError);
  }

  function list(items, cls) {
    return `<ul class="${cls}">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
  }

  function draw(r, meta) {
    const amount = (wei, unit = r.symbol) => (wei === null ? '—' : `${formatAmount(BigInt(wei))} ${unit}`);
    const kind = !r.bidders.length ? 'na' : r.verdict.high || r.verdict.medium ? 'fail' : r.verdict.incomplete ? 'na' : 'pass';
    const counts = [r.verdict.high && `${r.verdict.high} high`, r.verdict.medium && `${r.verdict.medium} medium`].filter(Boolean).join(', ') || 'no findings';
    let html = `
      <div class="verdict ${kind}">
        <span class="word">${esc(r.verdict.text)}</span>
        <span class="meta">${esc(counts)} · ${esc(r.phase)} · block ${r.block} · ${r.calls} calls read</span>
        <span class="grow"></span>
        <button class="ghost" id="copy">Copy report (Markdown)</button>
      </div>`;

    if (r.bidders.length) {
      html += `<div class="block"><h2>What an observer holds</h2>
        <div class="scroll"><table>
          <thead><tr><th>Bidder</th><th class="num">Deposit</th><th class="num">Recovered while sealed</th><th class="num">Revealed by the bidder</th></tr></thead>
          <tbody>${r.bidders.map((b) => `<tr><td>${esc(short(b.address))}</td><td class="num">${esc(amount(b.deposit))}</td><td class="num ${b.recovered ? 'hit' : 'dim'}">${esc(amount(b.recovered, r.bidSymbol))}</td><td class="num ${b.revealed ? '' : 'dim'}">${esc(amount(b.revealed, r.bidSymbol))}</td></tr>`).join('')}</tbody>
        </table></div>
        ${r.scheme ? `<p class="hint" style="margin-top:10px">Commitment, as learned from the reveals: <code>${esc(r.scheme)}</code></p>` : ''}
      </div>`;
    }

    html += `<div class="block"><h2>Findings</h2>`;
    if (!r.findings.length) html += `<p class="hint">None at this block.</p>`;
    for (const f of r.findings) {
      html += `<article class="finding">
        <div class="fhead"><span class="pill ${f.severity}">${f.severity}</span><h3>${esc(f.title)}</h3></div>
        <dl>
          <dt>Location</dt><dd class="code">${esc(f.location)}</dd>
          <dt>Condition</dt><dd>${esc(f.condition)}</dd>
          <dt>Impact</dt><dd>${esc(f.impact)}</dd>
          <dt>Fix</dt><dd>${esc(f.fix)}</dd>
          ${f.evidence.length ? `<dt>Evidence</dt><dd>${list(f.evidence, 'ev')}</dd>` : ''}
        </dl>
      </article>`;
    }
    html += `</div>`;

    if (r.passed.length) html += `<div class="block"><h2>Checks passed</h2>${list(r.passed, 'plain ok')}</div>`;
    if (r.unchecked.length) html += `<div class="block"><h2>Not checkable at this block</h2>${list(r.unchecked, 'plain')}</div>`;
    const residual = [...r.residual, ...r.notes.map((n) => `Note: ${n}`)];
    if (residual.length) html += `<div class="block"><h2>Residual risk</h2><p class="hint">What a commit-reveal launch shows however well it is built.</p>${list(residual, 'plain')}</div>`;
    if (meta.planted !== undefined) {
      // The two round books Core created are not fixtures: one is the preset's first draft, with
      // the mistake it really had, and the other is the round book the preset ships with.
      const about = meta.real
        ? (meta.planted ? `The mistake in this first draft: ${esc(meta.planted)}` : 'This is the round book the preset ships with. Nothing is planted in it.')
        : (meta.planted ? `Planted in this fixture: ${esc(meta.planted)}` : 'Nothing is planted in this fixture. It is the reference launch.');
      html += `<p class="planted">${about} Tell was given only the address <code>${esc(r.address)}</code>.</p>`;
    }

    const el = $('result');
    el.innerHTML = html;
    el.hidden = false;
    $('copy').addEventListener('click', async () => {
      const text = toMarkdown(r, { label: meta.label });
      try {
        await navigator.clipboard.writeText(text);
        $('copy').textContent = 'Copied';
      } catch {
        $('copy').textContent = 'Copy failed';
      }
      setTimeout(() => ($('copy').textContent = 'Copy report (Markdown)'), 1600);
    });
  }

  async function execute(source, address, opts, meta) {
    const mine = ++run;
    $('result').hidden = true;
    status('Reading public chain data…');
    try {
      const report = await audit(source, address, {
        ...opts,
        onProgress: (n) => mine === run && status(`Trying candidate amounts… ${n.toLocaleString('en-US')} hashes`),
        onStatus: (text) => {
          // A newer run has started: stop this one instead of letting it keep calling the RPC.
          if (mine !== run) throw Object.assign(new Error('superseded'), { fatal: true });
          status(text);
        },
      });
      if (mine !== run) return;
      status('');
      draw(report, meta);
    } catch (err) {
      if (mine !== run) return;
      status(err.message, true);
    }
  }

  function runRecording() {
    if (!current) return;
    const where = current.where || `Simulation: ${current.kind || 'fixture'} ${current.name} on a local anvil chain, test assets only`;
    const label = `${where}, read as of the ${stage === 'sealed' ? 'last sealed block' : 'final block'}.`;
    history.replaceState(null, '', `#launch=${current.name}&stage=${stage}`);
    execute(new Replay(current.answers), current.address, { at: current.stages[stage], from: current.from }, { planted: current.flaw, label, real: Boolean(current.where) });
  }

  const box = $('launches');
  recordings.forEach((rec, i) => {
    const b = document.createElement('button');
    b.className = 'launch';
    b.type = 'button';
    b.innerHTML = `<b>${esc(rec.label || rec.name.replace(/Launch$/, ''))}</b><span>${esc(short(rec.address))}</span>`;
    b.addEventListener('click', () => {
      box.querySelectorAll('.launch').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      current = rec;
      runRecording();
    });
    box.appendChild(b);
    const first = recordings.some((r) => r.name === wanted.get('launch')) ? rec.name === wanted.get('launch') : i === 0;
    if (first) queueMicrotask(() => b.click());
  });
  if (!recordings.length) box.textContent = 'No recordings were found next to this page.';

  document.querySelectorAll('.segbtn').forEach((b) => {
    b.classList.toggle('on', b.dataset.stage === stage);
    b.setAttribute('aria-checked', String(b.dataset.stage === stage));
    b.addEventListener('click', () => {
      document.querySelectorAll('.segbtn').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', String(x === b));
      });
      stage = b.dataset.stage;
      runRecording();
    });
  });

  const tabs = [['tab-sim', 'pane-sim'], ['tab-live', 'pane-live']];
  tabs.forEach(([tab, pane]) => {
    $(tab).addEventListener('click', () => {
      tabs.forEach(([t, p]) => {
        $(t).classList.toggle('on', t === tab);
        $(t).setAttribute('aria-selected', String(t === tab));
        $(p).hidden = p !== pane;
      });
    });
  });

  $('live-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const at = $('live-at').value.trim();
    const from = $('live-from').value.trim();
    execute(new HttpRpc($('live-rpc').value.trim(), { retries: 7 }), $('live-address').value.trim(), { at: at ? Number(at) : undefined, from: from ? Number(from) : undefined }, {});
  });
})();
