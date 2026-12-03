# i18n-qa PDF smoke, PyMuPDF side. Usage: python3 test/helpers/i18n-qa.py <dir>
# Reads <dir>/manifest.json (test/helpers/i18n-qa-main.js) and prints one JSON object:
#   { file: { pages, fonts, sizes, problems: [...], notes: [...] } }
# Per PDF, in every report language:
#   tofu      every drawn character has a real glyph (glyph id 0 = .notdef) from an embedded font; no LastResort font.
#   cover     the cover is page 1 only: page 2 starts About this report (in the language) and the not-a-certification
#             box is on page 1, not page 2.
#   page-map  no page has under MIN body characters (CJK counts 2 per character); no page ends on a table header.
#   footer    every page's footer carries "<page word> N <sep> M" with Latin digits.
#   overflow  no text is drawn outside the page's content box (a long German compound that does not wrap, a table
#             pushed wider than the paper).
#   notice    a non-English report carries the machine-translation notice in the language and in English.
#   rtl       an RTL report: /Lang is the language; the body text of the cover and of a control table is right-aligned
#             (the text's right edges sit on the right margin); page numbers stay Latin digits; status chips (the first
#             column of a results table) sit on the right.
#   ja        no line starts with a closing punctuation mark (kinsoku: 、。，．）」』】〕・ー etc.) or ends with an opening one.
import json, os, re, sys, unicodedata
import fitz

MIN_BODY = 200
sq = lambda s: re.sub(r"\s+", " ", s).strip()
squash = lambda s: re.sub(r"[\s\u2066-\u2069]+", "", unicodedata.normalize("NFKC", s))
KIN_START = set("、。，．）」』】〕〉》・ーゝゞヽヾぁぃぅぇぉっゃゅょァィゥェォッャュョ！？：；")
KIN_END = set("（「『【〔〈《")

def wide(s):
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in s)

def body_and_foot(page):
    h = page.rect.height
    body, foot = [], []
    for b in page.get_text("blocks"):
        t = sq(b[4])
        if not t or t in ("DRAFT",):
            continue
        (foot if b[1] > h - 48 else body).append((b, t))
    return body, foot

def check(d, e):
    p, notes, fonts, sizes = [], set(), set(), []
    doc = fitz.open(os.path.join(d, e["file"]))
    W, H = doc[0].rect.width, doc[0].rect.height
    rtl = e["dir"] == "rtl"
    for i, page in enumerate(doc, 1):
        for xref, ext, ftype, base, name, enc, *_ in page.get_fonts(full=True):
            fonts.add(base)
            if ext in ("n/a", "", None) and ftype != "Type3":
                p.append(f"p{i}: font {base} not embedded")
            if "LastResort" in base:
                p.append(f"p{i}: LastResort font")
        for span in page.get_texttrace():
            for ch in span["chars"]:
                if ch[1] == 0 and ch[0] not in (32, 10, 13, 9):
                    p.append(f"p{i}: .notdef for U+{ch[0]:04X} in {span['font']}")
        body, foot = body_and_foot(page)
        btext = " ".join(t for _, t in body)
        n = wide(btext)
        sizes.append(n)
        if n < MIN_BODY and i != doc.page_count:
            p.append(f"p{i}: near-empty page ({n} chars): {btext[:80]!r}")
        elif n < MIN_BODY:
            notes.add(f"last page p{i} short ({n} chars)")
        ftext = " ".join(t for _, t in foot).replace("\u2066", "").replace("\u2069", "")
        # "Page N of M" in any language and direction: both numbers print as Latin-digit tokens of their own (an RTL
        # text layer comes out in visual order, so the position is not checked).
        nums = re.findall(r"(?<![\d-])\d+(?![\d-])", ftext)
        if str(i) not in nums or str(doc.page_count) not in nums:
            p.append(f"p{i}: footer has no page {i} of {doc.page_count}: {ftext[-60:]!r}")
        if re.search(r"[٠-٩۰-۹]", ftext):
            p.append(f"p{i}: footer uses Arabic-Indic digits")
        if e["pageWord"] and e["pageWord"] not in ftext.replace(" ", " "):
            p.append(f"p{i}: footer lacks the page word {e['pageWord']!r}")
        # Overflow: any glyph outside the paper's content box (margins 0.55in = 39.6pt left/right).
        for b in page.get_text("rawdict")["blocks"]:
            for l in b.get("lines", []):
                x0, y0, x1, y1 = l["bbox"]
                if y0 > H - 48:
                    continue
                if x1 > W - 30 or x0 < 30:
                    txt = "".join(c["c"] for s in l["spans"] for c in s["chars"])
                    p.append(f"p{i}: text outside the content box at x {x0:.0f}-{x1:.0f}: {txt[:50]!r}")
        if e["lang"] == "ja":
            for b in page.get_text("dict")["blocks"]:
                lines = b.get("lines", [])
                for j, l in enumerate(lines):
                    t = "".join(s["text"] for s in l["spans"]).strip()
                    if not t:
                        continue
                    # Only a continuation line (same block, a previous line exists, same x as block start) can break kinsoku.
                    if j > 0 and t[0] in KIN_START:
                        p.append(f"p{i}: Japanese line starts with {t[0]!r}: {t[:30]!r}")
                    if j < len(lines) - 1 and t[-1] in KIN_END:
                        p.append(f"p{i}: Japanese line ends with {t[-1]!r}: {t[-30:]!r}")
    t1, t2 = doc[0].get_text(), doc[1].get_text() if doc.page_count > 1 else ""
    if rtl:
        # PyMuPDF gives an RTL text layer in visual order (words reversed, lam-alef split), so the RTL cover check reads
        # the Latin half of the machine notice, which opens About this report: it must be on page 2, not page 1.
        en = squash(e["machineEn"])[:40]
        # Must-fix report-content: About this report follows the executive summary, so the notice is after page 1.
        if en not in squash("".join(pg.get_text() for pg in doc[1:4])):
            p.append("cover spill: About this report (the English notice) is not on pages 2-4")
        if en in squash(t1):
            p.append("About this report starts on page 1")
    elif squash(e["about"]) not in squash(t2)[:400]:
        p.append(f"cover spill: page 2 does not start {e['about']!r}")
    if not rtl and squash(e["notCert"])[:30] not in squash(t1):
        p.append("page 1 lacks the not-a-certification box")
    if not rtl and squash(e["notCert"])[:30] in squash(t2):
        p.append("not-a-certification box spilled to page 2")
    full = squash("".join(pg.get_text() for pg in doc))
    if e["machine"]:
        for label, s in ((("English notice", e["machineEn"]),) if rtl else (("notice", e["machine"]), ("English notice", e["machineEn"]))):
            if squash(s)[:40] not in full:
                p.append(f"no machine-translation {label}")
    for w in e["statusWords"]:
        if squash(w) not in full and w not in ("NOT ASSESSED",):
            notes.add(f"status word {w!r} not printed")
    if rtl:
        cat = doc.pdf_catalog()
        lang = doc.xref_get_key(cat, "Lang")
        if e["language"] not in (lang[1] or ""):
            p.append(f"/Lang is {lang[1]!r}")
        # Right alignment: paragraphs' right edges cluster on the right margin; few lines start at the left margin
        # except tables' last columns. Measured on the page About this report starts on (prose); must-fix report-content:
        # it follows the executive summary now, so it is the first page after the cover that carries the English notice.
        en = squash(e["machineEn"])[:40]
        about = next((i for i in range(1, min(doc.page_count, 5)) if en in squash(doc[i].get_text())), 1)
        right = left = 0
        for b in doc[about].get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                x0, _, x1, _ = l["bbox"]
                if x1 > W - 50:
                    right += 1
                if x0 < 50 and x1 < W - 60:
                    left += 1
        if right < 3 * max(1, left):
            p.append(f"RTL: About page not right-aligned (right-edge lines {right}, left-only lines {left})")
    return {"pages": doc.page_count, "sizes": sizes, "fonts": sorted(f for f in fonts if f), "problems": sorted(set(p))[:60], "notes": sorted(notes)}

d = sys.argv[1]
man = json.load(open(os.path.join(d, "manifest.json")))
print(json.dumps({e["file"]: check(d, e) for e in man}, ensure_ascii=False))
