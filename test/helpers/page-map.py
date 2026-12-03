# L18/L21 page-map smoke, PyMuPDF side. Usage: python3 test/helpers/page-map.py <dir>
# Reads <dir>/manifest.json (written by page-map-main.js) and prints one JSON object:
#   { file: { "pages": [body chars per page], "problems": [problem, ...] } }
# Body text is the page's text above the printToPDF footer band, without the DRAFT watermark.
# Per PDF:
#   L18  no page has under 200 characters of body text (the live orphan pages: a lone sentence, a lone doc footer);
#        the cover is one page (page 2 starts "About this report");
#        no page ends on a control group's heading or table header with no row under it (live Dunder p20);
#        Appendix A prints the schedule word only (no "Not on a schedule, last good data …").
#   L21  the technical edition's Info title ends with "(technical edition: names people)" and every page's footer
#        carries it; the client edition carries it nowhere.
import json, os, re, sys
import fitz

MIN_BODY = 200
sq = lambda s: re.sub(r"\s+", " ", s).strip()

def body_and_foot(page):
    h = page.rect.height
    body, foot = [], []
    for b in page.get_text("blocks"):
        t = sq(b[4])
        if not t or t == "DRAFT":
            continue
        (foot if b[1] > h - 48 else body).append(t)
    return " ".join(body), " ".join(foot)

def check(d, e):
    p, sizes = [], []
    doc = fitz.open(os.path.join(d, e["file"]))
    tech = e["edition"] == "technical"
    mark = e["techMark"]
    title = (doc.metadata or {}).get("title") or ""
    if tech and not title.endswith(mark):
        p.append(f"Info title does not end with {mark!r}: {title!r}")
    if not tech and mark in title:
        p.append("client edition title carries the technical mark")
    for i, page in enumerate(doc, 1):
        body, foot = body_and_foot(page)
        sizes.append(len(body))
        if len(body) < MIN_BODY:
            p.append(f"p{i}: {len(body)} chars of body text: {body[:80]!r}")
        if re.search(r"\bID Requirement Result Detail$", body) or re.search(r"Result Detail$", body):
            p.append(f"p{i}: ends on a control table header with no row")
        if "Inspector Areas Schedule" in body and "Not on a schedule," in body:
            p.append(f"p{i}: Appendix A repeats the schedule reason")
        if tech and mark not in foot:
            p.append(f"p{i}: footer has no technical-edition mark: {foot[:120]!r}")
        if not tech and mark in foot:
            p.append(f"p{i}: client footer carries the technical mark")
        if not re.search(r"Page \d+ of \d+", foot):
            p.append(f"p{i}: footer has no 'Page N of M' (footer wrapped off the page?)")
    # Must-fix report-content: the executive summary follows the cover (About this report comes after it).
    if doc.page_count < 2 or "executive summary" not in doc[1].get_text().lower()[:400]:
        p.append("page 2 does not start Executive summary (cover spilled)")
    return {"pages": sizes, "problems": p}

d = sys.argv[1]
man = json.load(open(os.path.join(d, "manifest.json")))
print(json.dumps({e["file"]: check(d, e) for e in man}))
