#!/usr/bin/env python3
# Usage (dev only, needs Pillow): python3 scripts/make-icon.py build/icon.png
# Compliance Reports app icon (4 Dec 2026): same family as the Ops Portal icon (rounded square, Liongard palette)
# but distinct: action-blue gradient, a white shield with a check, gold bar, "REPORTS".
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
S = 4                      # supersample
W = 1024 * S
img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
# Background: rounded square with a vertical gradient (Liongard action blue).
top, bot = (0x1C, 0x47, 0xA6), (0x2F, 0x6F, 0xE0)
grad = Image.new('RGBA', (W, W))
gd = ImageDraw.Draw(grad)
for y in range(W):
    t = y / (W - 1)
    gd.line([(0, y), (W, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bot)) + (255,))
mask = Image.new('L', (W, W), 0)
md = ImageDraw.Draw(mask)
m, r = 40 * S, 190 * S
md.rounded_rectangle([m, m, W - m, W - m], radius=r, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
# Shield: white, a classic heater shield (flat top with a slight peak, straight sides, curved to a point).
cx, top_y, sw, sh = W // 2, 200 * S, 440 * S, 520 * S
l, rgt, bottom = cx - sw // 2, cx + sw // 2, top_y + sh
side_end = top_y + int(sh * 0.42)
def qbez(p0, p1, p2, n=80):
    return [((1-t)**2*p0[0] + 2*(1-t)*t*p1[0] + t*t*p2[0], (1-t)**2*p0[1] + 2*(1-t)*t*p1[1] + t*t*p2[1]) for t in (i / n for i in range(1, n + 1))]
pts = [(l, top_y + 34 * S), (cx, top_y), (rgt, top_y + 34 * S), (rgt, side_end)]
pts += qbez((rgt, side_end), (rgt, bottom - 120 * S), (cx, bottom))
pts += qbez((cx, bottom), (l, bottom - 120 * S), (l, side_end))
d.polygon(pts, fill=(255, 255, 255, 255))
# Check mark in navy inside the shield.
navy = (0x0B, 0x1F, 0x3A, 255)
cw = 46 * S
c1, c2, c3 = (cx - 115 * S, top_y + 250 * S), (cx - 30 * S, top_y + 335 * S), (cx + 130 * S, top_y + 160 * S)
d.line([c1, c2, c3], fill=navy, width=cw, joint='curve')
for p in (c1, c3):
    d.ellipse([p[0] - cw // 2, p[1] - cw // 2, p[0] + cw // 2, p[1] + cw // 2], fill=navy)
# Gold bar and REPORTS.
gold = (0xF2, 0xA8, 0x3B, 255)
by = 770 * S
d.rounded_rectangle([212 * S, by - 16 * S, 812 * S, by + 16 * S], radius=16 * S, fill=gold)
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 104 * S)
txt = 'REPORTS'
tw = d.textlength(txt, font=font)
d.text((cx - tw / 2, 808 * S), txt, font=font, fill=(255, 255, 255, 255))
out = img.resize((1024, 1024), Image.LANCZOS)
out.save(sys.argv[1])
print('saved', sys.argv[1])
