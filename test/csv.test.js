// WP10: remediation and gap CSV (report/csv.js). Formula-leading cells are prefixed (OP:src/renderer/shared.js),
// statuses come from the locked layer, and the client edition names nobody (AC-21).
const test = require('node:test');
const assert = require('node:assert/strict');
const CSV = require('../src/main/report/csv');
const { stateOf, build, snap, controlWith } = require('./helpers/report-fixture');

// A small RFC 4180 reader (quotes, doubled quotes, CRLF), enough to check what a spreadsheet would see.
function parse(text) {
  const s = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

test('csvCell: formula-leading cells get a leading quote; plain numbers stay numbers; commas and quotes are quoted', () => {
  for (const v of ['=1+1', '+SUM(A1:A9)', '-2+3', '@cmd', '=HYPERLINK("https://x","y")']) assert.ok(CSV.csvCell(v).replace(/^"/, '').startsWith("'"), v);
  assert.equal(CSV.csvCell('=1+1'), "'=1+1");
  assert.equal(CSV.csvCell('@cmd'), "'@cmd");
  assert.equal(CSV.csvCell('-5'), '-5');
  assert.equal(CSV.csvCell('+3%'), '+3%');
  assert.equal(CSV.csvCell('1,234.5'), '"1,234.5"');
  assert.equal(CSV.csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(CSV.csvCell('two\nlines\r\n\tthree'), 'two lines three');
  assert.equal(CSV.csvCell(null), '');
  assert.equal(CSV.csvCell(undefined), '');
});

test('remediation CSV: BOM, CRLF, header; each failing or in-part check once with its locked word; MSP text labelled', () => {
  const evil = '=HYPERLINK("https://evil.example","click")';
  const m0 = build(stateOf({}, []));
  const fail = controlWith(m0, ['fail']);
  const failCheck = m0.sections.find(x => x.id === 'findings').checks[0].key;
  const st = stateOf({}, [
    { op: 'finding', finding: { title: evil, severity: 'high', description: '+cmd|calc', recommendation: '@SUM(1)', owner: '-Jo', due: '2027-01-31', controls: [fail.key], status: 'open' } },
    { op: 'recommendation', recommendation: { title: 'Roll out MFA', text: '=1+2', priority: 'P1', effort: 'M', quarter: '2027 Q1', owner: 'Contoso IT', price: '£900', checks: [failCheck] } },
  ]);
  const m = build(st);
  const text = CSV.remediationCsv(m);
  assert.ok(text.startsWith(CSV.BOM));
  assert.ok(text.includes('\r\n') && !/[^\r]\n/.test(text));
  const rows = parse(text);
  assert.deepEqual(rows[0], CSV.REMEDIATION_HEAD);
  for (const r of rows.slice(1)) {
    assert.equal(r.length, CSV.REMEDIATION_HEAD.length);
    for (const c of r) assert.ok(!/^[=+@]/.test(c) && !/^-[^\d]/.test(c), `formula cell ${c}`);
  }
  const sec = m.sections.find(s => s.id === 'findings');
  const checkRows = rows.filter(r => r[3] === 'Liongard check');   // L24: Client is column 3
  assert.deepEqual([...new Set(checkRows.map(r => r[4]))].sort(), sec.checks.map(c => c.key).sort());
  for (const c of sec.checks) assert.ok(checkRows.filter(r => r[4] === c.key).every(r => r[6] === c.word.split(' · ')[0]), c.key);
  const finding = rows.find(r => r[3] === 'MSP finding');
  assert.equal(finding[5], `'${evil}`);
  assert.match(finding[14], /^Finding raised by Contoso IT$/);
  const planned = checkRows.find(r => r[4] === failCheck && r[14].startsWith('Recommendation from'));
  assert.ok(planned, 'the recommendation sits on its check row');
  assert.equal(planned[15], 'P1');
  // No recommendation is listed twice.
  assert.equal(rows.filter(r => r[3] === 'MSP recommendation').length, 0);
});

test('gap CSV: every control without a technical PASS appears once, with its D16 word; no PASS rows', () => {
  const m = build(stateOf({ frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'] }, []));
  const rows = parse(CSV.gapCsv(m));
  assert.deepEqual(rows[0], CSV.GAP_HEAD);
  const body = rows.slice(1);
  const expected = m.locked.frameworks.flatMap(f => f.controls.map(k => m.locked.controls[k]).filter(c => c.status !== 'pass'));
  assert.equal(body.length, expected.length);
  for (const c of expected) {
    const r = body.find(x => x[5] === c.id && x[3] === m.locked.frameworks.find(f => f.id === c.packId).name);
    assert.ok(r, c.key);
    const w = c.word.split(' · ')[0];
    assert.equal(r[8], w === 'NOT ASSESSED' ? 'NOT TESTED BY LIONGARD' : w);   // must-fix report-content rename
  }
  assert.ok(body.every(r => !/^PASS/.test(r[8])));
});

test('AC-21 (CSV): the client edition names nobody; the lists are rebuilt identically from the same model', () => {
  for (const scenario of ['northwind', 'mfa-46-of-47']) {
    const s = snap(scenario);
    const m = build(stateOf({ frameworks: ['ce', 'cis-ig1', 'pci'] }, []), { scenario });
    const out = CSV.remediationCsv(m) + CSV.gapCsv(m);
    const names = new Set();
    for (const c of s.checks) for (const it of c.items || []) if (it.t && String(it.t).length > 3) names.add(String(it.t));
    for (const src of s.sources || []) if (src.name && src.name.length > 3) names.add(src.name);
    assert.ok(names.size > 0, scenario);
    for (const n of names) assert.ok(!out.includes(n), `${scenario}: ${n} in the client CSV`);
    assert.equal(CSV.remediationCsv(JSON.parse(JSON.stringify(m))), CSV.remediationCsv(m));
  }
  assert.throws(() => CSV.gapCsv({}), /not a report model/);
});
