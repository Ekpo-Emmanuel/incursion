# pack a baked run into two lossless images the page can read
import numpy as np, sys, json, os
from PIL import Image

b = open(sys.argv[1], "rb").read()
out = sys.argv[2]
GX, GR, nf, TH, NTR, _ = np.frombuffer(b, np.int32, 6)
o = 24
R = float(np.frombuffer(b, np.float32, 1, o)[0])
o += 4
L = np.frombuffer(b, np.float32, nf, o)
o += 4 * nf
t = np.frombuffer(b, np.float32, nf, o)
o += 4 * nf
F = np.frombuffer(b, np.uint8, GX * GR * nf * 2, o).reshape(nf, GR, GX, 2)
o += F.size
S = np.frombuffer(b, np.float32, TH * nf * 4, o).reshape(nf, TH, 4)
o += S.nbytes
K = np.frombuffer(b, np.float32, NTR * nf * 4, o).reshape(nf, NTR, 4)
r = -(-nf // 8)
A = np.zeros((r * GR, 8 * GX, 3), np.uint8)
for f in range(nf):
    A[f // 8 * GR : f // 8 * GR + GR, f % 8 * GX : f % 8 * GX + GX, :2] = F[f]
Image.fromarray(A).save(out + "_f.webp", lossless=True, quality=100, method=6)
V = np.concatenate([S, K], 1).copy()
V = np.nan_to_num(V)
enc = np.stack(
    [
        V[..., 0] / 64 + 0.5,
        V[..., 1] / 64,
        np.log2(np.maximum(V[..., 2], 100) / 100) / 12,
        np.clip(V[..., 3], 0, 2) / 2,
    ],
    0,
)
q = (np.clip(enc, 0, 1) * 65535 + 0.5).astype(np.uint16)  # 4,nf,W
P = np.zeros((4 * nf, TH + NTR, 3), np.uint8)
q = q.reshape(4 * nf, TH + NTR)
P[..., 0] = q >> 8
P[..., 1] = q & 255
Image.fromarray(P).save(out + "_s.png", optimize=True)
json.dump(
    dict(
        GX=int(GX),
        GR=int(GR),
        nf=int(nf),
        TH=int(TH),
        NTR=int(NTR),
        R=round(R, 4),
        L=[round(float(x), 3) for x in L],
        t=[round(float(x), 4) for x in t],
    ),
    open(out + ".json", "w"),
)
print(out, nf, os.path.getsize(out + "_f.webp"), os.path.getsize(out + "_s.png"))
