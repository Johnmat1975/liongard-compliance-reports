// Live fix L4 (Collect half, package engine-truth): the MSP's own inspector upkeep shows on the Collect screen as
// "For your team: …", counted by the report's schedule words (ipc/run.js upkeepOf), and never as a client finding.
// The run outcome is the real coverageOf() over a live-shaped synthetic snapshot (test/helpers/live-shapes.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, viewText } = require('./helpers/renderer');
const { coverageOf } = require('../src/main/ipc/run');
const loader = require('../src/main/report/loader');
const RECENCY = require('../src/main/report/recency');
const { liveSnapshot } = require('./helpers/live-shapes');

const NW = { ID: 9001, Name: 'Northwind Demo' };
const loaded = loader.loadDefault();

// A runner that has already finished one pull with this coverage (the screen shows the last outcome on re-entry).
function finished(coverage) {
  const last = { runId: 'run-0001', envId: NW.ID, envName: NW.Name, instance: 'synth', startedOn: '2026-11-30T09:59:00.000Z', finishedOn: '2026-11-30T10:00:00.000Z', state: 'done', snapshotId: 'run-0001', partErrors: {}, truncated: [], coverage };
  return { start: () => { throw new Error('not in this test'); }, cancel: () => ({ ok: false }), status: () => ({ running: null, last }), wait: async () => last };
}
async function collectScreen(coverage) {
  const b = await boot({ settings: { env: NW }, runner: finished(coverage) });
  Object.assign(b.App.wizardFor(NW.ID), { frameworks: ['ce'], primary: 'ce', lastRunId: 'run-0001' });
  await b.App.go('collect'); await b.settle(10);
  return b;
}

test('L4: Collect tells the MSP how many inspectors are overdue or failing, before the report is built', async () => {
  const snap = liveSnapshot('daily-5d-backup-failing', { loaded });
  const cov = coverageOf(snap, RECENCY.LIMITS, { loaded, packIds: ['ce'] });
  const b = await collectScreen(cov);
  const line = b.doc.getElementById('teamUpkeep');
  assert.ok(line, 'the upkeep line is shown');
  const { overdue, failing, notScheduled } = cov.upkeep;
  const want = [`${overdue} inspectors overdue`, failing ? `${failing} failing` : null, notScheduled ? `${notScheduled} not scheduled` : null].filter(Boolean).join(', ');
  assert.equal(line.textContent.replace(/\s+/g, ' ').trim(), `For your team: ${want}. Fix before issuing: the report shows this evidence’s age.`);
  assert.match(viewText(b.doc), /What Liongard could see.*For your team:/);
  b.close();
});

test('L4: no upkeep line when every inspector is on schedule; one failing inspector alone reads "1 inspector failing"', async () => {
  const b = await collectScreen({ ...coverageOf(liveSnapshot('fresh-daily', { loaded }), RECENCY.LIMITS, { loaded }), upkeep: { of: 40, onSchedule: 40, overdue: 0, failing: 0, notScheduled: 0 } });
  assert.equal(b.doc.getElementById('teamUpkeep'), null);
  b.close();
  const c = await collectScreen({ ...coverageOf(liveSnapshot('fresh-daily', { loaded }), RECENCY.LIMITS, { loaded }), upkeep: { of: 40, onSchedule: 39, overdue: 0, failing: 1, notScheduled: 0 } });
  assert.match(c.doc.getElementById('teamUpkeep').textContent, /^For your team: 1 inspector failing\. Fix before issuing/);
  c.close();
});
