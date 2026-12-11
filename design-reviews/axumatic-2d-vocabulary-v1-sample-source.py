#!/usr/bin/env python3
"""AXUMATIC 2D drawing vocabulary — sample sheet (review mockup, no app code)."""
import math
import random
from PIL import Image, ImageDraw, ImageFont

S = 2  # supersample factor
W, H = 2200, 1500
FONT_DIR = "/usr/share/fonts/truetype/dejavu"

PAPER = (245, 240, 234)
PANEL = (250, 246, 241)
BORDER = (216, 206, 194)
INK = (43, 37, 33)
MUTED = (138, 127, 115)
GRAPHITE = (58, 50, 44)
CLAY = (194, 80, 42)
BLUE = (46, 111, 167)
AMBER = (185, 132, 21)
GREY = (154, 143, 132)
SLATE = (110, 127, 142)
EARTH = (143, 136, 100)
HATCHC = (168, 154, 138)

img = Image.new("RGB", (W * S, H * S), PAPER)
d = ImageDraw.Draw(img)


def F(size, bold=False, mono=False):
    name = "DejaVuSansMono" if mono else "DejaVuSans"
    if bold:
        name += "-Bold"
    return ImageFont.truetype(f"{FONT_DIR}/{name}.ttf", int(size * S))


def line(p1, p2, fill=INK, width=1.0):
    d.line([(p1[0] * S, p1[1] * S), (p2[0] * S, p2[1] * S)], fill=fill, width=max(1, int(width * S)))


def rect(box, outline=INK, width=1.0, fill=None):
    d.rectangle([box[0] * S, box[1] * S, box[2] * S, box[3] * S], outline=outline,
                width=max(1, int(width * S)), fill=fill)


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
    """dash-dot (section cut) line"""
    x1, y1 = p1
    x2, y2 = p2
    L = math.hypot(x2 - x1, y2 - y1)
    if L == 0:
        return
    ux, uy = (x2 - x1) / L, (y2 - y1) / L
    t = 0.0
    while t < L:
        for seg, gapv in ((22, 6), (2, 6)):
            t2 = min(t + seg, L)
            if t2 > t:
                line((x1 + ux * t, y1 + uy * t), (x1 + ux * t2, y1 + uy * t2), fill, width)
            t = t2 + gapv
            if t >= L:
                break


def text(pos, s, font, fill=INK, anchor="la"):
    d.text((pos[0] * S, pos[1] * S), s, font=font, fill=fill, anchor=anchor)


def rot_text(pos, s, font, fill=INK, angle=90):
    bbox = font.getbbox(s)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    layer = Image.new("RGBA", (w + 12 * S, h + 12 * S), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((6 * S, 6 * S), s, font=font, fill=fill)
    layer = layer.rotate(-angle, expand=True, resample=Image.BICUBIC)
    img.paste(layer, (int(pos[0] * S - layer.size[0] / 2), int(pos[1] * S - layer.size[1] / 2)), layer)


def circle(center, r, outline=INK, width=1.0, fill=None):
    cx, cy = center
    d.ellipse([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S],
              outline=outline, width=max(1, int(width * S)), fill=fill)


def oval_tag(center, label, outline=CLAY, ink=INK, rw=None):
    cx, cy = center
    f = F(13, bold=True)
    tw = f.getbbox(label)[2]
    rw = rw or (tw / S + 16)
    rh = 15
    d.ellipse([(cx - rw) * S, (cy - rh) * S, (cx + rw) * S, (cy + rh) * S],
              outline=outline, width=int(1.6 * S), fill=(255, 252, 248))
    text((cx - tw / S / 2, cy - 6), label, f, ink)


def junction_dot(center, color=CLAY):
    circle(center, 3.2, outline=color, fill=color)


def dim_tick(p, ang=45, ln=7, color=SLATE, width=1.0):
    a = math.radians(ang)
    dx, dy = math.cos(a) * ln, math.sin(a) * ln
    line((p[0] - dx, p[1] - dy), (p[0] + dx, p[1] + dy), color, width)


def dim_h(x1, x2, y, label, witness=(), color=SLATE):
    line((x1, y), (x2, y), color, 1.0)
    dim_tick((x1, y), 45, 7, color)
    dim_tick((x2, y), 45, 7, color)
    for wx, wy in witness:
        line((wx, wy), (wx, y + (8 if wy < y else -8)), color, 0.8)
    text(((x1 + x2) / 2, y - 4), label, F(12), color, anchor="md")


def dim_v(y1, y2, x, label, witness=(), color=SLATE):
    line((x, y1), (x, y2), color, 1.0)
    dim_tick((x, y1), 45, 7, color)
    dim_tick((x, y2), 45, 7, color)
    for wx, wy in witness:
        line((wx, wy), (x + (8 if wx < x else -8), wy), color, 0.8)
    rot_text((x - 12, (y1 + y2) / 2), label, F(12), color, 90)


def level_tag(anchor, value, note, right=True, color=GRAPHITE):
    """horizontal leader line + downward triangle + value"""
    x, y = anchor
    sgn = 1 if right else -1
    line((x, y), (x + sgn * 26, y), color, 1.0)
    pts = [(x + sgn * 26, y), (x + sgn * 20, y - 5), (x + sgn * 32, y - 5)]
    d.polygon([(px * S, py * S) for px, py in pts], fill=color)
    text((x + sgn * 38, y - 7), f"{value}", F(11, bold=True), color)
    text((x + sgn * 38, y + 5), f"{note}", F(9.5), MUTED)


def rc_hatch(box, density=1.0, seed=7):
    """dots + small triangles = cast-in-place concrete (ISO 128-50 / AR-CONC)"""
    rnd = random.Random(seed)
    x1, y1, x2, y2 = box
    step = 9.0 / density
    yy = y1 + 3
    row = 0
    while yy < y2 - 2:
        xx = x1 + 3 + (step / 2 if row % 2 else 0)
        while xx < x2 - 2:
            jx = xx + rnd.uniform(-2.2, 2.2)
            jy = yy + rnd.uniform(-2.2, 2.2)
            if x1 + 1.5 < jx < x2 - 1.5 and y1 + 1.5 < jy < y2 - 1.5:
                r = rnd.uniform(0.8, 1.3)
                d.ellipse([(jx - r) * S, (jy - r) * S, (jx + r) * S, (jy + r) * S], fill=HATCHC)
            xx += step
        yy += step
        row += 1
    # scattered small triangles (coarse aggregate)
    n = max(3, int((x2 - x1) * (y2 - y1) / 2600))
    for _ in range(n):
        tx = rnd.uniform(x1 + 6, x2 - 6)
        ty = rnd.uniform(y1 + 6, y2 - 6)
        s = rnd.uniform(3.2, 5.2)
        rot = rnd.uniform(0, math.pi)
        pts = []
        for k in range(3):
            a = rot + k * 2 * math.pi / 3
            pts.append(((tx + s * math.cos(a)) * S, (ty + s * math.sin(a)) * S))
        d.polygon(pts, outline=HATCHC)


def dot_hatch(box, seed=11):
    rnd = random.Random(seed)
    x1, y1, x2, y2 = box
    yy = y1 + 2.5
    row = 0
    while yy < y2 - 1.5:
        xx = x1 + 2.5 + (4 if row % 2 else 0)
        while xx < x2 - 1.5:
            jx = xx + rnd.uniform(-1.5, 1.5)
            jy = yy + rnd.uniform(-1.5, 1.5)
            d.ellipse([(jx - 0.9) * S, (jy - 0.9) * S, (jx + 0.9) * S, (jy + 0.9) * S], fill=GREY)
            xx += 8
        yy += 8
        row += 1


def earth_hatch(box, seed=13):
    """staggered short 45° dashes = soil"""
    rnd = random.Random(seed)
    x1, y1, x2, y2 = box
    yy = y1 + 6
    row = 0
    while yy < y2 - 2:
        xx = x1 + 4 + (11 if row % 2 else 0)
        while xx < x2 - 6:
            jx = xx + rnd.uniform(-1, 1)
            jy = yy + rnd.uniform(-1, 1)
            line((jx, jy), (jx + 8, jy + 8), EARTH, 0.9)
            xx += 22
        yy += 11
        row += 1


def arrow_head(tip, ang_deg, size=6, color=INK):
    a = math.radians(ang_deg)
    p1 = (tip[0] - size * math.cos(a - 0.42), tip[1] - size * math.sin(a - 0.42))
    p2 = (tip[0] - size * math.cos(a + 0.42), tip[1] - size * math.sin(a + 0.42))
    d.polygon([(tip[0] * S, tip[1] * S), (p1[0] * S, p1[1] * S), (p2[0] * S, p2[1] * S)], fill=color)


# ============================== HEADER ==============================
text((40, 26), "AXUMATIC · STRUCTURAL DRAWING VOCABULARY — PROPOSAL v1", F(26, bold=True), INK)
text((40, 62), "Reusable 2D representation system for concrete, reinforcement and ground — reviewed by eye, read like a professional CAD sheet", F(13), MUTED)
text((2160, 30), "SAMPLE FOR REVIEW", F(15, bold=True), CLAY, anchor="ra")
text((2160, 54), "Conventions per ISO 3766:2003 · ISO 128-20 · ISO 128-50", F(11), MUTED, anchor="ra")
text((2160, 72), "Legend governs every sheet — not for construction", F(11), MUTED, anchor="ra")
line((40, 92), (2160, 92), BORDER, 1.2)

# ============================== PLAN PANEL ==============================
rect((30, 104, 1120, 820), BORDER, 1.2, PANEL)
text((50, 116), "PLAN ON TOP OF FOOTING F1", F(17, bold=True), INK)
text((50, 140), "SCALE 1:25 · dimensions mm · combined reinforcement layers (ISO 3766 Table 1 No.16 b)", F(10.5), MUTED)

# geometry
s = 0.22
cx, cy = 562, 480
halfL, halfW = 1200 * s, 900 * s  # 264, 198
PL = (cx - halfL, cy - halfW, cx + halfL, cy + halfW)  # footing 298..826 x 282..678
bl = 100 * s
dashed((PL[0] - bl, PL[1] - bl), (PL[2] + bl, PL[1] - bl), GREY, 1.0, 9, 6)
dashed((PL[2] + bl, PL[1] - bl), (PL[2] + bl, PL[3] + bl), GREY, 1.0, 9, 6)
dashed((PL[2] + bl, PL[3] + bl), (PL[0] - bl, PL[3] + bl), GREY, 1.0, 9, 6)
dashed((PL[0] - bl, PL[3] + bl), (PL[0] - bl, PL[1] - bl), GREY, 1.0, 9, 6)
# footing outline (thick graphite)
rect(PL, GRAPHITE, 2.2)
# pedestal (hidden below = dashed thin graphite)
ped = 900 * s / 2  # 99
dashed((cx - ped, cy - ped), (cx + ped, cy - ped), GREY, 1.1, 8, 5)
dashed((cx + ped, cy - ped), (cx + ped, cy + ped), GREY, 1.1, 8, 5)
dashed((cx + ped, cy + ped), (cx - ped, cy + ped), GREY, 1.1, 8, 5)
dashed((cx - ped, cy + ped), (cx - ped, cy - ped), GREY, 1.1, 8, 5)
# column (double line, solid)
col = 400 * s / 2  # 44
rect((cx - col, cy - col, cx + col, cy + col), GRAPHITE, 1.6)
rect((cx - col + 3, cy - col + 3, cx + col - 3, cy + col - 3), GRAPHITE, 1.0)

# bottom mat X bars (12, DASHED clay) — runs along X, distributed across Y
bar_x1 = PL[0] + 50 * s
bar_x2 = PL[2] - 50 * s
n_x = 12
for i in range(n_x):
    yy = PL[1] + 50 * s + i * (1700 * s) / (n_x - 1)
    dashed((bar_x1, yy), (bar_x2, yy), CLAY, 1.7, 13, 7)
# bottom mat Y bars (16, DASHED blue)
n_y = 16
for i in range(n_y):
    xx = PL[0] + 50 * s + i * (2300 * s) / (n_y - 1)
    dashed((xx, PL[1] + 50 * s), (xx, PL[3] - 50 * s), BLUE, 1.7, 13, 7)
# top mat X bars (4, SOLID clay) — TOP layer = solid per ISO 3766 No.16 b
n_t = 4
for i in range(n_t):
    yy = 400 + i * 70
    line((bar_x1, yy), (bar_x2, yy), CLAY, 2.1)

# starter dowels: ring of 8 amber dots around column face + offset
ring_h = col - 40 * s  # offset inward from the column faces (module convention)
side = 2 * ring_h
perim = 4 * side
pts8 = []
for k in range(8):
    t = (k + 0.5) * perim / 8
    if t < side:
        px, py = cx - ring_h + t, cy - ring_h
    elif t < 2 * side:
        px, py = cx + ring_h, cy - ring_h + (t - side)
    elif t < 3 * side:
        px, py = cx + ring_h - (t - 2 * side), cy + ring_h
    else:
        px, py = cx - ring_h, cy + ring_h - (t - 3 * side)
    pts8.append((px, py))
    circle((px, py), 3.6, AMBER, 1.2, AMBER)
    line((px - 5.5, py), (px + 5.5, py), AMBER, 0.7)
    line((px, py - 5.5), (px, py + 5.5), AMBER, 0.7)

# section cut A—A (chain line through centre)
chain((250, cy), (890, cy), GRAPHITE, 1.4)
arrow_head((250, cy - 2), -90, 7, GRAPHITE)
arrow_head((890, cy - 2), -90, 7, GRAPHITE)
text((262, cy - 24), "A", F(15, bold=True), GRAPHITE)
text((878, cy - 24), "A", F(15, bold=True), GRAPHITE)

# GRID bubble (top-left) with leader to corner
gb = (120, 216)
circle(gb, 15, GRAPHITE, 1.4, (255, 252, 248))
line((gb[0] - 15, gb[1]), (gb[0] + 15, gb[1]), GRAPHITE, 1.0)
line((gb[0], gb[1] - 15), (gb[0], gb[1] + 15), GRAPHITE, 1.0)
text((gb[0], gb[1] - 12), "A", F(10, bold=True), INK, anchor="ma")
text((gb[0], gb[1] + 2), "1", F(10, bold=True), INK, anchor="ma")
line((gb[0] + 15, gb[1]), (276, 258), GREY, 1.0)
junction_dot((276, 258), GREY)

# dims
dim_h(PL[0], PL[2], 738, "2400", witness=[(PL[0], PL[3]), (PL[2], PL[3])])
dim_v(PL[1], PL[3], 252, "1800", witness=[(PL[0], PL[1]), (PL[0], PL[3])])
dim_h(cx - col, cx + col, 356, "400", witness=[(cx - col, cy - col), (cx + col, cy - col)])
line((624, cy - col), (624, cy + col), SLATE, 1.0)
dim_tick((624, cy - col), 45, 7, SLATE)
dim_tick((624, cy + col), 45, 7, SLATE)
line((cx + col, cy - col), (632, cy - col), SLATE, 0.8)
line((cx + col, cy + col), (632, cy + col), SLATE, 0.8)
rot_text((612, 512), "400", F(12), SLATE, 90)

# level tag on plan
level_tag((902, 282), "−150", "TOP OF FOOTING", right=True)

# bar mark tags + indicator lines with junction dots (ISO 3766 + IStructE)
# 01 — bottom X bars
oval_tag((420, 232), "01")
text((446, 218), "12 Ø16 @ 150 c/c — B1", F(12.5, bold=True), CLAY)
text((446, 236), "BOTTOM LAYER · DASHED", F(9.5), MUTED)
junction_dot((420, 282))
line((420, 247), (420, 279), CLAY, 1.0)
# 02 — bottom Y bars
oval_tag((932, 372), "02", outline=BLUE)
text((932, 392), "16 Ø12 @ 150 c/c", F(12.5, bold=True), BLUE, anchor="ma")
text((932, 408), "— B1 · DASHED", F(9.5), MUTED, anchor="ma")
junction_dot((815, 372))
line((868, 372), (820, 372), BLUE, 1.0)
# T1 — top mat
oval_tag((660, 772), "T1", outline=CLAY)
text((686, 758), "4 Ø16 @ 300 c/c — T1", F(12.5, bold=True), CLAY)
text((686, 776), "TOP LAYER · SOLID", F(9.5), MUTED)
junction_dot((660, 668))
line((660, 757), (660, 672), CLAY, 1.0)
# S1 — starter dowels
oval_tag((300, 772), "S1", outline=AMBER)
text((326, 758), "8 Ø16 STARTER DOWELS", F(12.5, bold=True), AMBER)
text((326, 776), "RING @ 40 FROM FACE · HOOKED", F(9.5), MUTED)
junction_dot(pts8[3])
line((300, 757), (300, 640), AMBER, 1.0)
line((300, 640), (pts8[3][0] - 4, pts8[3][1] + 4), AMBER, 1.0)

# ============================== SECTION PANEL ==============================
rect((1150, 104, 2170, 820), BORDER, 1.2, PANEL)
text((1170, 116), "SECTION A–A", F(17, bold=True), INK)
text((1170, 140), "SCALE 1:25 · cut through column · materials by hatch, steel by shape", F(10.5), MUTED)

sx = 1660
baseY = 690          # BOF
topY = baseY - 112   # TOF (400 thick)
pedTop = topY - 84   # pedestal top (300)
colTop = pedTop - 84 # column stub top (300)
exL, exR = sx - 336, sx + 336   # footing extent (2400)
bxL, bxR = sx - 364, sx + 364   # blinding extent
pedL, pedR = sx - 126, sx + 126
colL, colR = sx - 56, sx + 56
glY = topY + 42      # ground level −300

# earth zones
earth_hatch((1190, glY, bxL - 2, 795))
earth_hatch((bxR + 2, glY, 2130, 795))
earth_hatch((bxL, 706, bxR, 795))
line((1180, glY), (2140, glY), EARTH, 1.6)
dashed((1180, glY + 6), (2140, glY + 6), EARTH, 0.8, 6, 6)

# blinding (dot hatch + dashed outline)
dot_hatch((bxL, 690, bxR, 704))
dashed((bxL, 690), (bxR, 690), GREY, 1.1, 8, 5)
dashed((bxR, 690), (bxR, 704), GREY, 1.1, 8, 5)
dashed((bxR, 704), (bxL, 704), GREY, 1.1, 8, 5)
dashed((bxL, 704), (bxL, 690), GREY, 1.1, 8, 5)

# concrete prism + pedestal + column (RC hatch)
rc_hatch((exL, topY, exR, baseY), 1.0, seed=21)
rc_hatch((pedL, pedTop, pedR, topY), 0.9, seed=22)
rc_hatch((colL, colTop, colR, pedTop), 0.9, seed=23)
rect((exL, topY, exR, baseY), GRAPHITE, 2.2)
rect((pedL, pedTop, pedR, topY), GRAPHITE, 1.6)
rect((colL, colTop, colR, pedTop), GRAPHITE, 1.6)

# bars — bottom mat in-plane with upturned hooks (solid in section)
by = baseY - 16
line((exL + 14, by), (exR - 14, by), CLAY, 2.2)
line((exL + 14, by), (exL + 14, by - 42), CLAY, 2.2)
line((exR - 14, by), (exR - 14, by - 42), CLAY, 2.2)
# bottom perpendicular bars (cut = filled dots, blue)
for dx in (-180, -60, 60, 180):
    circle((sx + dx, by - 9), 3.2, BLUE, 1.0, BLUE)
# top mat (dashed, downturned hooks)
ty = topY + 16
dashed((exL + 14, ty), (exR - 14, ty), CLAY, 2.0, 12, 6)
line((exL + 14, ty), (exL + 14, ty + 34), CLAY, 2.0)
line((exR - 14, ty), (exR - 14, ty + 34), CLAY, 2.0)
# starter dowels (L-bars, hooked at bottom toward centre)
for dx, sgn in ((-35, 1), (35, -1)):
    x0 = sx + dx
    line((x0, baseY - 24), (x0, colTop + 26), AMBER, 2.2)
    line((x0, baseY - 24), (x0 + sgn * 52, baseY - 24), AMBER, 2.2)

# cover dimension
dim_h(exL, exL + 14, 640, "50", color=SLATE)

# level tags
level_tag((1195, topY), "−150", "TOF", right=True)
level_tag((1195, baseY), "−550", "BOF", right=True)
level_tag((2090, glY), "−300", "GL", right=False)

# section bar tags — clear band above the member, vertical indicator lines
oval_tag((1330, 232), "S1", outline=AMBER)
text((1356, 218), "S1 DOWEL · L-SHAPE", F(11, bold=True), AMBER)
text((1356, 234), "HOOK TOWARD CENTRE", F(9), MUTED)
junction_dot((sx - 35, 520))
line((1330, 247), (1330, 430), AMBER, 1.0)
line((1330, 430), (sx - 39, 516), AMBER, 1.0)
oval_tag((1550, 232), "T1", outline=CLAY)
text((1576, 218), "T1 DASHED IN SECTION", F(11, bold=True), CLAY)
text((1576, 234), "DOWNTURNED HOOKS", F(9), MUTED)
junction_dot((1550, ty))
line((1550, 247), (1550, ty - 4), CLAY, 1.0)
oval_tag((1880, 232), "01", outline=CLAY)
text((1906, 218), "01 B1 IN-PLANE", F(11, bold=True), CLAY)
text((1906, 234), "U-HOOKED ENDS", F(9), MUTED)
junction_dot((1880, by))
line((1880, 247), (1880, by - 4), CLAY, 1.0)

# ============================== LEGEND ==============================
rect((30, 850, 2170, 1400), BORDER, 1.2, PANEL)
text((50, 864), "LEGEND — MATERIAL & NOTATION KEY", F(17, bold=True), INK)
text((50, 888), "The legend is part of the drawing (ISO 128-50 Cl.10): the same vocabulary applies to every AXUMATIC sheet — footings today, columns, beams, slabs and walls next.", F(10.5), MUTED)

cards = [
    # (x, y, kind, title, desc)
    (60, 920, "rc", "REINFORCED CONCRETE — IN SECTION", "dots + aggregate triangles (ISO 128-50 hatch)"),
    (60, 1035, "blinding", "PLAIN CONCRETE — BLINDING", "fine stipple + dashed outline · never reinforced"),
    (60, 1150, "earth", "GROUND / SOIL", "staggered 45° dashes below ground line"),
    (60, 1265, "outline", "CAST ELEMENT OUTLINE", "thick continuous graphite edge (visible face)"),
    (770, 920, "barx", "REINFORCEMENT · X-DIRECTION", "extra-wide clay line · runs parallel to X"),
    (770, 1035, "bary", "REINFORCEMENT · Y-DIRECTION", "extra-wide steel-blue line · runs parallel to Y"),
    (770, 1150, "layers", "LAYER CODE (ISO 3766 No.16 b)", "T1 top = SOLID · B1 bottom = DASHED when combined"),
    (770, 1265, "dowel", "STARTER BARS / DOWELS", "amber · dot+cross in plan · L-shape with hook in section"),
    (1480, 920, "tag", "BAR MARK TAG", "mark in oval + indicator line with junction dot (IStructE)"),
    (1480, 1035, "dim", "DIMENSION", "thin line, 45° ticks, value centred above"),
    (1480, 1150, "sect", "SECTION CUT A—A", "chain (dash-dot) line + view arrows"),
    (1480, 1265, "level", "LEVEL & GRID TAGS", "triangle = elevation · bubble = grid reference"),
]

for cx0, cy0, kind, title_s, desc in cards:
    bx1, by1, bx2, by2 = cx0, cy0, cx0 + 200, cy0 + 92
    rect((bx1, by1, bx2, by2), BORDER, 1.0, (255, 252, 248))
    if kind == "rc":
        rc_hatch((bx1 + 8, by1 + 8, bx2 - 8, by2 - 8), 1.4, seed=31)
    elif kind == "blinding":
        dot_hatch((bx1 + 8, by1 + 28, bx2 - 8, by2 - 12))
        dashed((bx1 + 8, by1 + 28), (bx2 - 8, by1 + 28), GREY, 1.1, 8, 5)
    elif kind == "earth":
        earth_hatch((bx1 + 8, by1 + 8, bx2 - 8, by2 - 8), seed=32)
    elif kind == "outline":
        line((bx1 + 12, by1 + 46), (bx2 - 12, by1 + 46), GRAPHITE, 2.4)
    elif kind == "barx":
        dashed((bx1 + 12, by1 + 30), (bx2 - 12, by1 + 30), CLAY, 2.0, 13, 7)
        line((bx1 + 12, by1 + 60), (bx2 - 12, by1 + 60), CLAY, 2.4)
    elif kind == "bary":
        dashed((bx1 + 12, by1 + 30), (bx2 - 12, by1 + 30), BLUE, 2.0, 13, 7)
        line((bx1 + 12, by1 + 60), (bx2 - 12, by1 + 60), BLUE, 2.4)
    elif kind == "layers":
        line((bx1 + 12, by1 + 28), (bx2 - 12, by1 + 28), CLAY, 2.4)
        text((bx1 + 14, by1 + 8), "T1 SOLID", F(9, bold=True), MUTED)
        dashed((bx1 + 12, by1 + 62), (bx2 - 12, by1 + 62), CLAY, 2.0, 13, 7)
        text((bx1 + 14, by1 + 68), "B1 DASHED", F(9, bold=True), MUTED)
    elif kind == "dowel":
        circle((bx1 + 46, by1 + 34), 4.2, AMBER, 1.2, AMBER)
        line((bx1 + 38, by1 + 34), (bx1 + 54, by1 + 34), AMBER, 0.8)
        line((bx1 + 46, by1 + 26), (bx1 + 46, by1 + 42), AMBER, 0.8)
        line((bx1 + 120, by1 + 18), (bx1 + 120, by1 + 62), AMBER, 2.2)
        line((bx1 + 120, by1 + 62), (bx1 + 156, by1 + 62), AMBER, 2.2)
    elif kind == "tag":
        oval_tag((bx1 + 56, by1 + 40), "01")
        line((bx1 + 92, by1 + 40), (bx1 + 160, by1 + 40), CLAY, 1.0)
        junction_dot((bx1 + 160, by1 + 40))
    elif kind == "dim":
        dim_h(bx1 + 16, bx2 - 16, by1 + 52, "2400")
    elif kind == "sect":
        chain((bx1 + 12, by1 + 46), (bx2 - 12, by1 + 46), GRAPHITE, 1.5)
        arrow_head((bx1 + 34, by1 + 44), -90, 6, GRAPHITE)
        arrow_head((bx2 - 34, by1 + 44), -90, 6, GRAPHITE)
    elif kind == "level":
        level_tag((bx1 + 16, by1 + 34), "−150", "TOF", right=True)
        circle((bx1 + 150, by1 + 40), 13, GRAPHITE, 1.3, (255, 252, 248))
        line((bx1 + 137, by1 + 40), (bx1 + 163, by1 + 40), GRAPHITE, 0.9)
        line((bx1 + 150, by1 + 27), (bx1 + 150, by1 + 53), GRAPHITE, 0.9)
    text((bx2 + 14, by1 + 12), title_s, F(12.5, bold=True), INK)
    text((bx2 + 14, by1 + 36), desc, F(10.5), MUTED)

# ============================== FOOTER ==============================
line((40, 1428), (2160, 1428), BORDER, 1.2)
text((40, 1444), "AXUMATIC vocabulary v1 (proposal) · line weights per ISO 128-20 · reinforcement representation per ISO 3766:2003 · hatching per ISO 128-50", F(11), MUTED)
text((2160, 1444), "DRAWN FOR REVIEW — NOT FOR CONSTRUCTION", F(11, bold=True), CLAY, anchor="ra")

img = img.resize((W, H), Image.LANCZOS)
img.save("/home/user/axumatic/design-reviews/axumatic-2d-vocabulary-v1-sample.png")
print("saved", img.size)
