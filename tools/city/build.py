import bpy, bmesh, json, math, sys, numpy as np, random
import mapbox_earcut as ec
from shapely.geometry import Polygon, Point, LineString
from shapely.strtree import STRtree

LAT, LON, AZ = 40.7035, -73.9905, 296.0
EYE = 9.0
CX = 111320 * math.cos(math.radians(LAT))
CY = 110950
W = int(sys.argv[-4])
SPP = int(sys.argv[-3])
OUT = sys.argv[-2]
SPAN = float(sys.argv[-1])
xy = lambda p: ((p[0] - LON) * CX, (p[1] - LAT) * CY)
random.seed(4)
rnd = random.random
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "CYCLES"
V = []
F = []
UVc = []
A = {"R": [], "S": [], "H": []}  # facade mesh
RV = []
RF = []  # roofs & plain masonry


def quad(L, Fc, a, b, c, d):
    n = len(L)
    L.extend([a, b, c, d])
    Fc.append((n, n + 1, n + 2, n + 3))


def wallring(ring, z0, z1, R, S, H):
    n = len(ring)
    for i in range(n):
        a, b = ring[i], ring[(i + 1) % n]
        l = math.hypot(b[0] - a[0], b[1] - a[1])
        if l < 0.3:
            continue
        q = max(1, round(l / 6)) * 6 if l > 4 else l
        quad(V, F, (*a, z0), (*b, z0), (*b, z1), (*a, z1))
        UVc.extend([(0, z0), (q, z0), (q, z1), (0, z1)])
        for k, v in (("R", R), ("S", S), ("H", H)):
            A[k].extend([v] * 4)


def cap(ring, z, L=None, Fc=None):
    L = RV if L is None else L
    Fc = RF if Fc is None else Fc
    t = ec.triangulate_float64(np.array(ring, float), np.array([len(ring)], np.uint32))
    n = len(L)
    L.extend([(*p, z) for p in ring])
    Fc.extend([tuple(int(n + k) for k in t[i : i + 3]) for i in range(0, len(t), 3)])


def boxw(cx, cy, w, d, ang, z0, z1, L=RV, Fc=RF):
    c, s = math.cos(ang), math.sin(ang)
    r = [
        (cx + c * a - s * b, cy + s * a + c * b)
        for a, b in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2))
    ]
    for i in range(4):
        quad(L, Fc, (*r[i], z0), (*r[(i + 1) % 4], z0), (*r[(i + 1) % 4], z1), (*r[i], z1))
    n = len(L)
    L.extend([(*p, z1) for p in r])
    Fc.append((n, n + 1, n + 2, n + 3))


beac = []


def building(ring, h, near=False):
    P = Polygon(ring)
    if not P.is_valid:
        P = P.buffer(0)
    if P.is_empty or P.geom_type != "Polygon" or P.area < 12:
        return None
    P = P.simplify(0.4)
    ring = list(P.exterior.coords)[:-1]
    if P.exterior.is_ccw is False:
        ring = ring[::-1]
    R = rnd()
    S = (
        (0 if rnd() < 0.42 else 2 if rnd() < 0.5 else 3 if rnd() < 0.4 else 1)
        if h > 95
        else (1 if rnd() < 0.72 else 3 if rnd() < 0.5 else 2)
    )
    wallring(ring, 0, h, R, S, h)
    cap(ring, h)
    c = P.representative_point()
    mr = P.minimum_rotated_rectangle
    e = list(mr.exterior.coords)
    l1 = math.dist(e[0], e[1])
    l2 = math.dist(e[1], e[2])
    ang = math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0])
    if P.area > 150 and min(l1, l2) > 9:
        wallring(
            list(P.buffer(-0.35).exterior.coords)[:-1]
            if P.buffer(-0.35).geom_type == "Polygon"
            else ring,
            h,
            h + 1.1,
            R,
            9,
            h,
        )
        k = 0.3 + 0.3 * rnd()
        mh = 3 + rnd() * (5 if h > 90 else 2.5)
        boxw(c.x, c.y, l1 * k, l2 * k, ang, h, h + mh)
        for _ in range(int(2 + P.area / 500)):
            a, b = (rnd() - 0.5) * l1 * 0.75, (rnd() - 0.5) * l2 * 0.75
            p = Point(
                c.x + math.cos(ang) * a - math.sin(ang) * b,
                c.y + math.sin(ang) * a + math.cos(ang) * b,
            )
            if P.contains(p):
                boxw(p.x, p.y, 1.5 + rnd() * 4, 1.5 + rnd() * 3, ang, h, h + 1.2 + rnd() * 2)
        if 25 < h < 120 and rnd() < 0.45:
            tanks.append((c.x + math.cos(ang) * l1 * 0.27, c.y + math.sin(ang) * l1 * 0.27, h + 1))
        if h > 170 and rnd() < 0.35:
            masts.append((c.x, c.y, h + mh, 12 + rnd() * 30))
    if h > 130:
        beac.append((c.x, c.y, h + 9))
    return P


tanks = []
masts = []
D = json.load(open("buildings.json"))
polys = []
for b in D:
    p = building([xy(q) for q in b["polygon"]][:-1], b["height"])
    if p is not None:
        polys.append(p)
# Lower Manhattan outline, then infill of ordinary blocks between the towers
land = Polygon(
    [
        xy(p)
        for p in [
            (-74.0170, 40.7012),
            (-74.0118, 40.7012),
            (-74.0066, 40.7032),
            (-74.0016, 40.7068),
            (-73.9975, 40.7082),
            (-73.9895, 40.7096),
            (-73.9790, 40.7106),
            (-73.9757, 40.7138),
            (-73.9718, 40.7270),
            (-73.9720, 40.7420),
            (-74.0090, 40.7420),
            (-74.0122, 40.7260),
            (-74.0163, 40.7130),
            (-74.0185, 40.7050),
        ]
    ]
)
tr = STRtree(polys)
inl = land.buffer(-38)
x0, y0, x1, y1 = land.bounds
th = math.radians(28)
c, s = math.cos(th), math.sin(th)
ni = 0
for gx in np.arange(-4200, 4200, 64):
    for gy in np.arange(-4200, 5200, 34):
        X = c * gx - s * gy + rnd() * 5
        Y = s * gx + c * gy + rnd() * 4
        if not (x0 < X < x1 and y0 < Y < y1) or int(gx // 64) % 4 == 3 and rnd() < 0.0:
            continue
        if not inl.contains(Point(X, Y)):
            continue
        d = math.hypot(X, Y)
        w = rnd()
        for k in range(3):
            ww = 15 + rnd() * 8
            px = X + c * (k - 1) * 20
            py = Y + s * (k - 1) * 20
            r = [
                (px + c * a - s * b, py + s * a + c * b)
                for a, b in ((-ww / 2, -13), (ww / 2, -13), (ww / 2, 13), (-ww / 2, 13))
            ]
            P = Polygon(r)
            if any(polys[i].intersects(P) for i in tr.query(P)):
                continue
            building(
                r, (14 + rnd() * 16 if rnd() < 0.72 else 30 + rnd() * 32) * (1.25 if Y < 900 else 1)
            )
            ni += 1
print("infill", ni, "faces", len(F), len(RF))


def mesh(name, v, f, mt, uv=None, at=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(v, [], f)
    if uv:
        l = me.uv_layers.new(name="UV")
        a = np.array(uv, np.float32)
        idx = np.empty(len(me.loops), np.int32)
        me.loops.foreach_get("vertex_index", idx)
        l.data.foreach_set("uv", a[idx].ravel())
    if at:
        for k, x in at.items():
            q = me.attributes.new(k, "FLOAT", "POINT")
            q.data.foreach_set("value", np.array(x, np.float32))
    me.materials.append(mt)
    me.update()
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    return o


def mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree.nodes, m.node_tree.links


def aov(ns, lk, sock, name):
    n = ns.new("ShaderNodeOutputAOV")
    n.aov_name = name
    lk.new(sock, n.inputs["Value"])


m, ns, lk = mat("fac")
bs = ns["Principled BSDF"]


class X:  # tiny expression -> shader node compiler
    def __init__(s, k):
        s.k = k

    def __add__(a, b):
        return M("ADD", a, b)

    __radd__ = __add__

    def __sub__(a, b):
        return M("SUBTRACT", a, b)

    def __rsub__(a, b):
        return M("SUBTRACT", b, a)

    def __mul__(a, b):
        return M("MULTIPLY", a, b)

    __rmul__ = __mul__

    def __truediv__(a, b):
        return M("DIVIDE", a, b)

    def __gt__(a, b):
        return M("GREATER_THAN", a, b)

    def __lt__(a, b):
        return M("LESS_THAN", a, b)


def put(v, sock):
    if isinstance(v, X):
        lk.new(v.k, sock)
    else:
        sock.default_value = v


def M(op, a, b=None):
    n = ns.new("ShaderNodeMath")
    n.operation = op
    put(a, n.inputs[0])
    if b is not None:
        put(b, n.inputs[1])
    return X(n.outputs[0])


fl = lambda a: M("FLOOR", a)
sel = lambda c, a, b: c * (a if isinstance(a, X) else a) + (1 - c) * b
pw = lambda a, b: M("POWER", a, b)
band = lambda x, a, b: (x > a) * (x < b)


def hh(a, b, c):
    v = ns.new("ShaderNodeCombineXYZ")
    put(a * 1.31 + 0.17 if not isinstance(a, X) else a * 1.31 + 0.17, v.inputs[0])
    put(b * 1.73 + 0.31, v.inputs[1])
    put(c * 97.13 + 0.11, v.inputs[2])
    n = ns.new("ShaderNodeTexWhiteNoise")
    n.noise_dimensions = "3D"
    lk.new(v.outputs[0], n.inputs["Vector"])
    return X(n.outputs["Value"])


def attr(k):
    a = ns.new("ShaderNodeAttribute")
    a.attribute_name = k
    return X(a.outputs["Fac"])


def cmb(c):
    n = ns.new("ShaderNodeCombineXYZ")
    [put(c[i], n.inputs[i]) for i in range(3)]
    return n.outputs[0]


uvn = ns.new("ShaderNodeUVMap")
sx = ns.new("ShaderNodeSeparateXYZ")
lk.new(uvn.outputs[0], sx.inputs[0])
U = X(sx.outputs[0])
Vv = X(sx.outputs[1])
R = attr("R")
S = attr("S")
H = attr("H")
aov(ns, lk, R.k, "bid")
s0 = S < 0.5
s1 = band(S, 0.5, 1.5)
s2 = band(S, 1.5, 2.5)
s3 = band(S, 2.5, 3.5)
sp = S > 5
w = s0 * 1.5 + s1 * 3.0 + s2 * 1.5 + s3 * 6.0 + sp * 3.0
fh = s0 * 4.0 + s1 * 3.4 + s2 * 3.9 + s3 * 3.7 + sp * 4.0
fu = U / w
fv = Vv / fh
cu = fl(fu)
cv = fl(fv)
x = fu - cu
y = fv - cv
t = hh(R * 50, 3.0, 1.0)
t2 = hh(R * 50, 7.0, 2.0)
bl = hh(5.0, 5.0, R + 0.7)
a0 = 0.22 + 0.1 * t
g0 = band(x, 0.05, 0.95) * band(y, 0.04, 0.96) * (1 - 0.45 * (y < 0.26))
g1 = band(x, a0, 1 - a0) * band(y, 0.26, 0.80)
g2 = (x > 0.34) * band(y, 0.12, 0.9)
g3 = band(y, 0.36, 0.86) * (x > 0.02)
shop = (Vv < 4.5) * (1 - s0) * (1 - sp) * band(x, 0.1, 0.9)
gl = M("MAXIMUM", s0 * g0 + s1 * g1 + s2 * g2 + s3 * g3, shop)
k1 = t2 < 0.35
k3 = t2 > 0.65
k2 = (1 - k1) * (1 - k3)
mas = [
    k1 * p + k2 * q + k3 * r_
    for p, q, r_ in ((0.42, 0.30, 0.50), (0.33, 0.17, 0.47), (0.25, 0.12, 0.42))
]
wall = [
    (
        s0 * q0 * (0.6 + 0.8 * t)
        + s1 * mm * (0.65 + 0.5 * t) * (1 + 0.15 * (y > 0.95))
        + s2 * (q2 * (1 - t) + q2b * t)
        + s3 * (q3 * (1 - t) + q3b * t)
        + sp * 0.25
    )
    for q0, mm, q2, q2b, q3, q3b in zip(
        (0.16, 0.17, 0.18),
        mas,
        (0.46, 0.44, 0.41),
        (0.20, 0.17, 0.15),
        (0.52, 0.50, 0.47),
        (0.33, 0.30, 0.27),
    )
]
nt = ns.new("ShaderNodeTexNoise")
nv = ns.new("ShaderNodeCombineXYZ")
put(U * 0.05, nv.inputs[0])
put(Vv * 0.02, nv.inputs[1])
put(R * 77.0, nv.inputs[2])
lk.new(nv.outputs[0], nt.inputs["Vector"])
gr = 0.72 + 0.56 * X(nt.outputs[0])
lk.new(
    cmb(
        [
            wl * gr * (1 - gl) + gl * (p * (1 - t2) + q * t2)
            for wl, p, q in zip(wall, (0.05, 0.07, 0.085), (0.035, 0.05, 0.055))
        ]
    ),
    bs.inputs["Base Color"],
)
put((1 - gl) * 0.75 + gl * (0.07 + 0.05 * hh(cu, cv, R)), bs.inputs["Roughness"])
res = s1
zone = fl(cu / (res + (1 - res) * (3 + fl(hh(cv, 1.0, R) * 7.0))))
fll = hh(cv, 11.0, R + 0.3)
pf = ((fll > 0.74) * 0.82 + band(fll, 0.45, 0.7400001) * 0.22 + (fll < 0.45) * 0.05) * (
    0.35 + 0.95 * bl
)
p = res * (0.16 + 0.26 * bl) + (1 - res) * pf
lit = hh(zone, cv, R + 0.1) < p
b = 0.25 + 1.3 * pw(hh(zone + 0.5, cv, R + 0.2), 2.2)
ct = hh(zone, cv + 0.5, R + 0.4)
c3 = pw(ct, 3.0)
yy = M("MINIMUM", M("MAXIMUM", (y - 0.2) / 0.7, 0.0), 1.0)
sd = (
    (1 - res * (hh(cu, cv, R + 0.9) < 0.4) * 0.65)
    * (0.55 + 0.6 * yy)
    * (0.75 + 0.5 * hh(fl(fu * 3.0), cv, R))
    * (gl > 0.6)
    * lit
    * b
    * (1 - sp)
)
em = ns.new("ShaderNodeOutputAOV")
em.aov_name = "win"
lk.new(
    cmb(
        [
            sd * (res * (p_ * (1 - ct) + q_ * ct) + (1 - res) * (r_ * (1 - c3) + s_ * c3))
            for p_, q_, r_, s_ in (
                (1.0, 1.0, 1.0, 0.86),
                (0.56, 0.72, 0.80, 0.95),
                (0.25, 0.45, 0.58, 1.0),
            )
        ]
    ),
    em.inputs["Color"],
)
mesh("fac", V, F, m, UVc, A)


def plain(name, col, rough=0.8):
    m, ns, lk = mat(name)
    b = ns["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Roughness"].default_value = rough
    return m


roof = plain("roof", (0.16, 0.145, 0.135))
mesh("roof", RV, RF, roof)


def emis(name, col, st, win=True):
    m, ns, lk = mat(name)
    ns.remove(ns["Principled BSDF"])
    e = ns.new("ShaderNodeEmission")
    e.inputs[0].default_value = (*col, 1)
    e.inputs[1].default_value = st
    lk.new(e.outputs[0], ns["Material Output"].inputs[0])
    return m


# water tanks, masts
TV = []
TF = []
for x, y, z in tanks:
    n = 10
    r = 1.9
    b = len(TV)
    for i in range(n):
        a = 2 * math.pi * i / n
        TV += [
            (x + r * math.cos(a), y + r * math.sin(a), z + 3),
            (x + r * math.cos(a), y + r * math.sin(a), z + 7.4),
        ]
    TV.append((x, y, z + 9))
    for i in range(n):
        j = (i + 1) % n
        TF.append((b + 2 * i, b + 2 * j, b + 2 * j + 1, b + 2 * i + 1))
        TF.append((b + 2 * i + 1, b + 2 * j + 1, b + 2 * n))
    for a in (0.8, 2.4, 3.9, 5.5):
        boxw(x + 1.4 * math.cos(a), y + 1.4 * math.sin(a), 0.25, 0.25, 0, z, z + 3, TV, TF)
for x, y, z, h in masts:
    boxw(x, y, 1.3, 1.3, 0.4, z, z + h * 0.55, TV, TF)
    boxw(x, y, 0.5, 0.5, 0.4, z + h * 0.55, z + h, TV, TF)
    beac.append((x, y, z + h))
mesh("tank", TV, TF, plain("wood", (0.13, 0.09, 0.065)))
# ---- the bridge: granite towers with paired pointed arches, stiffening truss, four cables, suspenders and stays
BT = np.array(xy((-73.9953, 40.7046)))
MT = np.array(xy((-73.99925, 40.70755)))
ax = MT - BT
span = np.linalg.norm(ax)
ax /= span
nr = np.array([-ax[1], ax[0]])
print("span", span, "towers", np.linalg.norm(BT), np.linalg.norm(MT))
ang = math.atan2(ax[1], ax[0])
SV = []
SF = []
gothic = lambda cx, w, z0, zs: (
    [(cx - w / 2, z0), (cx + w / 2, z0)]
    + [
        (cx - w / 2 + w * 1.18 * math.cos(a), zs + w * 1.18 * math.sin(a))
        for a in np.linspace(0, math.acos(1 - 0.5 / 1.18 * 1.0) * 1.0, 9)
    ][: -0 or None][:9]
)


def arch(cx, w, z0, zs):
    r = w * 1.05
    q = [(cx - w / 2, z0), (cx + w / 2, z0)]
    am = math.acos((r - w / 2) / r)
    q += [(cx + w / 2 - r + r * math.cos(a), zs + r * math.sin(a)) for a in np.linspace(0, am, 8)]
    q += [(cx - w / 2 + r - r * math.cos(a), zs + r * math.sin(a)) for a in np.linspace(am, 0, 8)][
        1:
    ]
    return q


for T_ in (BT, MT):
    prof = Polygon(
        [
            (-21.5, -3),
            (21.5, -3),
            (21.5, 36),
            (20.6, 36),
            (20.6, 79),
            (-20.6, 79),
            (-20.6, 36),
            (-21.5, 36),
        ],
        [arch(-9.6, 10.3, 37, 60), arch(9.6, 10.3, 37, 60)],
    )
    rings = [list(prof.exterior.coords)[:-1]] + [list(i.coords)[:-1] for i in prof.interiors]
    vs = np.array([p for r in rings for p in r])
    tri = ec.triangulate_float64(vs, np.array(np.cumsum([len(r) for r in rings]), np.uint32))
    dp = 7.5
    pt = lambda u, z, d: (T_[0] + nr[0] * u + ax[0] * d, T_[1] + nr[1] * u + ax[1] * d, z)
    for d in (-dp, dp):
        n = len(SV)
        SV += [pt(u, z, d) for u, z in vs]
        SF += [tuple(int(n + k) for k in tri[i : i + 3]) for i in range(0, len(tri), 3)]
    for r in rings:
        for i in range(len(r)):
            a, b = r[i], r[(i + 1) % len(r)]
            quad(SV, SF, pt(*a, -dp), pt(*b, -dp), pt(*b, dp), pt(*a, dp))
    for z0, z1, g in ((79, 81, 1.2), (81, 84, 0.3), (35, 36.4, 1.3), (-3, 6, 2.5)):
        boxw(*T_, 2 * dp + 2 * g, 42 + 2 * g, ang, z0, z1, SV, SF)
    for u in (-20, 0, 20):
        for d in (-dp - 0.9, dp + 0.9):
            q = pt(u, 0, d)
            boxw(q[0], q[1], 1.8, 5.5, ang, -3, 77, SV, SF)
m, ns, lk = mat("granite")
b = ns["Principled BSDF"]
b.inputs["Roughness"].default_value = 0.9
br = ns.new("ShaderNodeTexBrick")
g = ns.new("ShaderNodeNewGeometry")
mp = ns.new("ShaderNodeSeparateXYZ")
cb = ns.new("ShaderNodeCombineXYZ")
lk.new(g.outputs["Position"], mp.inputs[0])
ad = ns.new("ShaderNodeMath")
lk.new(mp.outputs[0], ad.inputs[0])
lk.new(mp.outputs[1], ad.inputs[1])
lk.new(ad.outputs[0], cb.inputs[0])
lk.new(mp.outputs[2], cb.inputs[1])
lk.new(cb.outputs[0], br.inputs["Vector"])
br.inputs["Scale"].default_value = 1
br.inputs["Brick Width"].default_value = 1.6
br.inputs["Row Height"].default_value = 0.75
br.inputs["Mortar Size"].default_value = 0.03
for k, c_ in (
    ("Color1", (0.36, 0.30, 0.24, 1)),
    ("Color2", (0.27, 0.225, 0.185, 1)),
    ("Mortar", (0.15, 0.125, 0.105, 1)),
):
    br.inputs[k].default_value = c_
lk.new(br.outputs["Color"], b.inputs["Base Color"])
mesh("granite", SV, SF, m)
DV = []
DF = []
dz = lambda t: (
    36 + 5 * (1 - (2 * t - 1) ** 2)
    if 0 <= t <= 1
    else (36 - min((abs(t - 0.5) - 0.5) * span, 420) * 0.032)
)
P3 = lambda s_, u, z: (BT[0] + ax[0] * s_ + nr[0] * u, BT[1] + ax[1] * s_ + nr[1] * u, z)


def beam(a, b, w, L=DV, Fc=DF):
    a = np.array(a)
    b = np.array(b)
    d = b - a
    l = np.linalg.norm(d)
    d /= l
    u = np.cross(d, (0, 0, 1))
    u = u / np.linalg.norm(u) if np.linalg.norm(u) > 1e-3 else np.array((1.0, 0, 0))
    v = np.cross(d, u)
    o = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    r = [a + (u * p + v * q) * w / 2 for p, q in o]
    s_ = [b + (u * p + v * q) * w / 2 for p, q in o]
    for i in range(4):
        quad(L, Fc, tuple(r[i]), tuple(r[(i + 1) % 4]), tuple(s_[(i + 1) % 4]), tuple(s_[i]))


ends = (-284, span + 284)
S_ = np.arange(-760, ends[1], 5.0)
for a, b_ in zip(S_[:-1], S_[1:]):
    za, zb = dz(a / span), dz(b_ / span)
    for u in (-13, 13):
        quad(
            DV, DF, P3(a, u, za - 0.6), P3(b_, u, zb - 0.6), P3(b_, u, zb + 0.4), P3(a, u, za + 0.4)
        )
    quad(DV, DF, P3(a, -13, za), P3(b_, -13, zb), P3(b_, 13, zb), P3(a, 13, za))
    quad(
        DV,
        DF,
        P3(a, -13, za - 0.6),
        P3(b_, -13, zb - 0.6),
        P3(b_, 13, zb - 0.6),
        P3(a, 13, za - 0.6),
    )
    if a < -300:
        continue
    for u in (-12.9, -4.5, 4.5, 12.9):
        beam(P3(a, u, za + 5.2), P3(b_, u, zb + 5.2), 0.4)
        beam(P3(a, u, za), P3(a, u, za + 5.2), 0.28)
        beam(P3(a, u, za), P3(b_, u, zb + 5.2), 0.16)
        beam(P3(a, u, za + 5.2), P3(b_, u, zb), 0.16)
top = 80.5
sag = lambda s_: (
    (44 + (top - 44) * (2 * s_ / span - 1) ** 2)
    if 0 <= s_ <= span
    else top
    - (top - 38)
    * (min(-s_ if s_ < 0 else s_ - span, 284) / 284) ** 1.0
    * (1.12 - 0.12 * min(-s_ if s_ < 0 else s_ - span, 284) / 284)
)
CP = []
for u in (-12.9, -4.5, 4.5, 12.9):
    pts = [P3(s_, u, sag(s_)) for s_ in np.arange(ends[0], ends[1] + 1, 6)]
    for a, b_ in zip(pts[:-1], pts[1:]):
        beam(a, b_, 0.5)
    for s_ in np.arange(ends[0] + 8, ends[1] - 4, 4.6):
        z = sag(s_)
        y = dz(s_ / span) + 1
        if z > y + 1.5:
            beam(P3(s_, u, y), P3(s_, u, z), 0.075)
    for base, sg in ((0, 1), (0, -1), (span, -1), (span, 1)):
        for k in range(1, 14):
            s2 = base + sg * k * 9.5
            beam(P3(base, u, 79), P3(s2, u, dz(s2 / span) + 1), 0.085)
    CP.append(u)
mesh("steel", DV, DF, plain("steel", (0.21, 0.16, 0.12), 0.6))
# approach viaduct piers on the Manhattan side
AV = []
AF = []
SV2 = []
SF2 = []
for s_ in np.arange(span + 284, span + 800, 26):
    q = P3(s_, 0, 0)
    boxw(q[0], q[1], 19, 24, ang, 0, 27 - (s_ - span - 284) * 0.03, AV, AF)
for sg, b0 in ((-1, -303), (1, span + 303)):
    q = P3(b0, 0, 0)
    boxw(q[0], q[1], 38, 37, ang, -3, 25.5, SV2, SF2)
    boxw(q[0], q[1], 40, 39, ang, 25.5, 26.6, SV2, SF2)
for s_ in np.arange(-335, -760, -17):
    q = P3(s_, 0, 0)
    boxw(q[0], q[1], 3.4, 25, ang, -3, 22, SV2, SF2)
for a_ in (-340,):
    p0, p1 = P3(-760, -13, 0), P3(-322, -13, 0)
    for u in (-13, 13):
        quad(SV2, SF2, P3(-760, u, 19), P3(-322, u, 20), P3(-322, u, 26.4), P3(-760, u, 22))
mesh("anch", SV2, SF2, bpy.data.materials["granite"])
mesh("via", AV, AF, plain("viaduct", (0.30, 0.22, 0.17)))
# ---- ground, seawall, lamps
gr = [(*p, 2.6) for p in land.exterior.coords[:-1]]
GV = list(gr)
GF = []
t_ = ec.triangulate_float64(np.array([p[:2] for p in gr]), np.array([len(gr)], np.uint32))
GF = [tuple(int(k) for k in t_[i : i + 3]) for i in range(0, len(t_), 3)]
for i in range(len(gr)):
    a, b_ = gr[i], gr[(i + 1) % len(gr)]
    quad(GV, GF, (a[0], a[1], -2), (b_[0], b_[1], -2), b_, a)
mesh("ground", GV, GF, plain("ground", (0.09, 0.085, 0.08)))
FV = []
FF = []  # far shore, New Jersey and beyond
for i in range(260):
    az = math.radians(AZ - 75 + 150 * i / 260)
    r = 5200 + 900 * math.sin(i * 0.31) + rnd() * 500
    h = (8 + rnd() * 18) * (1 + 2.2 * max(0, math.sin(i * 0.12 + 1)) ** 6)
    boxw(r * math.sin(az), r * math.cos(az), 90 + rnd() * 60, 60, -az, 0, h, FV, FF)
mesh("far", FV, FF, plain("far", (0.2, 0.18, 0.16)))
LV = []
LF = []
HV = []
HF = []
TLV = []
TLF = []
BV = []
BF = []
NV = []
NF = []
sh = LineString(land.exterior.coords)
for s_ in np.arange(0, sh.length, 27):
    p = sh.interpolate(s_)
    for off, z in ((0, 8.5), (22, 12)):
        q = Point(p.x, p.y)
        k = land.centroid
        dx, dy = k.x - p.x, k.y - p.y
        l = math.hypot(dx, dy)
        boxw(p.x + dx / l * (6 + off), p.y + dy / l * (6 + off), 0.8, 0.8, 0, z, z + 0.5, LV, LF)
for _ in range(5200):  # street lamps glimpsed between blocks
    X = x0 + rnd() * (x1 - x0)
    Y = y0 + rnd() * (y1 - y0)
    if inl.contains(Point(X, Y)):
        boxw(X, Y, 0.8, 0.8, 0, 8, 8.5, LV, LF)
for s_ in np.arange(ends[0], ends[1], 11):
    if rnd() < 0.7:
        z = dz(s_ / span) + 1.0
        (L_, F_) = (HV, HF) if rnd() < 0.5 else (TLV, TLF)
        q = P3(s_ + rnd() * 6, -9 + rnd() * 4, z)
        boxw(q[0], q[1], 1.4, 0.5, ang, z, z + 0.35, L_, F_)
for u in (-12.9, 12.9):
    for s_ in np.arange(ends[0] + 10, ends[1] - 5, 12.5):
        q = P3(s_, u, 0)
        z = sag(s_)
        boxw(q[0], q[1], 0.38, 0.38, 0, z + 0.3, z + 0.68, NV, NF)
for x, y, z in beac + [(T_[0], T_[1], 85.5) for T_ in (BT, MT)]:
    boxw(x, y, 1.5, 1.5, 0, z, z + 1.5, BV, BF)
mesh("lamps", LV, LF, emis("lamp", (1, 0.62, 0.30), 260))
mesh("heads", HV, HF, emis("head", (1, 0.93, 0.82), 120))
mesh("tails", TLV, TLF, emis("tail", (1, 0.06, 0.03), 45))
mesh("beacons", BV, BF, emis("beacon", (1, 0.05, 0.03), 60))
mesh("necklace", NV, NF, emis("neck", (1, 0.90, 0.72), 170))
for o in ("lamps", "heads", "tails", "beacons", "necklace"):
    bpy.data.objects[o].lightgroup = "E"
# a ferry crossing under the bridge
fa, fr, fh_ = math.radians(303.5), 640, math.radians(296 + 70)
fx, fy = fr * math.sin(fa), fr * math.cos(fa)
fd = (math.sin(fh_), math.cos(fh_))
fo = math.atan2(fd[1], fd[0])
HV2 = []
HF2 = []
WV = []
WF = []
at = lambda s_: (fx + fd[0] * s_, fy + fd[1] * s_)
for s_, l_, w_, z0, z1 in (
    (0, 34, 9, -0.5, 2.4),
    (-1, 28, 8.4, 2.4, 3.2),
    (-1, 28, 8.4, 4.9, 5.5),
    (-3, 20, 7, 5.5, 6.1),
    (-3, 20, 7, 7.6, 8.1),
    (6, 6, 5, 8.1, 10.4),
    (18, 5, 6, -0.2, 2.6),
):
    boxw(*at(s_), l_, w_, fo, z0, z1, HV2, HF2)
boxw(*at(3), 0.3, 0.3, fo, 10, 16, HV2, HF2)
for s_ in np.arange(-14.4, 13, 1.6):
    boxw(*at(s_), 1.25, 8.3, fo, 3.3, 4.8, WV, WF)
for s_ in np.arange(-12.4, 7, 1.6):
    boxw(*at(s_), 1.25, 6.9, fo, 6.2, 7.5, WV, WF)
mesh("ferry", HV2, HF2, plain("hull", (0.55, 0.55, 0.53), 0.4))
mesh("ferryw", WV, WF, emis("fw", (1, 0.80, 0.55), 2.2)).lightgroup = "E"
# floodlights on the towers
for T_ in (BT, MT):
    for d in (-32, 32):
        for u in (-12, 12):
            l = bpy.data.lights.new("f", "SPOT")
            l.energy = 900000
            l.color = (1, 0.70, 0.42)
            l.spot_size = 1.1
            l.shadow_soft_size = 1.5
            o = bpy.data.objects.new("f", l)
            o.location = (T_[0] + ax[0] * d + nr[0] * u, T_[1] + ax[1] * d + nr[1] * u, 34)
            v = np.array((T_[0] + nr[0] * u * 0.8, T_[1] + nr[1] * u * 0.8, 66)) - np.array(
                o.location
            )
            import mathutils

            o.rotation_euler = mathutils.Vector(v).to_track_quat("-Z", "Y").to_euler()
            o.lightgroup = "E"
            sc.collection.objects.link(o)
# water only for bounce; it is replaced live
wm = plain("water", (0.012, 0.018, 0.02), 0.12)
mesh(
    "water",
    [(-9000, -9000, 0), (9000, -9000, 0), (9000, 9000, 0), (-9000, 9000, 0)],
    [(0, 1, 2, 3)],
    wm,
)


# ---- light groups: S low sun, A sky, P the other Earth overhead, E city light
def sun(name, az, alt, ang_, st, lg):
    l = bpy.data.lights.new(name, "SUN")
    l.energy = st
    l.angle = math.radians(ang_)
    o = bpy.data.objects.new(name, l)
    a, e = math.radians(az), math.radians(alt)
    o.rotation_euler = (
        mathutils.Vector((-math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), -math.sin(e)))
        .to_track_quat("-Z", "Y")
        .to_euler()
    )
    o.lightgroup = lg
    sc.collection.objects.link(o)


sun("S", 238, 4.5, 1.2, math.pi, "S")
sun("P", AZ, 56, 75, math.pi, "P")
w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 1
w.lightgroup = "A"
sc.render.engine = "CYCLES"
cy = sc.cycles
cy.device = "CPU"
cy.samples = SPP
cy.use_adaptive_sampling = False
cy.use_denoising = False
cy.max_bounces = 5
cy.diffuse_bounces = 3
cy.glossy_bounces = 3
cy.caustics_reflective = False
cy.caustics_refractive = False
cy.sample_clamp_indirect = 6
sc.render.film_transparent = True
vl = sc.view_layers[0]
for n in "SAPE":
    vl.lightgroups.add(name=n)
for n, ty in (("bid", "VALUE"), ("win", "COLOR")):
    a = vl.aovs.add()
    a.name = n
    a.type = ty
vl.use_pass_z = True
vl.cycles.denoising_store_passes = True
cam = bpy.data.cameras.new("c")
co = bpy.data.objects.new("c", cam)
sc.collection.objects.link(co)
sc.camera = co
co.location = (0, 0, EYE)
co.rotation_euler = (math.pi / 2, 0, -math.radians(AZ))
cam.type = "PANO"
cam.clip_end = 20000
cam.clip_start = 0.5
tgt = cam if hasattr(cam, "latitude_min") else cam.cycles
tgt.panorama_type = "EQUIRECTANGULAR"
tgt.latitude_min = math.radians(-1)
tgt.latitude_max = math.radians(15)
tgt.longitude_min = math.radians(-SPAN / 2)
tgt.longitude_max = math.radians(SPAN / 2)
sc.render.resolution_x = W
sc.render.resolution_y = round(W * 16 / SPAN)
sc.render.resolution_percentage = 100
try:
    sc.render.image_settings.media_type = "MULTI_LAYER_IMAGE"
    sc.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
except Exception as e:
    print(e)
sc.render.image_settings.color_depth = "16"
sc.render.filepath = OUT
sc.render.threads_mode = "FIXED"
sc.render.threads = 2
import time

t0 = time.time()
bpy.ops.render.render(write_still=True)
print("rendered", round(time.time() - t0))
