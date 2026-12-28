# Tools

You only need these to rebuild an asset. The site does not use them.

- `city/`: the skyline. `build.py` makes the scene in Blender, `dn.py` removes noise, `pack.py` writes the images. The render was 6144 x 768 at 72 samples: `python3 build.py -- 6144 72 full.exr 128`.
- `blast/`: `sph.c` is the two-planet collision (about 42,000 particles each) and `single.c` is one planet blown apart. `bake.c` turns a run into fields, and `topng.py` writes them as images. The raw runs are not included because they are about 200 MB, so rebuilding means running the simulation again.
- `clouds/n.c`: the cloud noise.
- `test/`: checks that run against the dev server.
