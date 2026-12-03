// Test fixtures: the checked-in synthetic client "Northwind Demo" (test/fixtures-synth), lifted from the Ops Portal's
// test/helpers/fixtures.js. Tests never read real captures (any fixtures/ folder), so a fresh clone is testable.
const path = require('node:path');
const fs = require('node:fs');
const DIR = path.join(__dirname, '..', 'fixtures-synth');

// A fresh deep copy each call, so a test that mutates its input can't leak into another test.
function fixture(panel) {
  const file = path.join(DIR, `${panel}-synth.json`);
  if (!fs.existsSync(file)) throw new Error(`Missing synthetic fixture ${path.relative(process.cwd(), file)}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
const panels = () => fs.readdirSync(DIR).filter(f => f.endsWith('-synth.json')).map(f => f.replace('-synth.json', ''));

module.exports = { fixture, panels, DIR };
