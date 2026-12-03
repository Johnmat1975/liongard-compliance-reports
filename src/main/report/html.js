// Safe HTML building for the report (WP9, spec D14, GR-6, AC-16, BUILD-RULES hard rule 9).
//
// Every string that came from Liongard or the MSP is escaped before it reaches HTML. The report renderer builds its
// markup only through the html`` tag below, which escapes every interpolated value unless the value is already a
// SafeHtml (made by html`` itself, raw() or md()). raw() is for constants written in this codebase (SVG glyphs, the
// stylesheet, validated data: URIs); never pass it data.
//
//   html`<p>${name}</p>`      name is escaped
//   html`<ul>${items.map(i => html`<li>${i}</li>`)}</ul>`   arrays are joined; their SafeHtml parts stay as they are
//   md(text)                  the MSP Markdown subset (D14), escaped first, then formatted
//
// null, undefined and false print nothing (so `${cond && html`...`}` works); numbers print as numbers.

class SafeHtml {
  constructor(s) { this.s = String(s); }
  toString() { return this.s; }
}

// Same escaping as the Ops Portal's shared.js esc(), copied into main: text and attribute values alike.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);

// Mark a constant as safe HTML. Only for strings written in this codebase.
const raw = s => (s instanceof SafeHtml ? s : new SafeHtml(s == null ? '' : s));

// One interpolated value → safe HTML text.
function part(v) {
  if (v == null || v === false) return '';
  if (v instanceof SafeHtml) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}

// The tagged template.
function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += part(values[i]) + strings[i + 1];
  return new SafeHtml(out);
}

// Join a list of safe parts with a safe separator.
const join = (list, sep = '') => new SafeHtml(list.map(part).join(part(sep)));

// ---------- The MSP Markdown subset (D14) ----------
// Paragraphs (blank line), bullets ("- " or "* " at the start of a line), **bold**, *italic* or _italic_.
// Links: [text](https://…) prints as "text (https://…)", and a bare URL stays text. Nothing becomes a link, an image or
// raw HTML: the input is escaped before any formatting is applied, so "<img …>" prints as the characters "<img …>".
const HTTPS_LINK = /\[([^\]\n]{1,500})\]\((https:\/\/[^\s)]{1,2000})\)/g;

function inline(line) {
  let s = line.replace(HTTPS_LINK, (_, t, u) => `${t} (${u})`);
  s = esc(s);
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[\s(])_([^_\s][^_\n]*?)_(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>');
  return s;
}

// md(text) → SafeHtml of <p> and <ul> blocks.
function md(text) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
  if (!src) return raw('');
  const out = [];
  for (const para of src.split(/\n\s*\n/)) {
    const lines = para.split('\n');
    let list = null, prose = [];
    const flush = () => {
      if (prose.length) { out.push(`<p>${prose.map(inline).join('<br>')}</p>`); prose = []; }
      if (list) { out.push(`<ul>${list.map(l => `<li>${inline(l)}</li>`).join('')}</ul>`); list = null; }
    };
    for (const l of lines) {
      const b = /^\s*[-*]\s+(.*)$/.exec(l);
      if (b) { if (prose.length) { out.push(`<p>${prose.map(inline).join('<br>')}</p>`); prose = []; } (list = list || []).push(b[1]); }
      else { if (list) { out.push(`<ul>${list.map(x => `<li>${inline(x)}</li>`).join('')}</ul>`); list = null; } prose.push(l); }
    }
    flush();
  }
  return raw(out.join(''));
}

// A data: URI for an image, accepted only when it is a PNG or JPEG in base64 (D13: main re-encodes logos to PNG, so
// this is a second, cheap check). Anything else gives null and the image is left out.
const DATA_IMG = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;
const dataImage = v => (typeof v === 'string' && v.length < 4e6 && DATA_IMG.test(v) ? v : null);

module.exports = { html, raw, esc, md, join, dataImage, SafeHtml };
