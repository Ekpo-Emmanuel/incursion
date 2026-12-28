import {
  Data3DTexture,
  DataTexture,
  RGFormat,
  RGBAFormat,
  HalfFloatType,
  LinearFilter,
  ClampToEdgeWrapping,
  DataUtils,
  SphereGeometry,
  Mesh,
  Points,
  BufferGeometry,
  BufferAttribute,
  ShaderMaterial,
  AdditiveBlending,
  DoubleSide,
  Matrix3,
  Vector3,
  Group,
} from 'three';
import * as G from './impact.glsl';
import { pixels } from './ground';
import { clamp as cl } from './math';
import type { Texture } from 'three';
import type { Engine } from './engine';
import { take } from './assets';
import type { BlastFiles, BlastMeta, Manifest } from './assets';

interface Run extends BlastMeta {
  fld: Data3DTexture;
  surf: DataTexture;
  trk: DataTexture;
}
const bytes = async (u: string): Promise<[Uint8ClampedArray, number]> => {
  const b = await pixels(u),
    c = document.createElement('canvas');
  c.width = b.width;
  c.height = b.height;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0);
  return [x.getImageData(0, 0, c.width, c.height).data, c.width];
};
async function run(E: Engine, u: BlastFiles): Promise<Run> {
  const m: BlastMeta = JSON.parse(await (await take(u.meta)).text()),
    [p, W] = await bytes(u.f),
    [q, w] = await bytes(u.s),
    { GX, GR, nf, TH, NTR } = m,
    o = new Uint8Array(GX * GR * nf * 2);
  for (let f = 0, i = 0; f < nf; f++)
    for (let y = 0; y < GR; y++) {
      let k = (((f >> 3) * GR + y) * W + (f & 7) * GX) * 4;
      for (let x = 0; x < GX; x++, k += 4) {
        o[i++] = p[k];
        o[i++] = p[k + 1];
      }
    }
  const F = new Data3DTexture(o, GX, GR, nf);
  F.format = RGFormat;
  F.minFilter = F.magFilter = LinearFilter;
  F.unpackAlignment = 1;
  F.needsUpdate = true;
  await E.upload(F);
  const tex = async (x0: number, n: number) => {
    const d = new Uint16Array(n * nf * 4),
      v = (c: number, f: number, x: number) => {
        const k = ((c * nf + f) * w + x0 + x) * 4;
        return (q[k] * 256 + q[k + 1]) / 65535;
      };
    let i = 0;
    for (let f = 0; f < nf; f++)
      for (let x = 0; x < n; x++) {
        d[i++] = DataUtils.toHalfFloat((v(0, f, x) - 0.5) * 64);
        d[i++] = DataUtils.toHalfFloat(v(1, f, x) * 64);
        d[i++] = DataUtils.toHalfFloat(Math.min(60000, 100 * 2 ** (v(2, f, x) * 12)));
        d[i++] = DataUtils.toHalfFloat(v(3, f, x) * 2);
      }
    const t = new DataTexture(d, n, nf, RGBAFormat, HalfFloatType);
    t.minFilter = t.magFilter = LinearFilter;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    t.needsUpdate = true;
    await E.upload(t);
    return t;
  };
  return { ...m, fld: F, surf: await tex(0, TH), trk: await tex(TH, NTR) };
}
const V = <T>(value: T) => ({ value }),
  T = () => V<Texture | null>(null);
const uniforms = ({ S, G: { U } }: Engine) => ({
  uFld: T(),
  uSurf: T(),
  uTrk: T(),
  uFr: V(0),
  uNF: V(64),
  uL: V(2.2),
  uTs: V(0),
  uOne: V(0),
  uTime: S.uTime,
  uNoise: S.uNoise,
  uCloud: U.uCloud,
  tDay: S.tDay,
  tNight: S.tNight,
  tBrc: S.tBrc,
  uSun: S.uSun,
  uGlow: S.uGlow,
  uGlowPos: S.uGlowPos,
  uCrackT: V(0),
  uInvVP: S.uInvVP,
  uCam: S.uCam,
  uAxis: S.uAxis,
  uC: V(new Vector3()),
  tDepth: T(),
  uJit: V(0),
  uFade: V(1),
  uOther: V(0),
  uMix: V(1),
  tPrev: T(),
  uPx: V(800),
});

export class Impact {
  ready = false;
  g = new Group();
  U: ReturnType<typeof uniforms>;
  t = 0;
  c: Mesh<SphereGeometry, ShaderMaterial>[];
  sp: Points<BufferGeometry, ShaderMaterial>;
  fire: ShaderMaterial;
  private two!: Run;
  private one!: Run;
  constructor(private E: Engine) {
    const low = E.low;
    this.g.visible = false;
    E.world.add(this.g);
    const U = (this.U = uniforms(E));
    const g = new SphereGeometry(1, low ? 200 : 320, low ? 150 : 240);
    g.rotateZ(-Math.PI / 2);
    this.c = [0, 1].map((i) => {
      const m = new Mesh(
        g,
        new ShaderMaterial({
          vertexShader: G.CRUST_VS,
          fragmentShader: G.CRUST_FS,
          side: DoubleSide,
          uniforms: {
            ...U,
            uTex: E.p[i].u.uTex,
            uAtm: E.p[i].u.uAtm,
            uTheirs: V(i),
            uToWorld: V(new Matrix3()),
          },
        }),
      );
      m.frustumCulled = false;
      if (i) m.rotation.y = Math.PI;
      this.g.add(m);
      return m;
    });
    const n = low ? 9000 : 24000,
      a = new Float32Array(n * 4);
    let s = 77;
    for (let i = 0; i < a.length; i++) {
      s = (s * 16807) % 2147483647;
      a[i] = s / 2147483647;
    }
    const pg = new BufferGeometry();
    pg.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    pg.setAttribute('aS', new BufferAttribute(a, 4));
    this.sp = new Points(
      pg,
      new ShaderMaterial({
        vertexShader: G.SPLASH_VS,
        fragmentShader: G.SPLASH_FS,
        uniforms: U,
        blending: AdditiveBlending,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
      }),
    );
    this.sp.frustumCulled = false;
    this.sp.renderOrder = 5;
    this.g.add(this.sp);
    this.fire = new ShaderMaterial({
      vertexShader: `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}
`,
      fragmentShader: G.FIRE_FS,
      uniforms: U,
      defines: { STEPS: low ? 56 : 96 },
      depthTest: false,
      depthWrite: false,
    });
  }
  async load(m: Manifest) {
    this.two = await run(this.E, m.two);
    this.one = await run(this.E, m.one);
    this.ready = true;
  }
  // f in 0..1 through the run; side >= 0 when a single world is destroyed
  set(f: number, side: number, h: number, crack: number) {
    const r = side < 0 ? this.two : this.one,
      U = this.U,
      x = cl(f) * (r.nf - 1),
      i = Math.min(r.nf - 2, x | 0),
      k = x - i,
      one = side >= 0;
    const L = r.L[i] + (r.L[i + 1] - r.L[i]) * k;
    U.uFld.value = r.fld;
    U.uSurf.value = r.surf;
    U.uTrk.value = r.trk;
    U.uFr.value = x;
    U.uNF.value = r.nf;
    U.uL.value = L / r.R;
    U.uTs.value = r.t[i] + (r.t[i + 1] - r.t[i]) * k;
    U.uOne.value = one ? 1 : 0;
    U.uCrackT.value = crack;
    this.c.forEach((m, j) => {
      m.visible = !one || j === side;
      m.position.x = one ? (j ? h : -h) : 0;
      m.updateMatrixWorld(true);
      m.material.uniforms.uToWorld.value.setFromMatrix4(m.matrixWorld);
    });
    this.sp.position.x = one ? (side ? h : -h) : 0;
    U.uC.value.set(this.sp.position.x, 0, 0);
    this.t = U.uTs.value;
  }
}
