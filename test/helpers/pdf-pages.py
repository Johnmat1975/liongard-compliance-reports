# L23 PDF text extraction for the live QA scan (test/helpers/live-scan.js). Dev and test only.
# Usage: python3 test/helpers/pdf-pages.py <out.json> <file.pdf>...
# Writes { "<basename>": { "width", "height", "title", "pages": [{ "text", "body", "foot" }] } } to <out.json>.
# body = the page's text above the printToPDF footer band, without the DRAFT watermark (as page-map.py measures it);
# foot = the footer band's text; text = everything, in reading order.
import json, os, re, sys
import fitz

sq = lambda s: re.sub(r"\s+", " ", s).strip()

def page_of(page):
    h = page.rect.height
    body, foot = [], []
    for b in page.get_text("blocks"):
        t = sq(b[4])
        if not t or t == "DRAFT":
            continue
        (foot if b[1] > h - 48 else body).append(t)
    return {"text": page.get_text(), "body": " ".join(body), "foot": " ".join(foot)}

def extract(path):
    doc = fitz.open(path)
    r = doc[0].rect if doc.page_count else fitz.Rect(0, 0, 0, 0)
    return {"width": r.width, "height": r.height, "title": (doc.metadata or {}).get("title") or "",
            "pages": [page_of(p) for p in doc]}

if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Usage: python3 test/helpers/pdf-pages.py <out.json> <file.pdf>...")
    out = {os.path.basename(f): extract(f) for f in sys.argv[2:]}
    with open(sys.argv[1], "w", encoding="utf-8") as fh:
        json.dump(out, fh)
