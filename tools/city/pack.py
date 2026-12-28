import OpenEXR, numpy as np, sys, os
from PIL import Image

f = OpenEXR.File(sys.argv[1])
out = sys.argv[2]
C = {}
for p in f.parts:
    for k, c in p.channels.items():
        C[k] = np.nan_to_num(c.pixels.astype(np.float32))
g = lambda s: next(v for k, v in C.items() if s in k)
if len(sys.argv) > 3:
    D = np.load(sys.argv[3])
    S, A, P, E = [D[x] for x in "SAPE"]
else:
    S, A, P, E = [g("Combined_" + x)[..., :3] for x in "SAPE"]
W = g("win")[..., :3]
al = C["ViewLayer.Combined"][..., 3]
z = C["ViewLayer.Depth.Z"]
bid = C["ViewLayer.bid.X"]
H, Wd = al.shape
el = np.radians(15 - (np.arange(H) + 0.5) / H * 16)[:, None]
sea = (el < 0) & (np.abs(z - 9 / np.maximum(np.sin(-el), 1e-6)) < 0.04 * z)
al = np.where(sea, 0, al)
# dilate colour under the soft edges so bilinear sampling never pulls in black
lum = lambda x: x @ np.array([0.3, 0.59, 0.11], np.float32)
import cv2

mask = (bid <= 0) & (W.max(-1) <= 0) & (al > 0.9) & (E.max(-1) < 25)
k = np.where(E.max(-1)[..., None] > 25, 0, E).astype(np.float32)
md = np.stack([cv2.blur(cv2.medianBlur(k[..., c].copy(), 5), (1, 1)) for c in range(3)], -1)
wt = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 4)[..., None]
md = np.minimum(md, 2.5)
cap = np.minimum(np.where(mask[..., None], k, 0), 2.5)
sm = cv2.GaussianBlur(cap, (0, 0), 4) / np.maximum(wt, 0.05)
E = np.where(mask[..., None], sm, E)
S, P = lum(S), lum(P)
E = E * 0.05 + W * 0.95
un = lambda x: x / np.maximum(al if x.ndim == 2 else al[..., None], 0.25)
A, E, S, P = un(A), un(E), un(S), un(P)
dep = np.log2(np.clip(z / 1000, 0.0455, 11.4) / 0.045) / 8
dep[(al < 0.02)] = 0.8
b = lambda x: (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)
a = b(np.sqrt(A / 1.6))
e = b(np.cbrt(E / 6))
m = np.stack([b(np.sqrt(S / 5)), b(np.sqrt(P / 2)), b(al)], -1)
d = np.stack([b(dep), b(np.where(bid > 0, np.clip(bid, 0.02, 1), 0)), b(al)], -1)
Image.fromarray(a).save(out + "A.webp", quality=86)
Image.fromarray(e).save(out + "E.webp", quality=90, exact=True)
Image.fromarray(m).save(out + "M.png")
Image.fromarray(d).save(out + "D.png")
Image.fromarray(m).save(out + "M.webp", lossless=True)
Image.fromarray(d).save(out + "D.webp", lossless=True)
print(
    {
        x: os.path.getsize(out + x)
        for x in ("A.webp", "E.webp", "M.png", "D.png", "M.webp", "D.webp")
    },
    (Wd, H),
)
