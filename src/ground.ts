import {
  Data3DTexture,
  RGFormat,
  LinearFilter,
  LinearMipmapLinearFilter,
  ClampToEdgeWrapping,
  RepeatWrapping,
  WebGLRenderTarget,
  HalfFloatType,
  Vector3,
  Vector4,
  Matrix3,
  Matrix4,
  Quaternion,
  CanvasTexture,
  NoColorSpace,
  DataTexture,
  ShaderMaterial,
  Mesh,
  PlaneGeometry,
  PerspectiveCamera,
  InstancedBufferGeometry,
  InstancedBufferAttribute,
  AdditiveBlending,
  DoubleSide,
  Scene,
  UnsignedByteType,
} from 'three';
import * as G from './ground.glsl';
import { clamp as cl, mix, ss } from './math';
import type { Texture } from 'three';
import type { Engine } from './engine';
import { take } from './assets';
import type { Manifest } from './assets';
export async function pixels(url: string) {
  const b = await take(url);
  return await createImageBitmap(b, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  }).catch(() => createImageBitmap(b));
}
// Seconds on the ground. The time-lapse ends at contact and the last 100 km pass in real time, at the simulated 24.6 km/s.
export const T_HIT = 5.6,
  G_END = 8.2,
  S_POP = 2.6,
  S_SWAP = 5.5;
/** What is happening to the ground right now. See Ground.story. */
export interface Story {
  t: number;
  gap: number;
  air: number;
  hot: number;
  y: number;
  white: number;
  hush: number;
  roar: number;
  wind: number;
  under: number;
  boom: number;
  heal: number;
  crack: number;
  lamp: [number, number, number];
  ex: number;
  dead: number;
  gain?: number;
}
const V = () => ({ value: null as Texture | null });
const uniforms = ({ S }: Engine) => {
  // shares the renderer, noise and planet maps
  const blk: Texture = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blk.needsUpdate = true;
  const B = () => ({ value: blk as Texture | null });
  const c0 = new Data3DTexture(new Uint8Array(2).fill(110), 1, 1, 1);
  c0.format = RGFormat;
  c0.needsUpdate = true;
  return {
    uTime: S.uTime,
    uNoise: S.uNoise,
    uCloud: { value: c0 as Data3DTexture },
    uK: { value: 0 },
    uQuake: { value: 0 },
    uDust: { value: 0 },
    uBlackout: { value: 0 },
    uFlash: { value: 0 },
    uGlowK: { value: 0 },
    uSun: { value: new Vector3() },
    uPd: { value: new Vector3() },
    uD: { value: 3 },
    tDay: S.tDay,
    tNight: S.tNight,
    tBrc: S.tBrc,
    uPTex: { value: new Matrix3() },
    uExpo: { value: 1 },
    uShine: { value: 0.1 },
    uEc: { value: new Vector3(0, -1, 0) },
    tProbe: V(),
    tPrev: V(),
    uFrame: { value: 0 },
    uBlend: { value: 1 },
    uCover: { value: 0.5 },
    uCity: { value: 1 },
    uInvVP: S.uInvVP,
    uCam: S.uCam,
    tPano: V(),
    tPl: V(),
    tCity: V(),
    cA: B(),
    cE: B(),
    cM: B(),
    cD: B(),
    uSpan: { value: 128 / 57.29578 },
    uPl: { value: new Vector4() },
    uRt: { value: new Vector3() },
    uFw: { value: new Vector3() },
    uStars: { value: 0 },
    uPix: { value: 0.001 },
    uHaze: { value: 0.1 },
    uSea: { value: 1 },
    tBoom: B(),
    uBoom: { value: 0 },
    uBx: { value: 1 },
    uBg: { value: new Vector3(1, 1, 1) },
    uShade: { value: 1 },
    uLamp: { value: new Vector3() },
    uEro: { value: 0 },
    uWind: { value: 0 },
    uUnder: { value: 0 },
    uFa: { value: new Vector4() },
    tFire: B(),
    uFire: { value: 0 },
    uWa: { value: new Vector4() },
  };
};
export class Ground {
  ready = false;
  frame = 0;
  O!: Story;
  U: ReturnType<typeof uniforms>;
  scene = new Scene();
  met: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Last star field position, the frozen interface height, and the horizon. Undefined means start afresh. */
  lk?: number;
  pad?: number;
  wy = 0;
  private bx?: number;
  private odd = false;
  private filmed = false;
  private mProbe: ShaderMaterial;
  private mPano: ShaderMaterial;
  private mPl: ShaderMaterial;
  private mSky: ShaderMaterial;
  private mRiver: ShaderMaterial;
  private mCity: ShaderMaterial;
  private mirror: WebGLRenderTarget;
  /** Passes it takes to refresh the whole sky: two on lighter devices, which do half at a time. */
  private turns: number;
  private mBoom: ShaderMaterial;
  private mFar: ShaderMaterial;
  private mFire: ShaderMaterial;
  private probe: WebGLRenderTarget;
  private pa: WebGLRenderTarget;
  private pb: WebGLRenderTarget;
  private pl: WebGLRenderTarget;
  private pf: WebGLRenderTarget;
  private bs: WebGLRenderTarget;
  private bv: WebGLRenderTarget;
  private bw: WebGLRenderTarget;
  private bc: WebGLRenderTarget;
  private bcam: PerspectiveCamera;
  private rts: WebGLRenderTarget[];
  constructor(private E: Engine) {
    const low = E.low,
      U = (this.U = uniforms(E));
    const m = (fs: string, d: Record<string, number> = {}) =>
      new ShaderMaterial({
        vertexShader: `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}
`,
        fragmentShader: fs,
        uniforms: U,
        defines: d,
        depthTest: false,
        depthWrite: false,
      });
    this.mProbe = m(G.PROBE_FS(G.PLANET));
    this.mPano = m(G.PANO_FS, low ? { CSTEPS: 22, HALF: 1 } : { CSTEPS: 34 });
    this.mPl = m(G.PLPANO_FS);
    this.turns = low ? 2 : 1;
    this.mCity = m(G.GROUND_FS, { CITY: 1 });
    this.mSky = m(G.GROUND_FS);
    this.mRiver = m(G.GROUND_FS, { WS: low ? 5 : 8, RIVER: 1 });
    const rt = (w: number, h: number) =>
      new WebGLRenderTarget(w, h, {
        type: HalfFloatType,
        depthBuffer: false,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
      });
    const w = low ? 640 : 1024,
      h = low ? 288 : 448;
    this.mirror = low ? rt(1536, 192) : rt(2048, 256);
    this.probe = rt(8, 1);
    this.pa = rt(w, h);
    this.pb = rt(w, h);
    this.pl = rt(low ? 512 : 768, low ? 256 : 384);
    const N = low ? 448 : 720,
      sq = (n: number, s: number) =>
        new WebGLRenderTarget(n, n, {
          type: HalfFloatType,
          samples: s,
          depthBuffer: s > 0,
          minFilter: LinearFilter,
          magFilter: LinearFilter,
        });
    this.bs = sq(N, 4);
    this.bv = sq(N >> 1, 0);
    this.bw = sq(N >> 1, 0);
    this.bc = sq(N, 0);
    this.bcam = new PerspectiveCamera(60, 1, 0.02, 90);
    this.bcam.matrixAutoUpdate = false;
    U.tBoom.value = this.bc.texture;
    this.mBoom = new ShaderMaterial({
      vertexShader: `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}
`,
      fragmentShader: G.BOOM_FS,
      uniforms: { tS: V(), tV: V(), uFade: { value: 1 } },
      depthTest: false,
      depthWrite: false,
    });
    this.mFar = m(G.FAR_FS);
    this.mFire = m(G.FALL_FS, { FS: low ? 15 : 20 });
    this.pf = rt(2, 2);
    this.rts = [
      this.mirror,
      this.probe,
      this.pa,
      this.pb,
      this.pl,
      this.bs,
      this.bv,
      this.bw,
      this.bc,
      this.pf,
    ];
    const q = new PlaneGeometry(1, 2);
    q.translate(0.5, 0, 0);
    const n = 26,
      g = new InstancedBufferGeometry(),
      a = new Float32Array(n * 4);
    let s = 5;
    for (let i = 0; i < a.length; i++) {
      s = (s * 16807) % 2147483647;
      a[i] = s / 2147483647;
    }
    g.setAttribute('position', q.attributes.position);
    g.setIndex(q.index);
    g.setAttribute('aS', new InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    this.met = new Mesh(
      g,
      new ShaderMaterial({
        vertexShader: G.BOLIDE_VS,
        fragmentShader: G.BOLIDE_FS,
        uniforms: U,
        blending: AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    this.met.frustumCulled = false;
    this.scene.add(this.met);
  }
  async load(m: Manifest) {
    const E = this.E,
      low = E.low,
      tex = async (u: string, near = false) => {
        const b = await pixels(u),
          max = Math.min(low ? 4096 : 8192, E.r.capabilities.maxTextureSize),
          w = Math.min(b.width, max),
          c = document.createElement('canvas');
        c.width = w;
        c.height = Math.round((b.height * w) / b.width);
        const x = c.getContext('2d')!;
        x.imageSmoothingQuality = 'high';
        x.drawImage(b, 0, 0, c.width, c.height);
        const t = new CanvasTexture(c);
        t.colorSpace = NoColorSpace;
        t.wrapS = t.wrapT = ClampToEdgeWrapping;
        t.minFilter = near ? LinearFilter : LinearMipmapLinearFilter;
        t.generateMipmaps = !near;
        t.anisotropy = 4;
        await E.upload(t);
        return t;
      };
    // one at a time: this runs while the visitor is watching Orbit
    const a = await tex(m.cA),
      e = await tex(m.cE),
      k = await tex(m.cM),
      d = await tex(m.cD),
      n = await pixels(m.cloud);
    const N = 96,
      c = document.createElement('canvas');
    c.width = n.width;
    c.height = n.height;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(n, 0, 0);
    const p = x.getImageData(0, 0, c.width, c.height).data,
      o = new Uint8Array(N * N * N * 2),
      W = N * 12,
      H = N * 8;
    for (let z = 0, i = 0; z < N; z++)
      for (let y = 0; y < N; y++) {
        let r = ((((z / 12) | 0) * N + y) * W + (z % 12) * N) * 4;
        for (let q = 0; q < N; q++, r += 4) {
          o[i++] = p[r];
          o[i++] = p[r + H * W * 4];
        }
      }
    if (!E.alive) return;
    const t = new Data3DTexture(o, N, N, N);
    t.format = RGFormat;
    t.type = UnsignedByteType;
    t.minFilter = t.magFilter = LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    await E.upload(t);
    this.U.cA.value = a;
    this.U.cE.value = e;
    this.U.cM.value = k;
    this.U.cD.value = d;
    this.U.uCloud.value = t;
    this.ready = true;
    this.frame = 0;
  }
  /** Every full-screen shader the ground uses, so they can be prepared ahead of time. */
  get shaders() {
    return [
      this.mProbe,
      this.mPano,
      this.mPl,
      this.mCity,
      this.mSky,
      this.mRiver,
      this.mBoom,
      this.mFar,
      this.mFire,
    ];
  }
  // Everything that happens to the ground in the last seconds, as plain numbers.
  story(): Story {
    const E = this.E,
      live = E.mode === 'live',
      s = E.s,
      t = E.u > 0.6 && live ? E.tc : -1,
      o: Story = {
        t,
        gap: 0,
        air: 0,
        hot: 0,
        y: -1,
        white: 0,
        hush: 0,
        roar: 0,
        wind: 0,
        under: 0,
        boom: 0,
        heal: 0,
        crack: 0,
        lamp: [0, 0, 0],
        ex: 0,
        dead: 0,
      };
    if (t >= 0) {
      // the other Earth comes down
      const a = 1.6,
        p = cl(t / a),
        g0 = 732,
        g1 = 100,
        m0 = -520 * a,
        m1 = -25 * a,
        p2 = p * p,
        p3 = p2 * p;
      o.gap =
        t < a
          ? (2 * p3 - 3 * p2 + 1) * g0 +
            (p3 - 2 * p2 + p) * m0 +
            (3 * p2 - 2 * p3) * g1 +
            (p3 - p2) * m1
          : Math.max(0.4, 100 * (1 - (t - a) / (T_HIT - a)));
      o.air = ss(120, 22, o.gap);
      o.hot = 0.62 + 0.33 * ss(100, 45, o.gap) + 0.75 * ss(48, 4, o.gap);
      o.wind = ss(60, 8, o.gap);
      o.roar = ss(0.2, T_HIT, t);
      o.y = (t - T_HIT) * 0.72;
      o.dead = ss(0, 0.8, t);
      const l = o.air * (0.06 + 0.16 * ss(50, 0, o.gap));
      o.lamp = [l, l * (0.32 + 0.4 * ss(40, 0, o.gap)), l * (0.1 + 0.42 * ss(30, 0, o.gap))];
      o.ex = -1.15 * ss(75, 6, o.gap);
    } else if (!live && E.mode === 'ours') {
      // our own crust lets go; the page goes white and Orbit takes over at S_SWAP
      o.under = ss(0.1, S_POP, s);
      o.y = (s - S_POP) * 0.6;
      o.dead = ss(0, 1.3, s);
      o.roar = ss(0, 2.2, s);
      o.wind = 0.5 * ss(1.6, 2.6, s);
      const l = 0.16 * o.under ** 2;
      o.lamp = [l, l * 0.36, l * 0.12];
    } else if (!live) {
      // the other one goes, seen from here
      const f = s - S_POP;
      o.crack = ss(0, S_POP, s);
      o.boom = ss(S_POP - 0.02, S_POP + 0.22, s);
      o.dead = 0;
      const l = f > 0 ? 1.5 * Math.exp(-f * 1.5) + 0.34 * Math.exp(-f * 0.34) : 0.05 * o.crack,
        c = cl(Math.exp(-f * 0.9)) * (f > 0 ? 1 : 0);
      o.lamp = [l, l * mix(0.42, 0.95, c), l * mix(0.16, 0.92, c)];
      o.white = f > -0.1 ? 0.62 * Math.exp(-Math.pow((f - 0.16) / 0.26, 2)) : 0;
      o.heal = ss(7.2, 13.6, s);
      o.gain = f > 0 ? 0.1 + 0.9 * Math.exp(-f * 1.3) : 1;
      o.ex = -0.9 * Math.exp(-Math.max(f, 0) * 0.55) * (f > 0 ? 1 : 0);
    }
    if (o.y >= 0 && !o.boom) {
      const y = o.y;
      o.white = Math.max(o.white, ss(0.62, 1.25, y));
      o.hush = ss(1.0, 1.35, y);
      const l = 0.22 + 0.5 * ss(0.1, 0.6, y) + 3.5 * ss(0.6, 1.1, y);
      o.lamp = [l, l * mix(0.5, 0.85, ss(0.5, 1, y)), l * mix(0.24, 0.7, ss(0.5, 1, y))];
      o.wind = 1;
      o.roar = 1;
    }
    return o;
  }
  update(k0: number, h: number) {
    const O = (this.O = this.story()),
      hz = O.heal,
      k = k0 * (1 - hz) + Math.min(k0, 0.3) * hz;
    const E = this.E,
      U = this.U,
      c = E.gcam,
      por = E.portrait,
      t = E.time,
      calm = E.mode === 'live' && O.t < 0;
    if (calm || this.pad === undefined) this.pad = E.pad;
    const D2 = Math.PI / 180;
    c.fov = por ? 70 : 58;
    c.aspect = E.w / E.h;
    const tv = Math.tan((c.fov * D2) / 2),
      hh = Math.atan(tv * c.aspect),
      lim = Math.max(0.04, Math.min(0.5, 1.1 - hh));
    E.tYaw = cl(E.tYaw, -lim, lim);
    E.tPitch = cl(E.tPitch, -0.16, 0.5);
    const z = cl(E.zoom, 0.45, 1);
    c.fov = (2 * Math.atan(tv * z)) / D2;
    const rum = E.still
        ? 0
        : ss(0.82, 1, k0) * 0.0035 * (1 - hz) +
          0.006 * ss(1.4, T_HIT, O.t) +
          0.007 * O.under +
          0.016 * (O.y >= 0 ? Math.exp(-O.y * 1.2) : 0) +
          (O.boom ? 0.009 * Math.exp(-Math.max(0, E.s - S_POP - 0.2) * 1.1) : 0),
      sw = E.still ? 0 : 1;
    const base = por
      ? cl((this.pad ?? 0.36) + 0.075, 0.3, 0.52)
      : cl((this.pad ?? 0.26) + 0.05, 0.2, 0.42);
    this.wy = base - E.pitch * 0.55 * 1 + Math.sin(t * 33) * rum + Math.sin(t * 0.31) * 0.0012 * sw;
    c.position.set(0, 9, 0);
    c.rotation.set(
      0,
      E.yaw + (por ? -0.02 : 0) + Math.sin(t * 27) * rum + Math.sin(t * 0.23) * 0.0012 * sw,
      0,
    );
    c.near = 0.1;
    c.far = 500;
    c.setViewOffset(E.W, E.H, 0, -(0.5 - this.wy) * E.H, E.W, E.H);
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    U.uCam.value.copy(c.position);
    U.uInvVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
    U.uPix.value = (2 * tv * z) / E.H;
    // eight hours pass: the sun sets and swings under us, the other Earth swells and slides into our shadow
    const D = O.t >= 0 ? 1 + O.gap / 6371 : 1.0 + (2 * h - 2) * 1 + 0.115;
    const ar = Math.asin(1 / D),
      pa = mix(mix(por ? 0.52 : 0.56, por ? 1.05 : 1.12, ss(0.15, 1, k0)), 1.5, ss(0, 3.4, O.t)),
      pz = (por ? 0.02 : 0.1) * (1 - k0);
    U.uD.value = D;
    U.uPd.value.set(Math.sin(pz) * Math.cos(pa), Math.sin(pa), -Math.cos(pz) * Math.cos(pa));
    {
      const alt = (0.9 - 60 * Math.min(k0, 0.3)) * D2,
        az = -58 * D2;
      U.uSun.value.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
      const e = ss(0.15, 0.46, k0);
      U.uSun.value.lerp(U.uPd.value.clone().multiplyScalar(-1), e * 0.985).normalize();
      U.uEc.value
        .set(0, -1, 0)
        .lerp(U.uPd.value.clone().multiplyScalar(-1), ss(0.2, 0.46, k0))
        .normalize();
      // with nothing left in the way, morning comes
      const dn = hz * ss(0.1, 0.16, k0);
      if (dn > 0) {
        const al = mix(-19, -3.7, ss(0.15, 1, hz)) * D2,
          a2 = 0.42;
        U.uSun.value
          .lerp(
            new Vector3(Math.sin(a2) * Math.cos(al), Math.sin(al), -Math.cos(a2) * Math.cos(al)),
            ss(0, 0.25, dn),
          )
          .normalize();
      }
    }
    {
      const ry = c.rotation.y,
        P = U.uPd.value,
        F = U.uFw.value.set(-Math.sin(ry), 0, -Math.cos(ry)),
        X = U.uRt.value.set(Math.cos(ry), 0, -Math.sin(ry)),
        az = P.dot(X) / P.dot(F),
        f = (por ? mix(0.82, 1, ss(0.12, 0.45, k0)) : 1) / Math.cos(Math.min(pa, 0.8)),
        r = 2 * f * Math.tan(ar / 2);
      U.uPl.value.set(az, Math.tan(pa - ar) * Math.hypot(1, az) + r, f, r);
    }
    const loc = new Quaternion().setFromUnitVectors(
        U.uPd.value.clone().negate(),
        new Vector3(1, 0, 0),
      ),
      q = new Quaternion()
        .setFromAxisAngle(new Vector3(0, 1, 0), 2.55 + t * 0.0025)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.55))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.5))
        .multiply(loc);
    U.uPTex.value.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(q));
    U.uK.value = k;
    U.uDust.value = 0.1 + 0.4 * ss(0.22, 0.55, k) + 0.5 * ss(0.6, 1, k);
    U.uBlackout.value = Math.max(ss(0.58, 0.93, k0) * (1 - ss(0.25, 0.95, hz)), O.dead);
    U.uCity.value = ss(0.0, 0.08, k) * (1 - U.uBlackout.value);
    U.uGlowK.value = Math.max(ss(0.8, 1, k0) * (1 - hz), O.crack);
    U.uShine.value = mix(0.055, 0.004, ss(0, 0.35, k)) + 0.006 * ss(0.6, 1, k);
    U.uCover.value = mix(0.47, 0.6, ss(0.2, 0.8, k));
    U.uStars.value = 1;
    U.uHaze.value = mix(0.075, 0.1, ss(0.15, 0.5, k)) + 0.09 * ss(0.6, 1, k);
    U.uSea.value = (1 + 1.3 * ss(0.6, 1, k)) * (1 - 0.78 * O.wind);
    {
      const X = Math.exp(this.expo(k0, hz, O)),
        L = O.lamp,
        wy = Math.max(0, O.y);
      U.uLamp.value.set(L[0] / X, L[1] / X, L[2] / X);
      U.uFa.value.set(Math.max(O.gap, 7), O.air, O.hot, mix(46, 15, ss(0, 40, 40 - O.gap)));
      U.uWa.value.set(
        O.y >= 0 && !O.boom ? 0.035 + 0.16 * wy + 1.15 * wy * wy : 0,
        1.0 + 1.1 * wy + 5 * ss(0.65, 1.1, wy),
        0,
        0,
      );
      U.uEro.value = !O.boom ? ss(0.22, 1.05, wy) : 0;
      U.uWind.value = O.wind;
      U.uUnder.value = O.under;
      U.uFire.value = O.air > 0.001 || (O.y >= 0 && !O.boom) ? 1 : 0;
      U.uBoom.value = O.boom;
      {
        const g = O.gain ?? 1;
        U.uBg.value.set(mix(0.92, 1, g), mix(0.44, 1, g), mix(0.17, 1, g));
      }
      U.uShade.value = O.t >= 0 ? 1 - ss(560, 85, O.gap) : 1;
    }
    const f =
      Math.pow(Math.max(0, Math.sin(t * 1.7) * Math.sin(t * 2.9 + 1) * Math.sin(t * 0.73)), 6) *
      8 *
      ss(0.45, 0.8, k);
    U.uFlash.value = E.still || hz > 0.3 ? 0 : Math.min(f, 1.2) * 0.1;
    // the eye adapts as daylight goes
    U.uExpo.value = Math.exp(this.expo(k0, hz, O));
    return { D, ar };
  }
  expo(k: number, hz: number, O: Story) {
    return mix(this.curve(k), k > 0.12 ? 1.3 : this.curve(k), hz) + O.ex;
  }
  curve(k: number) {
    const P = [
      [0, 0.1],
      [0.035, 0.65],
      [0.07, 1.25],
      [0.12, 1.6],
      [0.17, 1.45],
      [0.24, 0.85],
      [0.33, 0.75],
      [0.41, 1.9],
      [0.5, 2.7],
      [0.7, 2.6],
      [0.88, 2.2],
      [1, 1.55],
    ];
    for (let i = 1; i < P.length; i++)
      if (k <= P[i][0]) {
        const a = P[i - 1],
          b = P[i];
        return mix(a[1], b[1], (k - a[0]) / (b[0] - a[0]));
      }
    return P[P.length - 1][1];
  }
  // the dying world, filmed from where we stand: same simulation as Orbit, looking straight at it
  film() {
    this.odd = !this.odd;
    if (this.filmed && this.odd && !this.E.manual) return; // it swells slowly: every other frame is plenty
    const E = this.E,
      I = E.I,
      U = this.U,
      S = E.S,
      c = this.bcam,
      sd = 1,
      r = E.r;
    if (!I.ready) {
      U.uBoom.value = 0;
      return;
    }
    const h = S.uH.value,
      D = U.uD.value,
      L = I.U.uL.value * 1.18,
      bx = cl(L < D * 0.93 ? Math.tan(Math.asin(L / D)) * 1.12 : 2.6, 0.1, 2.6);
    U.uBx.value = this.bx =
      this.bx === undefined || E.manual || this.O.boom < 1 ? bx : mix(this.bx, bx, 0.2);
    const f = new Vector3(sd, 0, 0),
      rt = new Vector3(0, 0, sd),
      up = new Vector3(0, 1, 0),
      M = new Matrix4().makeBasis(rt, up, f.clone().negate()).setPosition(sd * (h - D), 0, 0);
    c.matrix.multiplyMatrices(E.world.matrixWorld, M);
    c.matrixWorld.copy(c.matrix);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.matrixWorldNeedsUpdate = false;
    c.fov = 2 * Math.atan(U.uBx.value) * 57.29578;
    c.aspect = 1;
    c.updateProjectionMatrix();
    const keep = [S.uCam.value.clone(), S.uInvVP.value.clone()] as const,
      vis = E.world.children.map((o) => o.visible);
    E.world.children.forEach((o) => {
      o.visible = o === I.g;
    });
    S.uCam.value.setFromMatrixPosition(c.matrixWorld);
    S.uInvVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
    I.U.uPx.value = this.bs.height * 0.5;
    r.setRenderTarget(this.bs);
    r.clear();
    E.pass(this.mFar, this.bs);
    r.render(E.scene, c);
    const n = E.manual ? 6 : 1;
    I.U.tDepth.value = this.bs.texture;
    const jt = E.still ? 0 : (E.time * 7.13) % 1;
    for (let i = 0; i < n; i++) {
      I.U.uJit.value = (jt + i * 0.618) % 1;
      I.U.uMix.value = E.manual ? 1 / (i + 1) : this.filmed ? 0.5 : 1;
      I.U.tPrev.value = this.bw.texture;
      E.pass(I.fire, this.bv);
      [this.bv, this.bw] = [this.bw, this.bv];
    }
    this.filmed = true;
    I.U.tPrev.value = I.U.tDepth.value = null;
    const m = this.mBoom.uniforms;
    m.tS.value = this.bs.texture;
    m.tV.value = this.bw.texture;
    m.uFade.value = I.U.uFade.value;
    E.pass(this.mBoom, this.bc);
    E.world.children.forEach((o, i) => {
      o.visible = vis[i];
    });
    S.uCam.value.copy(keep[0]);
    S.uInvVP.value.copy(keep[1]);
  }
  draw(out: WebGLRenderTarget) {
    // sky first (accumulating over frames), then one full-resolution pass
    const E = this.E,
      U = this.U,
      k = U.uK.value,
      jump = this.lk === undefined || Math.abs(k - this.lk) > 0.02 || this.frame < 2 || E.manual;
    this.lk = k;
    U.tBoom.value = null;
    if (U.uBoom.value > 0) this.film();
    else this.filmed = false;
    U.tBoom.value = this.bc.texture;
    E.pass(this.mProbe, this.probe);
    U.tProbe.value = this.probe.texture;
    const n = jump && !E.rehearsing ? (E.manual ? 14 : 5) * this.turns : 1;
    U.tPl.value = null;
    E.pass(this.mPl, this.pl);
    U.tPl.value = this.pl.texture;
    for (let i = 0; i < n; i++) {
      this.frame++;
      U.uFrame.value = this.frame % 64;
      U.uBlend.value = jump ? 1 / (Math.floor(i / this.turns) + 1) : 1 - 0.9 ** this.turns;
      U.tPrev.value = this.pb.texture;
      U.tPano.value = null;
      E.pass(this.mPano, this.pa);
      [this.pa, this.pb] = [this.pb, this.pa];
    }
    U.tPrev.value = null;
    U.tPano.value = this.pb.texture;
    if (U.uFire.value) {
      const w = Math.round(E.W / 2.4),
        h = Math.round(E.H / 2.4);
      if (this.pf.width !== w || this.pf.height !== h) this.pf.setSize(w, h);
      U.tFire.value = null;
      E.pass(this.mFire, this.pf);
      U.tFire.value = this.pf.texture;
    }
    U.tCity.value = null;
    E.pass(this.mCity, this.mirror);
    U.tCity.value = this.mirror.texture;
    // the horizon is level, so each part gets its own rows; they overlap a little, and each skips
    // the pixels that are not its own
    const row = Math.round(cl(this.wy) * out.height),
      over = 4 + Math.ceil(0.002 / U.uPix.value);
    const part = (mat: ShaderMaterial, from: number, to: number) => {
      from = Math.max(0, from);
      to = Math.min(out.height, to);
      if (to <= from) return;
      out.scissor.set(0, from, out.width, to - from);
      E.pass(mat, out);
    };
    out.scissorTest = true;
    part(this.mSky, row - over, out.height);
    part(this.mRiver, 0, row + over);
    out.scissorTest = false;
    if (E.mode === 'live' && this.O.t < 0.6) {
      E.r.setRenderTarget(out);
      E.r.render(this.scene, E.gcam);
    }
  }
  dispose() {
    this.rts.forEach((t) => t.dispose());
  }
}
