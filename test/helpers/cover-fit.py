# L12 cover-fit smoke, PyMuPDF side. Usage: python3 test/helpers/cover-fit.py <dir>
# Reads <dir>/manifest.json (written by cover-fit-main.js) and prints one JSON object: { file: [problem, ...] }.
# Per PDF: the page size is the one the client's country gives (L11); the client name wraps to 2 lines (the stress is
# real); page 1 holds the whole cover: the classification strip, "Not a certification" and, in the technical edition,
# the personal-data notice; page 2 is NOT a cover spill: it starts the next section ("About this report") and carries
# none of the cover's strip or notice.
import json, os, re, sys
import fitz

SIZES = {"A4": (595.28, 841.89), "Letter": (612.0, 792.0)}
sq = lambda s: re.sub(r"\s+", "", s).lower()

def check(d, e):
    p = []
    doc = fitz.open(os.path.join(d, e["file"]))
    if doc.page_count < 2:
        return ["fewer than 2 pages"]
    w, h = doc[0].rect.width, doc[0].rect.height
    W, H = SIZES[e["expectSize"]]
    if e["pageSize"] != e["expectSize"] or abs(w - W) > 1.5 or abs(h - H) > 1.5:
        p.append(f"size {w:.1f}x{h:.1f} ({e['pageSize']}), expected {e['expectSize']}")
    t1, t2 = doc[0].get_text(), doc[1].get_text()
    if any(e["client"] in line for line in t1.split("\n")):
        p.append("client name fits on one line: the 2-line stress case is not exercised")
    if sq(e["client"]) not in sq(t1):
        p.append("client name not on page 1")
    for label, needle in (("classification strip", e["classification"]), ("Not a certification box", e["notCert"]), ("personal-data notice", e["names"])):
        if not needle:
            continue
        if sq(needle) not in sq(t1):
            p.append(f"page 1: no {label}")
        if sq(needle) in sq(t2):
            p.append(f"page 2: cover spill ({label} on page 2)")
    # Must-fix report-content: the executive summary follows the cover (About this report comes after it).
    if "executive summary" not in t2.lower()[:400]:
        p.append("page 2 does not start the next section (Executive summary)")
    return p

d = sys.argv[1]
man = json.load(open(os.path.join(d, "manifest.json")))
print(json.dumps({e["file"]: check(d, e) for e in man}))
