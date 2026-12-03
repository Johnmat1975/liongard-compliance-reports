"""WP0 spike (throwaway): read back the PDFs that scripts/spike-pdf.js wrote and print what Chromium produced.

    python3 scripts/spike-pdf-inspect.py .qa/wp0

Needs PyMuPDF (pip3 install --user pymupdf). Only reads files the spike generated from synthetic HTML.
Checks: catalog flags (/MarkInfo, /StructTreeRoot, /Lang, /Outlines, /Title, /Metadata), Info title, page size,
"Page N of M" on every page, footer font/size/colour, /Artifact marks, structure roles, figure /Alt,
and the AC-23 bad words. WP10's AC-23 smoke can reuse the same calls.
"""
import glob
import os
import re
import sys
from collections import Counter

import fitz  # PyMuPDF

BAD = ("undefined", "NaN", "[object Object]", "null", "Loading")


def spans(page, pred):
    for b in page.get_text("dict")["blocks"]:
        for line in b.get("lines", []):
            for s in line["spans"]:
                if pred(s):
                    yield s


def roles(doc):
    c, alts = Counter(), []
    for x in range(1, doc.xref_length()):
        try:
            o = doc.xref_object(x)
        except Exception:
            continue
        if "/StructElem" not in o:
            continue
        m = re.search(r"/S /(\w+)", o)
        if m:
            c[m.group(1)] += 1
            a = re.search(r"/Alt \(([^)]*)\)", o)
            if a:
                alts.append((m.group(1), a.group(1)))
    return c, alts


def main(folder):
    for f in sorted(glob.glob(os.path.join(folder, "*.pdf"))):
        d = fitz.open(f)
        n = d.page_count
        cat = d.xref_object(d.pdf_catalog())
        flags = [k for k in ("/MarkInfo", "/StructTreeRoot", "/Lang", "/Outlines", "/Title", "/Metadata") if k in cat]
        text = "".join(p.get_text() for p in d)
        foot = {(s["font"], round(s["size"], 2), "#%06x" % s["color"])
                for p in d for s in spans(p, lambda s, h=p.rect.height: s["bbox"][1] > h - 50)}
        r, alts = roles(d)
        print(os.path.basename(f))
        print("  pages", n, "size pt", (round(d[0].rect.width), round(d[0].rect.height)), "catalog", flags,
              "info title", repr(d.metadata.get("title")), "producer", d.metadata.get("producer"))
        print("  Page N of M on every page:", all(f"Page {i + 1} of {n}" in d[i].get_text() for i in range(n)),
              "| /Artifact marks:", sum(p.read_contents().count(b"/Artifact") for p in d),
              "| outline entries:", len(d.get_toc()))
        print("  footer spans:", foot)
        print("  roles:", dict(r), "alts:", alts)
        print("  bad words:", [w for w in BAD if re.search(r"\b" + re.escape(w) + r"\b", text)])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".qa/wp0")
