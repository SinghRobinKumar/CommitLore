"""Render images/icon.png (256x256) for the VS Code Marketplace.

Run: python scripts/make-icon.py
Draws at 4x and downsamples for smooth edges. Requires Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw

S = 1024  # working size
OUT = 256
root = Path(__file__).resolve().parent.parent
out = root / "images" / "icon.png"
out.parent.mkdir(exist_ok=True)

# Diagonal gradient background: deep indigo -> violet
top, bottom = (30, 27, 75), (109, 40, 217)
grad = Image.new("RGBA", (S, S))
px = grad.load()
for y in range(S):
    for x in range(S):
        t = (x * 0.35 + y * 0.65) / S
        px[x, y] = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=220, fill=255)
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)

white = (255, 255, 255, 255)
soft = (196, 181, 253, 255)  # lavender
gold = (251, 191, 36, 255)

# Commit graph: main line with three commits, a branch that merges back
lw = 44
mx = 330
d.line((mx, 190, mx, 834), fill=white, width=lw)
bx = 560
d.line((mx, 330, bx, 470), fill=soft, width=lw)
d.line((bx, 470, bx, 560), fill=soft, width=lw)
d.line((bx, 560, mx, 700), fill=soft, width=lw)

def node(cx, cy, r, ring, fill):
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=ring)
    ir = r - 26
    d.ellipse((cx - ir, cy - ir, cx + ir, cy + ir), fill=fill)

bg_mid = (70, 34, 150, 255)
node(mx, 250, 70, white, bg_mid)
node(mx, 512, 70, white, bg_mid)
node(mx, 774, 70, white, white)
node(bx, 515, 62, soft, bg_mid)

# Sparkle (four-point star) top-right
def sparkle(cx, cy, R, r, color):
    pts = []
    import math
    for i in range(8):
        ang = math.pi / 4 * i - math.pi / 2
        rad = R if i % 2 == 0 else r
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
    d.polygon(pts, fill=color)

sparkle(730, 300, 190, 46, gold)
sparkle(850, 560, 80, 20, (253, 230, 138, 255))
sparkle(640, 760, 60, 15, (253, 230, 138, 255))

img.resize((OUT, OUT), Image.LANCZOS).save(out)
print(f"wrote {out}")
