#!/usr/bin/env python3
"""AXUMATIC 2D Structural Graphic Language — Study 01 (user-approved design + family-coloured cut dots)."""
import math
import random
from PIL import Image, ImageDraw, ImageFont

S = 2
W, H = 2400, 1550
FONT_DIR = "/usr/share/fonts/truetype/dejavu"

PAPER = (246, 243, 237)
NAVY = (31, 42, 55)
INK = (31, 42, 55)
GREY_TXT = (110, 120, 132)
ORANGE = (249, 115, 22)
BLUE = (37, 99, 235)
CONC = (217, 220, 222)
CONC2 = (222, 225, 227)
SOIL = (246, 231, 200)
SOIL_LINE = (201, 168, 107)
CARD_HDR = (233, 234, 238)
CARD_BG = (253, 251, 247)
CARD_BD = (216, 211, 204)
WHITE = (255, 255, 255)

img = Image.new("RGB", (W * S, H * S), PAPER)
d = ImageDraw.Draw(img)


def F(size, bold=False, italic=False, mono=False):
    # italic requested: oblique face is unavailable in this environment — use regular
    name = "DejaVuSansMono" if mono else "DejaVuSans"
    if bold:
        name += "-Bold"
    return ImageFont.truetype(f"{FONT_DIR}/{name}.ttf", int(size * S))


def line(p1, p2, fill=INK, width=1.0):
    d.line([(p1[0] * S, p1[1] * S), (p2[0] * S, p2[1] * S)], fill=fill, width=max(1, int(width * S)))


def rect(box, outline=INK, width=1.0, fill=None):
    d.rectangle([box[0] * S, box[1] * S, box[2] * S, box[3] * S], outline=outline,
                width=max(1, int(width * S)), fill=fill)


def rrect(box, radius=12, outline=INK, width=1.0, fill=None):
    d.rounded_rectangle([box[0] * S, box[1] * S, box[2] * S, box[3] * S], radius=int(radius * S),
                        outline=outline, width=max(1, int(width * S)), fill=fill)


def text(pos, s, font, fill=INK, anchor="la"):
    d.text((pos[0] * S, pos[1] * S), s, font=font, fill=fill, anchor=anchor)


def rot_text(pos, s, font, fill=INK, angle=90):
    bbox = font.getbbox(s)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    layer = Image.new("RGBA", (w + 14 * S, h + 14 * S), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((7 * S, 7 * S), s, font=font, fill=fill)
    layer = layer.rotate(-angle, expand=True, resample=Image.BICUBIC)
    img.paste(layer, (int(pos[0] * S - layer.size[0] / 2), int(pos[1] * S - layer.size[1] / 2)), layer)


def circle(center, r, outline=INK, width=1.0, fill=None):
    cx, cy = center
    d.ellipse([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S],
              outline=outline, width=max(1, int(width * S)), fill=fill)


def dashed(p1, p2, fill=INK, width=1.0, dash=12, gap=8):
    x1, y1 = p1
    x2, y2 = p2
    L = math.hypot(x2 - x1, y2 - y1)
    if L == 0:
        return
    ux, uy = (x2 - x1) / L, (y2 - y1) / L
    t = 0.0
    while t < L:
        t2 = min(t + dash, L)
        line((x1 + ux * t, y1 + uy * t), (x1 + ux * t2, y1 + uy * t2), fill, width)
        t = t2 + gap


def chain(p1, p2, fill=INK, width=1.0):
    x1, y1 = p1
    x2, y2 = p2
    L = math.hypot(x2 - x1, y2 - y1)
    if L == 0:
        return
    ux, uy = (x2 - x1) / L, (y2 - y1) / L
    t = 0.0
    while t < L:
        for seg, gapv in ((26, 6), (3, 6)):
            t2 = min(t + seg, L)
            if t2 > t:
                line((x1 + ux * t, y1 + uy * t), (x1 + ux * t2, y1 + uy * t2), fill, width)
            t = t2 + gapv
            if t >= L:
                break


def arrow_head(tip, ang_deg, size=10, color=INK):
    a = math.radians(ang_deg)
    p1 = (tip[0] - size * math.cos(a - 0.40), tip[1] - size * math.sin(a - 0.40))
    p2 = (tip[0] - size * math.cos(a + 0.40), tip[1] - size * math.sin(a + 0.40))
    d.polygon([(tip[0] * S, tip[1] * S), (p1[0] * S, p1[1] * S), (p2[0] * S, p2[1] * S)], fill=color)


def chip(center, label, color=INK, font_size=15):
    cx, cy = center
    f = F(font_size, bold=True)
    tw = f.getbbox(label)[2] / S
    th = f.getbbox(label)[3] / S
    w = tw + 30
    h = th + 18
    rrect((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), 10, outline=color, width=2.2, fill=WHITE)
    text((cx - tw / 2, cy - th / 2 - 2), label, f, color)


def panel_header(x0, x1, y, num, title):
    rect((x0, y, x1, y + 62), outline=None, width=1, fill=NAVY)
    rect((x0, y, x0 + 62, y + 62), outline=None, width=1, fill=ORANGE)
    text((x0 + 31, y + 16), num, F(26, bold=True), WHITE, anchor="ma")
    text((x0 + 88, y + 16), title, F(25, bold=True), WHITE)


# ================================ HEADER ================================
text((60, 36), "AXUMATIC", F(46, bold=True), NAVY)
line((392, 40), (392, 100), NAVY, 3)
text((420, 36), "2D STRUCTURAL GRAPHIC LANGUAGE", F(46, bold=True), NAVY)
text((60, 104), "STUDY 01 — MATERIALS, REINFORCEMENT & PLAN CLARITY", F(22, bold=True), GREY_TXT)
# review ribbon (skewed tag)
d.polygon([(2010 * S, 40 * S), (2360 * S, 40 * S), (2336 * S, 100 * S), (1986 * S, 100 * S)], fill=ORANGE)
text((2172, 56), "CONCEPT FOR REVIEW", F(21, bold=True), WHITE, anchor="ma")
line((60, 148), (2360, 148), NAVY, 3)

# ================================ PANEL 01 ================================
panel_header(40, 1180, 180, "01", "FOOTING PLAN — CLEAN PLAN VIEW")
rect((40, 242, 1180, 1330), CARD_BD, 1.5, CARD_BG)

# footing geometry
fx1, fy1, fx2, fy2 = 252, 572, 708, 1028
rect((fx1, fy1, fx2, fy2), NAVY, 3.2, CONC)
# rebar — continuous lines (family colour): B1-X orange horizontal, B1-Y blue vertical
orange_ys = [615, 705, 785, 870, 955]
blue_xs = [295, 385, 475, 565, 655]
for yy in orange_ys:
    line((fx1 + 2, yy), (fx2 - 2, yy), ORANGE, 3.4)
for xx in blue_xs:
    line((xx, fy1 + 2), (xx, fy2 - 2), BLUE, 3.4)
# column / pedestal — opaque, drawn over the bars
rect((404, 724, 556, 876), NAVY, 2.8, CONC)
circle((480, 800), 6, NAVY, 1.5, NAVY)

# section cut A—A
chain((200, 800), (760, 800), NAVY, 2.4)
for tx in (252, 708):
    d.polygon([((tx - 9) * S, 800 * S), ((tx + 9) * S, 800 * S), (tx * S, 778 * S)], fill=NAVY)
text((196, 742), "A", F(26, bold=True), NAVY)
text((726, 742), "A", F(26, bold=True), NAVY)

# dimensions
line((fx1, 552), (fx1, 522), GREY_TXT, 1.4)
line((fx2, 552), (fx2, 522), GREY_TXT, 1.4)
line((fx1, 532), (fx2, 532), GREY_TXT, 1.8)
arrow_head((fx1, 532), 180, 11, GREY_TXT)
arrow_head((fx2, 532), 0, 11, GREY_TXT)
text((480, 496), "2400", F(30, bold=True), NAVY, anchor="ma")
line((232, fy1), (202, fy1), GREY_TXT, 1.4)
line((232, fy2), (202, fy2), GREY_TXT, 1.4)
line((222, fy1), (222, fy2), GREY_TXT, 1.8)
arrow_head((222, fy1), 270, 11, GREY_TXT)
arrow_head((222, fy2), 90, 11, GREY_TXT)
rot_text((172, 800), "2400", F(30, bold=True), NAVY, 90)

# leader chips + junction dots
def leader(points, dot_at, color=INK):
    for i in range(len(points) - 1):
        line(points[i], points[i + 1], color, 1.6)
    circle(dot_at, 5, color, 1.2, color)

chip((880, 566), "RC FOOTING F1", INK)
leader([(812, 588), (660, 620)], (660, 620))
chip((830, 686), "B1-Y", BLUE)
leader([(782, 686), (655, 686)], (655, 686))
chip((860, 892), "B1-X", ORANGE)
leader([(806, 892), (700, 870)], (700, 870))
chip((920, 1040), "COLUMN / PEDESTAL", INK)
leader([(886, 1012), (486, 806)], (486, 806))
chip((430, 1148), "B1-X / B1-Y REINFORCEMENT", INK)
leader([(430, 1122), (400, 970), (385, 872)], (385, 870))

# ================================ PANEL 02 ================================
panel_header(1220, 2360, 180, "02", "WHAT EACH 2D GRAPHIC MEANS")
rect((1220, 242, 2360, 1330), CARD_BD, 1.5, CARD_BG)

cards = [
    ("CONCRETE — PLAN", "Solid fill, no hatch", None),
    ("CONCRETE — CUT SECTION", "Sparse aggregate marks", "SECTION ONLY"),
    ("REINFORCEMENT — PLAN", "Steel bars (continuous lines)", None),
    ("REINFORCEMENT — CUT", "Bar cross-sections — colour matches plan", None),
    ("STRUCTURAL STEEL — CUT", "Steel section (hatch)", None),
    ("SOIL — CUT", "Soil (light hatch)", None),
]
col_x = [1250, 1820]
row_y = [268, 622, 976]
CW, CH = 520, 330

for idx, (title_s, caption, italic) in enumerate(cards):
    cx0 = col_x[idx % 2]
    cy0 = row_y[idx // 2]
    rrect((cx0, cy0, cx0 + CW, cy0 + CH), 14, CARD_BD, 1.5, CARD_BG)
    rrect((cx0, cy0, cx0 + CW, cy0 + 48), 14, CARD_HDR, 1.2, CARD_HDR)
    rect((cx0, cy0 + 34, cx0 + CW, cy0 + 48), outline=CARD_HDR, width=1, fill=CARD_HDR)
    text((cx0 + CW / 2, cy0 + 12), title_s, F(19, bold=True), NAVY, anchor="ma")
    gx0, gy0, gx1, gy1 = cx0 + 70, cy0 + 76, cx0 + CW - 70, cy0 + 250
    if idx == 0:
        rect((gx0, gy0, gx1, gy1), NAVY, 2.4, CONC)
    elif idx == 1:
        rect((gx0, gy0, gx1, gy1), NAVY, 2.4, CONC2)
        rnd = random.Random(5)
        for _ in range(16):
            px, py = rnd.uniform(gx0 + 12, gx1 - 12), rnd.uniform(gy0 + 12, gy1 - 12)
            r = rnd.uniform(1.2, 2.0)
            d.ellipse([(px - r) * S, (py - r) * S, (px + r) * S, (py + r) * S], fill=(90, 100, 112))
        for _ in range(9):
            px, py = rnd.uniform(gx0 + 18, gx1 - 18), rnd.uniform(gy0 + 18, gy1 - 18)
            s = rnd.uniform(7, 11)
            rot = rnd.uniform(0, math.pi)
            pts = []
            for k in range(5):
                a = rot + k * 2 * math.pi / 5
                rr = s * (1.0 if k % 2 == 0 else 0.72)
                pts.append(((px + rr * math.cos(a)) * S, (py + rr * math.sin(a)) * S))
            d.polygon(pts, outline=(90, 100, 112))
    elif idx == 2:
        rect((gx0, gy0, gx1, gy1), CARD_BD, 1.6, WHITE)
        for k in range(3):
            yy = gy0 + 48 + k * 42
            line((gx0 + 14, yy), (gx1 - 14, yy), ORANGE, 3.2)
        for k in range(3):
            xx = gx0 + 80 + k * 110
            line((xx, gy0 + 14), (xx, gy1 - 14), BLUE, 3.2)
    elif idx == 3:
        rect((gx0, gy0, gx1, gy1), NAVY, 2.4, CONC2)
        # family-coloured cut dots: X bars orange, Y bars blue — SAME colours as plan
        for k, (dx, colr) in enumerate(((-130, ORANGE), (0, BLUE), (130, ORANGE))):
            circle((gx0 + (gx1 - gx0) / 2 + dx, gy0 + (gy1 - gy0) / 2), 13, colr, 1.4, colr)
    elif idx == 4:
        rect((gx0, gy0, gx1, gy1), CARD_BD, 1.6, WHITE)
        cxm = (gx0 + gx1) / 2
        # I-profile: top flange, web, bottom flange — hatch 45° inside the steel
        top = (cxm - 120, gy0 + 34, cxm + 120, gy0 + 58)
        web = (cxm - 16, gy0 + 58, cxm + 16, gy1 - 58)
        bot = (cxm - 120, gy1 - 58, cxm + 120, gy1 - 34)
        for b in (top, web, bot):
            x1, y1, x2, y2 = b
            step = 13
            t = -(y2 - y1)
            while t < (x2 - x1):
                p1 = (x1 + max(t, 0), y1 + max(-t, 0))
                p2 = (x1 + min(t + (y2 - y1), x2 - x1), y1 + min((y2 - y1) - max(t, 0) + t - t, y2 - y1))
                # simple diagonal segment within box
                sx1 = x1 + max(t, 0)
                sy1 = y1 + max(-t, 0)
                sx2 = x1 + (y2 - y1) + t
                sy2 = y2
                if sx2 > x2:
                    over = sx2 - x2
                    sx2, sy2 = x2, y2 - over
                if sx1 >= x1 and sy1 >= y1 and sx2 <= x2 and sy2 <= y2 and sx2 > sx1:
                    line((sx1, sy1), (sx2, sy2), (90, 100, 112), 1.1)
                t += step
        for b in (top, web, bot):
            rect(b, NAVY, 2.2, None)
    else:
        rect((gx0, gy0, gx1, gy1), NAVY, 2.4, SOIL)
        yy = gy0 + 12
        row = 0
        while yy < gy1 - 6:
            xx = gx0 + 12 + (16 if row % 2 else 0)
            while xx < gx1 - 14:
                line((xx, yy), (xx + 11, yy + 11), SOIL_LINE, 1.4)
                xx += 34
            yy += 17
            row += 1
    text((cx0 + CW / 2, cy0 + 268), caption, F(16, bold=True), INK, anchor="ma")
    if italic:
        text((cx0 + CW / 2, cy0 + 296), italic, F(13.5, italic=True), GREY_TXT, anchor="ma")

# ================================ FOOTER ================================
rrect((40, 1372, 2360, 1482), 16, NAVY, 1.5, NAVY)
circle((100, 1427), 22, ORANGE, 1.5, ORANGE)
text((100, 1412), "!", F(28, bold=True), WHITE, anchor="ma")
text((150, 1408), "PLAN", F(26, bold=True), ORANGE)
text((240, 1408), "= OUTLINES + OBJECT GEOMETRY + REBAR LINES", F(26, bold=True), WHITE)
line((1005, 1398), (1005, 1458), (120, 132, 146), 2)
text((1040, 1408), "HATCH", F(26, bold=True), ORANGE)
text((1160, 1408), "= CUT MATERIALS ONLY", F(26, bold=True), WHITE)
text((1720, 1392), "Colour supports identification;", F(15, italic=True), (176, 186, 198))
text((1720, 1416), "linework and symbols must remain readable in monochrome.", F(15, italic=True), (176, 186, 198))
text((1720, 1444), "Bar colours are identical in every view — cut dots included.", F(15, bold=True, italic=True), (255, 168, 108))

img = img.resize((W, H), Image.LANCZOS)
img.save("/home/user/axumatic/design-reviews/axumatic-2d-graphic-language-study-01.png")
print("saved", img.size)
