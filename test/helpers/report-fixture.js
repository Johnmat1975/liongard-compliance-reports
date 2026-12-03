// WP8 test helper: a synthetic draft + register over a synthetic snapshot, built with a fixed clock.
const loader = require('../../src/main/report/loader');
const EDITS = require('../../src/main/report/edits');
const MODEL = require('../../src/main/report/model');
const { snapshotOf } = require('./scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const REPORT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

// A counter for ids, so the same test builds the same model every time.
function ids(prefix = 'id') { let n = 0; return () => `${prefix}-${String(++n).padStart(4, '0')}`; }

function draftOf({ frameworks = ['ce', 'gdpr32', 'cis-ig1'], edition = 'client', template = 'qbr', clock = NOW, author = 'Pat Preparer', ...rest } = {}) {
  return EDITS.newDraft({ id: REPORT_ID, instance: 'synth', envId: 9001, clientName: 'Northwind Demo', frameworks, edition, template, clock, author, ...rest }, loaded);
}

// state = { draft, register }; ops applied in order with a fixed author and clock.
function stateOf(opts = {}, ops = []) {
  let st = { draft: draftOf(opts), register: EDITS.newRegister({ instance: 'synth', envId: 9001 }) };
  const env = { clock: opts.clock || NOW, author: opts.author || 'Pat Preparer', loaded, newId: ids('blk') };
  for (const op of ops) st = EDITS.apply(st, op, env);
  return st;
}

const snaps = {};
function snap(name = 'northwind') { return (snaps[name] = snaps[name] || snapshotOf(name, { now: NOW, loaded })); }

function build(st, { scenario = 'northwind', snapshot, clock = NOW, ...opts } = {}) {
  return MODEL.build(snapshot || snap(scenario), loaded, null, st, clock, { msp: { name: 'Contoso IT' }, ...opts });
}

// The first control (in the given packs) whose locked status is in `statuses`.
function controlWith(model, statuses, packs = null) {
  return Object.values(model.locked.controls).find(c => statuses.includes(c.status) && (!packs || packs.includes(c.packId)));
}

module.exports = { NOW, loaded, REPORT_ID, ids, draftOf, stateOf, snap, build, controlWith };
