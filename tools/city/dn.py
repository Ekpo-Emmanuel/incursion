# denoise each light layer with Intel's denoiser, guided by the clean albedo and normals
import bpy, sys, numpy as np, OpenEXR

f = OpenEXR.File("full.exr")
C = {}
for p in f.parts:
    for k, c in p.channels.items():
        C[k] = c.pixels.astype(np.float32)
g = lambda s: next(v for k, v in C.items() if s in k)
H, W = C["ViewLayer.Combined"].shape[:2]


def img(n, a):
    a = np.nan_to_num(a)
    b = np.ones((H, W, 4), np.float32)
    b[..., :3] = a if a.ndim == 3 else a[..., None]
    i = bpy.data.images.new(n, W, H, float_buffer=True, is_data=True)
    i.pixels.foreach_set(b[::-1].ravel())
    i.pack()
    return i


alb = img("alb", g("Denoising Albedo"))
nor = img("nor", np.stack([C["ViewLayer.Denoising Normal." + c] for c in "XYZ"], -1))
sc = bpy.context.scene
sc.render.resolution_x = W
sc.render.resolution_y = H
sc.render.resolution_percentage = 100
sc.render.engine = "CYCLES"
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
cam = bpy.data.cameras.new("c")
co = bpy.data.objects.new("c", cam)
sc.collection.objects.link(co)
sc.camera = co
out = {}
for n in "SAPE":
    a = g("Combined_" + n)[..., :3]
    hi = np.percentile(a.max(-1), 99.95)
    src = img("s" + n, np.minimum(a, max(hi, 1e-3) * 4))
    ng = bpy.data.node_groups.new("cmp" + n, "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    N = ng.nodes
    L = ng.links
    i = [N.new("CompositorNodeImage") for _ in range(3)]
    for x, y in zip(i, (src, alb, nor)):
        x.image = y
    d = N.new("CompositorNodeDenoise")
    L.new(i[0].outputs[0], d.inputs["Image"])
    L.new(i[1].outputs[0], d.inputs["Albedo"])
    L.new(i[2].outputs[0], d.inputs["Normal"])
    try:
        d.inputs["HDR"].default_value = True
    except Exception as e:
        print(e)
    go = N.new("NodeGroupOutput")
    L.new(d.outputs[0], go.inputs[0])
    sc.compositing_node_group = ng
    sc.render.use_compositing = True
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_depth = "32"
    sc.render.filepath = __import__("os").path.abspath(f"dn_{n}.exr")
    sc.cycles.samples = 1
    bpy.ops.render.render(write_still=True)
    q = OpenEXR.File(f"dn_{n}.exr")
    ch = q.parts[0].channels
    x = (
        next(iter(ch.values())).pixels
        if len(ch) == 1
        else np.stack([ch[c].pixels for c in "RGB"], -1)
    )
    out[n] = x[..., :3].astype(np.float32)
    print(n, x.shape, float(np.abs(out[n] - a).mean()), float(a.mean()), float(out[n].mean()))
np.savez("dn.npz", **out)
