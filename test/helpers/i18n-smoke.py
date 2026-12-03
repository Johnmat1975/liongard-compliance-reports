# i18n foundation PDF smoke, PyMuPDF side. Usage: python3 test/helpers/i18n-smoke.py <dir>
# Reads <dir>/manifest.json (written by i18n-smoke-main.js) and prints one JSON object: { file: { pages, fonts, problems } }.
# "No tofu": on every page every character drawn comes from an embedded font (a font file, or a Type3 font whose glyph
# outlines are in the PDF itself: Chromium writes system CJK and Devanagari fonts that way) with a real glyph (glyph id 0
# is .notdef, the empty box), and no font is Apple's LastResort (the box font). Each sample string's letters are in the
# text layer (compared after NFKC: Chromium's Type3 text layer maps some kanji to their Kangxi radical forms, which look
# the same). U+FFFD in the text layer (a Devanagari conjunct with no single code point) is reported under "notes": it
# affects copy and search, not what prints.
import json, os, re, sys, unicodedata
import fitz

squash = lambda s: re.sub(r"\s+", "", unicodedata.normalize("NFKC", s))

def check(d, e):
    problems, notes, fonts = [], set(), set()
    doc = fitz.open(os.path.join(d, e["file"]))
    text = ""
    for i, page in enumerate(doc, 1):
        for xref, ext, ftype, base, name, enc, *_ in page.get_fonts(full=True):
            fonts.add(base)
            if ext in ("n/a", "", None) and ftype != "Type3":
                problems.append(f"page {i}: font {base} is not embedded")
            if "LastResort" in base:
                problems.append(f"page {i}: LastResort (missing-glyph) font used")
        for span in page.get_texttrace():
            for ch in span["chars"]:
                ucs, gid = ch[0], ch[1]
                if gid == 0 and ucs not in (32, 10, 13, 9):
                    problems.append(f"page {i}: .notdef for U+{ucs:04X} {chr(ucs)!r} in {span['font']}")
                if ucs == 0xFFFD:
                    notes.add(f"U+FFFD in the text layer ({span['font']})")
        text += page.get_text()
    flat = squash(text)
    for s in e["expect"]:
        # Complex scripts (Thai, Devanagari, Arabic) can come back with marks reordered; the check is per base letter.
        letters = [c for c in squash(s) if unicodedata.category(c)[0] in "LN"]
        missing = [c for c in letters if c not in flat]
        if missing:
            problems.append(f"text layer lacks {''.join(sorted(set(missing)))!r} of {s[:30]!r}")
    if e["dir"] == "rtl":
        cat = doc.pdf_catalog()
        lang = doc.xref_get_key(cat, "Lang")
        if e["language"] not in (lang[1] or ""):
            problems.append(f"/Lang is {lang[1]!r}, expected {e['language']}")
    return {"pages": doc.page_count, "fonts": sorted(f for f in fonts if f), "problems": sorted(set(problems))[:40], "notes": sorted(notes)}

d = sys.argv[1]
manifest = json.load(open(os.path.join(d, "manifest.json")))
print(json.dumps({e["file"]: check(d, e) for e in manifest}))
