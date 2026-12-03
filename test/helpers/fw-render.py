# Framework-native render smoke, PyMuPDF side. Usage: python3 test/helpers/fw-render.py <dir>
# Reads <dir>/manifest.json (fw-render-main.js) and prints { file: [problem, ...] }. Per PDF:
#   - the cover is one page: page 1 holds the classification strip, "Not a certification", every framework's
#     "Mapped to ... terms" line and (technical) the personal-data notice; page 2 starts "About this report";
#   - the page size is the client's country's (L11);
#   - no page has under 200 characters of body text (same body/footer split as page-map.py);
#   - no page ends on a control table header (old or framework-native column names) with no row under it;
#   - guard-rail text scans on the printed text: no "Who certifies", no "achieved" in the E8 sense.
import json, os, re, sys
import fitz

SIZES = {"A4": (595.28, 841.89), "Letter": (612.0, 792.0)}
MIN_BODY = 200
sq = lambda s: re.sub(r"\s+", " ", s).strip()
nos = lambda s: re.sub(r"\s+", "", s).lower()
HEADER_END = re.compile(r"(Result|Liongard result) (Detail|Evidence|Practices \(Liongard evidence and attestations\))$")

def body(page):
    h = page.rect.height
    return " ".join(sq(b[4]) for b in page.get_text("blocks") if sq(b[4]) and sq(b[4]) != "DRAFT" and b[1] <= h - 48)

def check(d, e):
    p = []
    doc = fitz.open(os.path.join(d, e["file"]))
    w, h = doc[0].rect.width, doc[0].rect.height
    W, H = SIZES[e["expectSize"]]
    if abs(w - W) > 1.5 or abs(h - H) > 1.5:
        p.append(f"size {w:.1f}x{h:.1f}, expected {e['expectSize']}")
    t1, t2 = doc[0].get_text(), doc[1].get_text() if doc.page_count > 1 else ""
    for label, needle in [("classification", e["classification"]), ("Not a certification", e["notCert"]), ("names notice", e["names"])] + [("notOfficial", n) for n in e["notOfficial"]]:
        if not needle:
            continue
        if nos(needle) not in nos(t1):
            p.append(f"page 1: no {label}: {needle[:60]!r}")
    # Must-fix report-content: the executive summary follows the cover (About this report comes after it).
    if "executive summary" not in t2.lower()[:400]:
        p.append("page 2 does not start Executive summary (cover spilled)")
    full = []
    for i, page in enumerate(doc, 1):
        b = body(page)
        full.append(b)
        if len(b) < MIN_BODY:
            p.append(f"p{i}: {len(b)} chars of body text: {b[:80]!r}")
        if HEADER_END.search(b):
            p.append(f"p{i}: ends on a control table header with no row")
    text = " ".join(full)
    if "Who certifies" in text:
        p.append("prints 'Who certifies'")
    if re.search(r"(ML\s?\d|Maturity Level \w+)[^.]{0,12}achieved|achieved Maturity Level", text, re.I):
        p.append("prints an E8 'achieved' line")
    return p

d = sys.argv[1]
man = json.load(open(os.path.join(d, "manifest.json")))
print(json.dumps({e["file"]: check(d, e) for e in man}))
