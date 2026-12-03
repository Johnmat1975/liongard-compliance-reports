// S5 Collect evidence: one pull from Liongard for the picked client (WP4's run:start / run:progress / run:cancel),
// with honest per-part progress, Cancel, the 15-minute deadline, and at the end a coverage summary per capability
// (current, aging, stale, never read, not covered, couldn't read), never a score (UX §2 Step 4).
// v0.1 review B2: the banner and the rows never contradict the report. The green "Evidence collected" banner shows only
// when some area is current (coverage.anyCurrent); an env with no inspectors at all (allNotCovered) gets a warning that
// the report will be an attestation workbook; a part Liongard refused shows "Couldn't read (403)" with its reason; and
// the count is the checks the chosen frameworks use, after the evidence gates (coverage.checks.scope 'frameworks').
// States (Screens S5): partial pull (named parts couldn't be read; their checks show NO EVIDENCE, never a pass);
// rate-limited ("Liongard is busy. Paused, resuming in 40 s."); a 403 on one endpoint ("This key can't read X").
// Then "Build the report" creates the draft (report:create) and opens the builder (WP12).
// Live should-fix (collect-engine):
//   L14 — frameworks are named ("Essential Eight (lead)"), not by pack id; a clean pull with inspectors that have never
//         produced data says "Liongard answered every request; N inspectors have never produced data" instead of
//         "Every part was read"; and each chosen framework's "Liongard evidences N of M" shows before Build.
//   L15 — per-item read failures are listed ("3 of 40 device reads failed (Liongard busy)").
//   L16 — a live call counter, and "Pacing requests to stay under Liongard’s rate limit" while the app waits on its own
//         80-a-minute limit; a part no framework needs shows "Not needed".
// Live updates: the part list changes quietly; the screen announces only state changes (paused, finished), never
// every tick, so a screen reader isn't flooded.
'use strict';

(function () {
  const { h, btn, banner, pageHead, steps, announce, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;

  async function render(view, _params, nav) {
    const s = nav.settings;
    // U3: the frameworks chosen on S4 come from the wizard, seeded from the client's saved choices when empty.
    const wiz = window.App.loadWizard ? await window.App.loadWizard(s.env.ID) : window.App.wizardFor(s.env.ID);
    if (!nav.alive()) return undefined;
    put(view, steps('collect', window.App.wizardDone ? { done: window.App.wizardDone(wiz) } : undefined), pageHead(`Collect evidence for ${s.env.Name}`,
      'The app reads this client’s data from Liongard once, keeps it encrypted on this computer, and builds the report from it. It never changes anything in Liongard.'));
    const slot = h('div', { class: 'app-collect' });
    put(view, slot);

    let runId = null, partsEl = null, progressEl = null, progressText = null, pausedEl = null, countdown = null;
    let callsEl = null, pacingEl = null, paceTimer = null, names = {};
    const stopCountdown = () => { if (countdown) { clearInterval(countdown); countdown = null; } };
    const stopPacing = () => { if (paceTimer) { clearInterval(paceTimer); paceTimer = null; } };
    // L14: a framework's name from main (run:status names), else its id in capitals (an older main).
    const nameOf = id => (Object.hasOwn(names, id) && names[id] ? names[id] : String(id).toUpperCase());
    const callsText = n => `${ST.plural(n || 0, 'call')} to Liongard so far.`;

    // What this report will cover (chosen on S4).
    const chosenLine = () => {
      if (!wiz.frameworks.length) return banner('warn', 'No frameworks chosen yet.', 'You can pull evidence now, but you’ll need to choose frameworks before the report is built.', [btn('Choose frameworks', () => go('frameworks'))]);
      return h('p', { class: 'app-hint' }, h('b', { text: 'Report on: ' }), wiz.frameworks.map(f => (f === wiz.primary ? `${nameOf(f)} (lead)` : nameOf(f))).join(', '), ' ',
        h('button', { type: 'button', class: 'app-link', on: { click: () => go('frameworks') } }, 'Change'));
    };

    function ready(extra) {
      runId = null;
      stopCountdown(); stopPacing();
      fill(slot, ...[extra, chosenLine(),
        h('div', { class: 'app-card' },
          h('h2', { text: 'Ready to collect' }),
          h('p', { text: 'Devices and endpoint protection, identities and MFA, email domains, network and firewalls, inspector health, licences and inspector metrics. Usually a minute or two; the app stops at 15 minutes and keeps what it has.' }),
          h('div', { class: 'app-actions' }, btn('Collect evidence', start, { kind: 'primary', id: 'startRun' })))].filter(Boolean));
    }

    async function start() {
      const b = document.getElementById('startRun');
      if (b) b.disabled = true;
      try {
        const v = await window.lgcr.run.start(wiz.frameworks.length ? { packs: wiz.frameworks } : {});
        if (!nav.alive()) return;
        wiz.lastRunId = v.runId;
        announce('Collecting evidence.');
        running(v);
        // Events can arrive before run:start's answer (a fast pull): replay the ones for this run.
        const mine = early.filter(e => e.runId === v.runId);
        early.length = 0;
        mine.forEach(handle);
      } catch (err) {
        if (!nav.alive()) return;
        ready(banner('error', 'The pull didn’t start.', errorText(err)));
      }
    }

    // The running view: one row per collector part, a progress bar, the deadline, Cancel.
    function running(v) {
      runId = v.runId;
      partsEl = h('ol', { class: 'app-parts', 'aria-label': 'What is being read' }, v.parts.map(p => partRow(p)));
      progressEl = h('progress', { max: String(v.of), value: String(v.done), 'aria-labelledby': 'runProgress' });
      progressText = h('p', { class: 'app-hint', id: 'runProgress', text: `${v.done} of ${v.of} parts read` });
      pausedEl = h('div', { class: 'app-paused', role: 'status' });
      pacingEl = h('div', { class: 'app-pacing', id: 'runPacing' });
      callsEl = h('p', { class: 'app-hint', id: 'runCalls', text: callsText(v.calls) });
      if (v.paused) paused(v.paused.resumeInSec);
      if (v.pacing) pacing(v.pacing);
      const cancel = btn('Cancel', async () => {
        cancel.disabled = true;
        try { const r = await window.lgcr.run.cancel({ runId }); if (!r.ok && nav.alive()) announce(r.reason || 'That pull has already finished.'); } catch (err) { announce(errorText(err)); cancel.disabled = false; }
      }, { id: 'cancelRun' });
      fill(slot, chosenLine(), h('div', { class: 'app-card' },
        h('h2', { text: 'Collecting evidence…' }),
        h('p', { class: 'app-hint', text: `Started ${ST.timeText(v.startedOn)}. The pull stops by ${ST.timeText(v.deadlineAt)} (15-minute limit) and keeps what it has.` }),
        progressEl, progressText, callsEl, pausedEl, pacingEl, partsEl,
        h('div', { class: 'app-actions' }, cancel)));
    }
    function partRow(p) {
      return h('li', { class: 'app-part', dataset: { part: p.part } }, h('span', { class: 'app-part-l', text: p.label }), ST.chip(document, ST.PART[p.state] || ST.PART.waiting),
        p.error ? h('p', { class: 'app-part-e', text: p.error }) : null);
    }
    function paused(sec) {
      stopCountdown();
      let left = sec;
      const msg = h('span', { 'aria-hidden': 'true', text: `Liongard is busy. Paused, resuming in ${left} s.` });
      fill(pausedEl, banner('warn', null, [msg, h('span', { class: 'sr-only', text: `Liongard is busy. Paused, resuming in ${sec} seconds.` })]));
      countdown = setInterval(() => { left = Math.max(0, left - 1); msg.textContent = left ? `Liongard is busy. Paused, resuming in ${left} s.` : 'Liongard is busy. Resuming…'; if (!left) stopCountdown(); }, 1000);
    }

    // L16: the app is waiting on its own rate limit (not Liongard refusing): say so, with a countdown and the count.
    function pacing(p) {
      stopPacing();
      if (!pacingEl) return;
      let left = Math.max(1, p.waitSec | 0);
      const line = () => `Pacing requests to stay under Liongard’s rate limit: continuing in ${left} s (${ST.plural(p.calls || 0, 'call')} so far).`;
      const msg = h('span', { text: line() });
      fill(pacingEl, banner('info', null, [msg]));
      paceTimer = setInterval(() => { left = Math.max(0, left - 1); if (!left) { stopPacing(); fill(pacingEl); return; } msg.textContent = line(); }, 1000);
    }

    // The end of a run: cancelled, failed, or done/partial with the coverage summary.
    function outcome(o) {
      runId = null;
      stopCountdown(); stopPacing();
      if (o.state === 'cancelled') {
        announce('Pull cancelled. Nothing was saved.');
        return ready(banner('info', 'Pull cancelled.', 'Nothing was saved.'));
      }
      if (o.state === 'failed') {
        announce('The pull failed.');
        fill(slot, chosenLine(), banner('error', 'The pull failed. Nothing was saved.', o.error || 'Liongard didn’t answer.',
          [btn('Collect again', () => ready(), { kind: 'primary' }), /401|key/i.test(o.error || '') ? btn('Change key', () => go('connect', { edit: true })) : null, btn('Home', () => go('home'))].filter(Boolean)));
        return;
      }
      const cov = o.coverage || { capabilities: [], checks: null, partErrors: Object.entries(o.partErrors || {}).map(([part, text]) => ({ part, label: part, text })), truncated: (o.truncated || []).length };
      const caps = cov.capabilities || [];
      const partErrors = cov.partErrors || [];
      // A7's flags; worked out here too so an older main (without them) still gets an honest banner.
      const anyCurrent = typeof cov.anyCurrent === 'boolean' ? cov.anyCurrent : caps.some(c => c.state === 'current');
      const allNotCovered = typeof cov.allNotCovered === 'boolean' ? cov.allNotCovered : caps.length > 0 && caps.every(c => c.state === 'not-covered');
      const partial = o.state === 'partial';
      const at = ST.timeText(o.finishedOn);
      const itemErrors = cov.itemErrors || [];
      const errorList = partErrors.length || itemErrors.length ? h('ul', { class: 'app-list', id: 'readErrors' },
        partErrors.map(e => h('li', null, h('b', { text: `${e.label}: ` }), e.text)),
        itemErrors.map(e => h('li', null, h('b', { text: `${e.label}: ` }), e.text))) : null;
      const truncatedLine = cov.truncated ? `${ST.plural(cov.truncated, 'list was', 'lists were')} cut short at Liongard’s limit; the report says so.` : null;
      // L14: never "every part was read" over an inspector that has never produced data.
      const never = cov.neverRead || 0;
      const answeredLine = never ? `Liongard answered every request; ${ST.plural(never, 'inspector has', 'inspectors have')} never produced data.` : 'Every part was read.';
      const skippedLine = (cov.skipped || []).length ? `Not collected, because no chosen framework uses it: ${cov.skipped.map(x => x.label).join(', ')}.` : null;
      let head;
      if (allNotCovered) {
        announce('Evidence pull finished. Liongard has no inspectors for this client.');
        head = banner('warn', `Pull finished at ${at}: Liongard has no inspectors for this client.`, [
          'Every technical control will print NO EVIDENCE; the report will be an attestation workbook.', errorList].filter(Boolean));
      } else if (partial) {
        announce('Evidence collected, with gaps.');
        head = banner('warn', `Evidence collected at ${at}, with gaps.`, [
          'Some evidence couldn’t be read. Controls that needed it will show NO EVIDENCE in the report, never a pass.', errorList, truncatedLine, skippedLine].filter(Boolean));
      } else if (anyCurrent) {
        announce('Evidence collected.');
        head = banner('ok', `Evidence collected at ${at}.`, [answeredLine, skippedLine, truncatedLine].filter(Boolean));
      } else {
        // Every part answered, but nothing is current: aging evidence is labelled, stale and never-read evidence isn't used.
        announce('Evidence pull finished. None of the evidence is current.');
        head = banner('warn', `Pull finished at ${at}, but none of the evidence is current.`, [
          'No area has data from the last 30 days. Aging data prints labelled AGING; data over 90 days old prints NO EVIDENCE · STALE.', never ? answeredLine : null, skippedLine, truncatedLine].filter(Boolean));
      }
      const checks = cov.checks ? h('p', { class: 'app-hint', id: 'checkCount', text: checkLine(cov.checks) }) : null;
      // L14: per chosen framework, the report's own "Liongard evidences N of M", before the draft is built.
      const fws = (cov.frameworks || []);
      const fwList = fws.length ? h('ul', { class: 'app-list', id: 'fwEvidenced', 'aria-label': 'What Liongard evidences per framework' },
        fws.map(f => h('li', null, h('b', { text: `${f.name}: ` }), `Liongard evidences ${f.evidenced} of ${f.total} ${f.unit}.`,
          f.low ? h('span', { class: 'app-cov-e', text: ' Mostly an attestation workbook: under 15% evidenced.' }) : null))) : null;
      const callsLine = Number.isFinite(o.calls) ? h('p', { class: 'app-hint', id: 'runCallsDone', text: `${ST.plural(o.calls, 'call')} to Liongard${o.diagnostics && o.diagnostics.throttleWaitSec ? `, ${Math.round(o.diagnostics.throttleWaitSec)} s of it pacing to stay under the rate limit` : ''}.` }) : null;
      const team = upkeepLine(cov.upkeep);
      const teamEl = team ? h('p', { class: 'app-hint', id: 'teamUpkeep' }, h('b', { text: 'For your team: ' }), team) : null;
      const table = cov.capabilities.length ? h('table', { class: 'app-table' },
        h('caption', { text: 'Evidence by area' }),
        h('thead', null, h('tr', null, ['Area', 'Freshness', 'Inspectors', 'Newest data'].map(t => h('th', { scope: 'col', class: t === 'Inspectors' ? 'app-num' : null, text: t })))),
        h('tbody', null, cov.capabilities.map(c => h('tr', null,
          h('th', { scope: 'row', text: c.label }),
          h('td', null, ...stateCell(c)),
          h('td', { class: 'app-num', text: String(c.inspectors) }),
          h('td', { text: c.newestDays == null ? '–' : c.newestDays === 0 ? 'today' : `${ST.plural(c.newestDays, 'day')} old` }))))) : null;
      const legend = h('dl', { class: 'app-legend' }, Object.values(ST.COVERAGE).map(c => [h('dt', null, ST.chip(document, c)), h('dd', { text: c.help })]));
      const status = h('p', { class: 'app-status', role: 'status' });
      const buildBtn = btn('Build the report', async () => {
        if (!wiz.frameworks.length) { go('frameworks'); return; }
        buildBtn.disabled = true;
        status.textContent = 'Creating the draft…';
        try {
          const now = new Date();   // renderer, not the report path: the title is only a suggestion the MSP can rename
          // Must-fix one-report-per-framework: separate reports share the title, so it names no framework (each cover
          // names its own under the title).
          const split = wiz.frameworks.length >= 2 && wiz.layout !== 'combined';
          const title = `${s.env.Name}${split ? '' : ` · ${wiz.frameworks.map(f => String(f).toUpperCase()).join(', ')}`} · Q${Math.floor(now.getMonth() / 3) + 1} ${now.getFullYear()}`.slice(0, 120);
          const r = await window.lgcr.report.create({ frameworks: wiz.frameworks, primary: wiz.primary, recommended: wiz.recommended, reasons: wiz.reasons, title, ...(wiz.layout ? { layout: wiz.layout } : {}) });
          if (!nav.alive()) return;
          announce('Draft created.');
          go('builder', { reportId: r.draft.id });
        } catch (err) { status.textContent = errorText(err); status.className = 'app-status is-error'; buildBtn.disabled = false; }
      }, { kind: 'primary', id: 'buildReport' });
      fill(slot, chosenLine(), head, h('div', { class: 'app-card' }, h('h2', { text: 'What Liongard could see' }), checks, fwList, teamEl, table, callsLine, h('details', { class: 'app-details' }, h('summary', { text: 'What the freshness words mean' }), legend)),
        h('div', { class: 'app-actions app-actions--end' }, btn('Collect again', () => ready()), buildBtn), status);
    }

    // "N of M checks used by these frameworks have evidence." (A7: the effective checks after the recency and
    // zero-population gates, restricted to the chosen frameworks). An older main (no `scope`) counts every check in the
    // pull, so the line keeps its old, unqualified wording rather than claiming a framework scope it doesn't have.
    function checkLine(k) {
      const scope = k.scope === 'frameworks' ? ' used by these frameworks' : '';
      let t = `${k.read} of ${k.total} ${k.total === 1 ? 'check' : 'checks'}${scope} ${k.read === 1 ? 'has' : 'have'} evidence.`;
      if (k.unread) t += ` ${ST.plural(k.unread, 'check')} will print as NO EVIDENCE.`;
      return t;
    }
    // Live fix L4: the MSP's own inspector upkeep, here and in the technical edition only (never the client edition).
    // The counts are main's coverage.upkeep, which uses the report's Appendix A schedule words (ipc/run.js upkeepOf):
    // failing, then not scheduled, then overdue. Nothing to say when every inspector is on schedule.
    function upkeepLine(u) {
      if (!u || !(u.overdue || u.failing || u.notScheduled)) return null;
      const bits = [u.overdue ? `${ST.plural(u.overdue, 'inspector')} overdue` : null, u.failing ? `${u.failing} failing` : null, u.notScheduled ? `${u.notScheduled} not scheduled` : null].filter(Boolean);
      if (!u.overdue) bits[0] = bits[0].replace(/^(\d+) /, (m, n) => `${ST.plural(+n, 'inspector')} `);
      return `${bits.join(', ')}. Fix before issuing: the report shows this evidence’s age.`;
    }
    // One area's freshness cell: the chip, and for a refused part the HTTP code in the word and the reason beside it.
    function stateCell(c) {
      if (c.state !== 'error') return [ST.chip(document, ST.COVERAGE[c.state] || ST.COVERAGE['not-covered'])];
      const code = /\b([45]\d\d)\b/.exec(String(c.error || ''));
      return [ST.chip(document, { ...ST.COVERAGE.error, word: code ? `${ST.COVERAGE.error.word} (${code[1]})` : ST.COVERAGE.error.word }),
        c.error ? h('span', { class: 'app-cov-e', text: ` ${c.error}` }) : null];
    }

    // Progress events for this run only. Until run:start answers, events are held (see start()).
    const early = [];
    function handle(p) {
      if (!nav.alive() || !p) return;
      if (runId == null) { if (early.length < 200) early.push(p); return; }
      if (p.runId !== runId) return;
      if (p.state === 'paused') { paused(p.resumeInSec); announce(p.message); return; }
      if (p.state === 'running' && p.resumed) { stopCountdown(); fill(pausedEl); announce('Resumed.'); return; }
      if (p.state === 'running' && p.pacing) { pacing(p.pacing); if (callsEl) callsEl.textContent = callsText(p.pacing.calls); return; }
      if (p.state === 'running' && p.part) {
        if (callsEl && Number.isFinite(p.calls)) callsEl.textContent = callsText(p.calls);
        const li = partsEl && partsEl.querySelector(`[data-part="${p.part}"]`);
        if (li) li.replaceWith(partRow({ part: p.part, label: p.label, state: p.partState, error: p.error }));
        if (progressEl) { progressEl.value = p.done; progressText.textContent = `${p.done} of ${p.of} parts read`; }
        return;
      }
      if (['done', 'partial', 'cancelled', 'failed'].includes(p.state)) outcome(p);
    }
    const unsub = window.lgcr.run.onProgress(handle);

    // Re-entering the screen: attach to a pull in flight, or show this session's last result for this client.
    try {
      const st = await window.lgcr.run.status();
      if (!nav.alive()) return unsub;
      if (st && st.names && typeof st.names === 'object') names = st.names;
      if (st.running && st.running.envId === s.env.ID) running(st.running);
      else if (st.running) ready(banner('warn', `A pull for ${st.running.envName} is running.`, 'Wait for it to finish, or cancel it from its own client, before starting another.'));
      else if (st.last && st.last.envId === s.env.ID && st.last.runId === wiz.lastRunId) outcome(st.last);
      else ready();
    } catch (err) { if (nav.alive()) ready(banner('error', 'The pull status couldn’t be read.', errorText(err))); }
    return () => { unsub(); stopCountdown(); stopPacing(); };
  }

  window.App.register('collect', { title: 'Collect evidence', needs: 'client', render });
})();
