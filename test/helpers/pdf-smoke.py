# AC-23 / AC-24 (PDF part) smoke, PyMuPDF side. Usage: python3 test/helpers/pdf-smoke.py <dir>
# Reads <dir>/manifest.json (written by pdf-smoke-main.js) and prints one JSON object: { file: [problem, ...] }.
# Checks per PDF: every control ID in the text layer; "Page N of M" on every page; DRAFT on every page of a draft and
# on none of an issued report; the Compliance basis statement and provenance line present; none of "undefined",
# "NaN", "[object Object]", "Loading", "null"; page size A4 or Letter within 1 pt; /MarkInfo /Marked true,
# /StructTreeRoot and /Lang in the catalog; an Info /Title (not in the catalog: WP0 recorded gap).
import json, os, re, sys
import fitz

SIZES = {"A4": (595.28, 841.89), "Letter": (612.0, 792.0)}
BAD = re.compile(r"\b(undefined|NaN|Loading|null)\b|\[object Object\]")
squash = lambda s: re.sub(r"\s+", "", s)

def check(d, e):
    p = []
    doc = fitz.open(os.path.join(d, e["file"]))
    n = doc.page_count
    texts = [pg.get_text() for pg in doc]
    allsq = squash("".join(texts))
    for i, t in enumerate(texts, 1):
        if f"Page {i} of {n}" not in " ".join(t.split()):
            p.append(f"page {i}: no 'Page {i} of {n}'")
        has_draft = "DRAFT" in t
        if e["draft"] and not has_draft:
            p.append(f"page {i}: no DRAFT mark")
        if not e["draft"] and has_draft:
            p.append(f"page {i}: DRAFT on an issued report")
        m = BAD.search(t)
        if m:
            p.append(f"page {i}: bad word {m.group(0)!r}")
        w, h = doc[i - 1].rect.width, doc[i - 1].rect.height
        W, H = SIZES[e["pageSize"]]
        if abs(w - W) > 1.5 or abs(h - H) > 1.5:
            p.append(f"page {i}: size {w:.1f}x{h:.1f}, expected {e['pageSize']}")
    missing = [c for c in e["controlIds"] if squash(c) not in allsq]
    if missing:
        p.append(f"control IDs missing: {missing[:10]}")
    for label in ("statement", "provenance"):
        if squash(e[label])[:80] not in allsq:
            p.append(f"{label} not found")
    cat = doc.xref_object(doc.pdf_catalog())
    for key in ("/MarkInfo", "/StructTreeRoot", "/Lang"):
        if key not in cat:
            p.append(f"catalog has no {key}")
    if not re.search(r"/Marked\s+true", cat):
        p.append("/MarkInfo is not /Marked true")
    if not (doc.metadata or {}).get("title"):
        p.append("no Info title")
    return p, n

d = sys.argv[1]
man = json.load(open(os.path.join(d, "manifest.json")))
out = {}
for e in man:
    probs, pages = check(d, e)
    out[e["file"]] = {"problems": probs, "pages": pages}
print(json.dumps(out))
