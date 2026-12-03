#!/usr/bin/env node
// WP14 end-to-end pass in LGCR_SYNTH mode (development only; never in a packaged app: qa() is undefined there).
//
//   npm run qa:e2e            (needs a desktop session: Electron opens a real, hidden-from-tests window)
//
// 1. Starts the real app (src/main/main.js) with an isolated, freshly emptied profile in .qa/wp14/ud, the synthetic
//    Liongard client, and LGCR_EXPORT_DIR=.qa/wp14/out so the save dialog is skipped.
// 2. LGCR_EVAL runs test/golden/e2e-flow.js inside the renderer: Connect → client → profile → frameworks → collect →
//    builder → Export DRAFT PDF, by clicking the real buttons. LGCR_SNAPSHOT saves the last screen to .qa/wp14/.
// 3. Checks the exported PDF's text layer with PyMuPDF: the WP10 smoke checker (test/helpers/pdf-smoke.py: every
//    control ID, "Page N of M" and DRAFT on every page, basis statement, provenance line, no undefined/NaN/null,
//    page size, tagged-PDF catalog) plus AC-21: no synthetic person, email, host or domain name in the client edition.
// Prints one JSON summary and exits 1 on any problem. Synthetic data only (Northwind Demo).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '../..');
const QA = path.join(ROOT, '.qa', 'wp14');
const UD = path.join(QA, 'ud');
const OUT = path.join(QA, 'out');
const SHOT = path.join(QA, 'e2e-builder.png');

// Every synthetic name in the Northwind snapshot (same rule as test/editions.test.js namesIn).
function syntheticNames() {
  const loader = require('../../src/main/report/loader');
  const { snapshotOf } = require('../helpers/scenarios');
  const s = snapshotOf('northwind', { now: '2026-11-30T09:00:00.000Z', loaded: loader.loadDefault() });
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const DOMAIN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co\.uk|io|local)\b/gi;
  const inspectorTypes = new Set(s.sources.map(x => x.inspector));
  const out = new Set();
  for (const c of s.checks) {
    for (const i of c.items) { out.add(i.t); for (const m of String(i.d || '').match(EMAIL) || []) out.add(m); }
    for (const m of String(c.evidence || '').match(DOMAIN) || []) out.add(m);
  }
  for (const x of s.sources) { out.add(x.name); for (const m of String(x.name).match(DOMAIN) || []) out.add(m); }
  return [...out].filter(n => n && n.length >= 4 && n !== 'Northwind Demo' && !inspectorTypes.has(n));
}

// One run of the real app on the shared QA profile; `evalJs` runs in the renderer, its value comes back.
function launch(evalJs, shot) {
  const electron = require('electron');   // the binary's path, in node
  const run = spawnSync(electron, [ROOT], {
    cwd: ROOT, encoding: 'utf8', timeout: 5 * 60 * 1000,
    env: { ...process.env, LGCR_SYNTH: '1', LGCR_USERDATA: UD, LGCR_EXPORT_DIR: OUT, LGCR_SNAPSHOT: shot,
           LGCR_SIZE: '1440x900', LGCR_PAGE: 'index.html?screen=connect', LGCR_EVAL: evalJs },
  });
  const line = (run.stdout || '').split('\n').find(l => l.startsWith('EVAL '));
  return line ? { result: JSON.parse(line.slice(5)) } : { error: `no EVAL output (exit ${run.status}) ${String(run.stderr || '').slice(-600)}` };
}

// Phase 2: the technical-appendix DRAFT PDF of the report phase 1 built (the D11 confirmation sent explicitly).
const TECH_EXPORT = `(async () => {
  try {
    const reportId = (await window.lgcr.report.list()).items[0].id;
    const saved = await window.lgcr.export.pdf({ reportId, edition: 'technical', confirmNames: true });
    return { ok: !!saved, saved, error: saved ? null : 'cancelled' };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
})()`;

// Which synthetic names (names.json) appear in a PDF's text layer, whitespace squashed; optionally a phrase too.
function nameHits(pdfFile, phrase = '') {
  const py = spawnSync('python3', ['-c', `
import json, re, sys, fitz
doc = fitz.open(sys.argv[1]); sq = lambda s: re.sub(r"\\s+", "", s)
text = sq("".join(p.get_text() for p in doc))
names = json.load(open(sys.argv[2]))
print(json.dumps({"checked": len(names), "hits": [n for n in names if sq(n) and sq(n) in text], "phrase": bool(sys.argv[3]) and sq(sys.argv[3]) in text}))`,
    pdfFile, path.join(QA, 'names.json'), phrase], { encoding: 'utf8' });
  return py.status === 0 ? JSON.parse(py.stdout) : { error: py.stderr.slice(-400) };
}

function main() {
  fs.rmSync(QA, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const flow = fs.readFileSync(path.join(__dirname, 'e2e-flow.js'), 'utf8');
  const first = launch(flow, SHOT);
  const flowResult = first.result || { ok: false, error: first.error };
  let technical = null;
  const problems = [];
  if (!flowResult.ok) problems.push(`flow: ${flowResult.error}`);
  // FIX-A A17: the builder screen has exactly one h1 and no hash links (the skip link aside); this was collected and
  // never asserted.
  if (flowResult.ok) {
    const a = flowResult.a11y || {};
    if (!(a.h1s === 1 && a.hashLinks === 0)) problems.push(`a11y: expected 1 h1 and 0 hash links, got ${a.h1s} h1 and ${a.hashLinks} hash links`);
  }

  const pdfs = fs.readdirSync(OUT).filter(f => f.endsWith('.pdf'));
  let pdf = null;
  if (flowResult.ok) {
    if (pdfs.length !== 1) problems.push(`expected one exported PDF, found ${pdfs.length}`);
    else {
      const file = pdfs[0];
      if (!/-DRAFT\.pdf$/.test(file)) problems.push(`DRAFT export name should end -DRAFT.pdf: ${file}`);
      if ((fs.statSync(path.join(OUT, file)).mode & 0o077) !== 0) problems.push(`${file} is readable by other users`);
      // The WP10 checker reads a manifest beside the PDFs.
      fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify([{ file, draft: true, pageSize: flowResult.pageSize || "A4" /* no draft or brand size: pageOf() defaults to A4 outside US/CA */,
        controlIds: flowResult.controlIds, statement: flowResult.statement, provenance: flowResult.provenance }]));
      fs.writeFileSync(path.join(QA, 'names.json'), JSON.stringify(syntheticNames()));
      const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-smoke.py'), OUT], { encoding: 'utf8' });
      if (py.status !== 0) problems.push(`pdf-smoke.py failed: ${py.stderr.slice(-400)}`);
      else {
        pdf = JSON.parse(py.stdout)[file];
        for (const p of pdf.problems) problems.push(`pdf: ${p}`);
      }
      // AC-21 over the PDF text layer: the client edition names nobody.
      const r = nameHits(path.join(OUT, file));
      if (r.error) problems.push(`names check failed: ${r.error}`);
      else {
        if (r.checked < 10) problems.push(`only ${r.checked} synthetic names to look for`);
        if (r.hits.length) problems.push(`AC-21: client edition PDF names ${r.hits.slice(0, 10).join(', ')}`);
        if (pdf) pdf.namesChecked = r.checked;
      }
      // Phase 2 (AC-21, other half): the technical appendix of the same draft, through main's export channel, does
      // name people and carries the D11 warning. Same file name as the client edition (no edition in the name),
      // so the client PDF is moved aside first.
      fs.renameSync(path.join(OUT, file), path.join(QA, `client-${file}`));
      const tech = launch(TECH_EXPORT, path.join(QA, 'e2e-technical.png'));
      technical = tech.result;
      if (!tech.result || !tech.result.ok) problems.push(`technical export: ${tech.result ? tech.result.error : tech.error}`);
      else {
        const t = nameHits(path.join(OUT, tech.result.saved.name), 'This file names');
        if (t.error) problems.push(`technical names check failed: ${t.error}`);
        else {
          technical.namesFound = t.hits.length;
          if (t.hits.length < t.checked / 2) problems.push(`AC-21: technical edition names only ${t.hits.length} of ${t.checked}`);
          if (!t.phrase) problems.push('AC-21: technical edition PDF has no "This file names …" warning');
        }
        fs.renameSync(path.join(OUT, tech.result.saved.name), path.join(QA, `technical-${tech.result.saved.name}`));
      }
    }
  }
  const summary = { ok: problems.length === 0, problems, steps: flowResult.steps, frameworks: flowResult.frameworks,
    pdf: pdfs[0] ? { file: path.relative(ROOT, fs.existsSync(path.join(QA, `client-${pdfs[0]}`)) ? path.join(QA, `client-${pdfs[0]}`) : path.join(OUT, pdfs[0])), pages: pdf && pdf.pages, namesChecked: pdf && pdf.namesChecked } : null,
    technical, screenshot: fs.existsSync(SHOT) ? path.relative(ROOT, SHOT) : null };
  console.log(JSON.stringify(summary, null, 2));
  return summary.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());
module.exports = { syntheticNames };
