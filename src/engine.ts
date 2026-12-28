import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  OrthographicCamera,
  Mesh,
  Points,
  PlaneGeometry,
  SphereGeometry,
  BufferGeometry,
  BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferGeometry,
  InstancedBufferAttribute,
  ShaderMaterial,
  WebGLRenderTarget,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  ClampToEdgeWrapping,
  Data3DTexture,
  RedFormat,
  CanvasTexture,
  DataTexture,
  SRGBColorSpace,
  NoColorSpace,
  LinearSRGBColorSpace,
  NoToneMapping,
  Vector2,
  Vector3,
  Matrix3,
  Matrix4,
  Quaternion,
  Group,
  BackSide,
  DoubleSide,
  AdditiveBlending,
} from 'three';
import type { Object3D, Texture, ShaderMaterialParameters } from 'three';
import * as G from './glsl';
import { Sound } from './sound';
import { Ground, T_HIT, G_END, S_POP, S_SWAP } from './ground';
import { Impact } from './impact';
import { clamp, mix, ss, damp } from './math';
import { file, later, take } from './assets';
import type { Manifest } from './assets';

export const U_CONTACT = 0.6; // where contact sits on the 0..1 scrubber
const U_WAIT = U_CONTACT * 0.985; // where the clock waits if the collision has not arrived yet
const T_COUNT = 42; // seconds to play eight hours
const T_CRASH = 24; // seconds to play the collision
const T_SAC = 15;
const H0 = 2.45;
const R_KM = 6371;

export type View = 'space' | 'gap' | 'ground';
export type World = 'ours' | 'theirs';
/** Live, or the world that is being ended. */
export type Mode = 'live' | World;
/** A point on the screen, each part from 0 to 1 and measured from the top left. */
export type Spot = [number, number];
/** What the interface is told about the scene, on every frame and on every change. */
export interface Info {
  u: number;
  k: number;
  sec: number;
  tc: number;
  post: boolean;
  mode: Mode;
  s: number;
  done: boolean;
  playing: boolean;
  view: View;
  km: number;
  portrait: boolean;
  la?: Spot;
  lb?: Spot;
  black: number;
  canGround: boolean;
  hush: number;
  roar: number;
  blind: boolean;
  /** What was asked for but has not arrived yet. `contact` means the clock itself is waiting. */
  waits: '' | 'ground' | World | 'contact';
}
export interface Options {
  /** Draw only when told to. For the test scripts. */
  manual?: boolean;
  low?: boolean;
  preserve?: boolean;
  u?: number;
  onFrame?: (i: Info) => void;
  onState?: (i: Info) => void;
  onLost?: () => void;
  onGrab?: (on: boolean) => void;
}
type Uniforms = Record<string, { value: any }>;
type Shaded<G extends BufferGeometry = BufferGeometry> = Mesh<G, ShaderMaterial>;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise3D(n = 48) {
  // tileable value noise, two octaves, baked once
  const r = rng(7),
    L = 12,
    g = new Float32Array(L * L * L).map(() => r()),
    g2 = new Float32Array(24 ** 3).map(() => r());
  const f = (g: Float32Array, L: number, x: number, y: number, z: number) => {
    const s = L / n;
    x *= s;
    y *= s;
    z *= s;
    const i = x | 0,
      j = y | 0,
      k = z | 0;
    let u = x - i,
      v = y - j,
      w = z - k;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    w = w * w * (3 - 2 * w);
    const q = (a: number, b: number, c: number) => g[(a % L) + (b % L) * L + (c % L) * L * L];
    return mix(
      mix(mix(q(i, j, k), q(i + 1, j, k), u), mix(q(i, j + 1, k), q(i + 1, j + 1, k), u), v),
      mix(
        mix(q(i, j, k + 1), q(i + 1, j, k + 1), u),
        mix(q(i, j + 1, k + 1), q(i + 1, j + 1, k + 1), u),
        v,
      ),
      w,
    );
  };
  const d = new Uint8Array(n ** 3);
  let o = 0;
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        d[o++] = 255 * clamp(f(g, L, x, y, z) * 0.68 + f(g2, 24, x, y, z) * 0.32);
  const t = new Data3DTexture(d, n, n, n);
  t.format = RedFormat;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

type P3 = [number, number, number];
function plates(detail: number) {
  // A sphere cut into jagged crust plates with real thickness; whole until told otherwise.
  const r = rng(41),
    src = new IcosahedronGeometry(1, detail).attributes.position.array,
    nT = src.length / 9;
  const seeds: P3[] = [];
  while (seeds.length < 110) {
    const z = r() * 2 - 1,
      a = r() * 6.2832,
      s = Math.sqrt(1 - z * z),
      v: P3 = [z, s * Math.cos(a), s * Math.sin(a)];
    if (r() < 0.35 + 0.65 * Math.max(0, v[0])) seeds.push(v);
  }
  const wob = (x: number, y: number, z: number): P3 => [
    x + 0.1 * Math.sin(y * 7.1 + z * 3.3) + 0.05 * Math.sin(z * 17 + x * 9),
    y + 0.1 * Math.sin(z * 6.3 + x * 4.1) + 0.05 * Math.sin(x * 19 + y * 8),
    z + 0.1 * Math.sin(x * 6.7 + y * 3.7) + 0.05 * Math.sin(y * 18 + z * 7),
  ];
  const near = (x: number, y: number, z: number): [number, number] => {
    const w = wob(x, y, z);
    let a = 9,
      b = 9,
      id = 0;
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i],
        d = (w[0] - s[0]) ** 2 + (w[1] - s[1]) ** 2 + (w[2] - s[2]) ** 2;
      if (d < a) {
        b = a;
        a = d;
        id = i;
      } else if (d < b) b = d;
    }
    return [id, Math.sqrt(b) - Math.sqrt(a)];
  };
  const ids = new Uint16Array(nT),
    cen = seeds.map((): P3 => [0, 0, 0]),
    eCache = new Map<string, number>(),
    key = (i: number) =>
      Math.round(src[i] * 4096) +
      ',' +
      Math.round(src[i + 1] * 4096) +
      ',' +
      Math.round(src[i + 2] * 4096);
  const keys = new Array<string>(nT * 3),
    eD = new Float32Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const o = t * 9,
      c = [0, 1, 2].map((k) => (src[o + k] + src[o + 3 + k] + src[o + 6 + k]) / 3) as P3,
      id = (ids[t] = near(...c)[0]);
    for (let k = 0; k < 3; k++) cen[id][k] += c[k];
    for (let v = 0; v < 3; v++) {
      const i = o + v * 3,
        ky = (keys[t * 3 + v] = key(i));
      let e = eCache.get(ky);
      if (e === undefined) {
        e = near(src[i], src[i + 1], src[i + 2])[1];
        eCache.set(ky, e);
      }
      eD[t * 3 + v] = e;
    }
  }
  cen.forEach((c) => {
    const l = Math.hypot(...c) || 1;
    c[0] /= l;
    c[1] /= l;
    c[2] /= l;
  });
  const P: number[] = [],
    C: number[] = [],
    D: number[] = [],
    E: number[] = [];
  const put = (i: number, id: number, d: number, e: number) => {
    P.push(src[i], src[i + 1], src[i + 2]);
    C.push(...cen[id]);
    D.push(d);
    E.push(e);
  };
  const edges = new Map<string, number | [number, number]>();
  for (let t = 0; t < nT; t++) {
    const o = t * 9,
      id = ids[t];
    for (let v = 0; v < 3; v++) put(o + v * 3, id, 0, eD[t * 3 + v]);
    for (const v of [0, 2, 1]) put(o + v * 3, id, 1, eD[t * 3 + v]);
    for (let v = 0; v < 3; v++) {
      const a = keys[t * 3 + v],
        b = keys[t * 3 + ((v + 1) % 3)],
        k = a < b ? a + '|' + b : b + '|' + a,
        q = edges.get(k);
      if (q === undefined) edges.set(k, t * 3 + v);
      else edges.set(k, [q as number, t * 3 + v]);
    }
  }
  for (const q of edges.values()) {
    if (!Array.isArray(q)) continue;
    const ta = (q[0] / 3) | 0,
      tb = (q[1] / 3) | 0;
    if (ids[ta] === ids[tb]) continue;
    for (const h of q) {
      const t = (h / 3) | 0,
        v = h % 3,
        a = t * 9 + v * 3,
        b = t * 9 + ((v + 1) % 3) * 3,
        id = ids[t];
      put(a, id, 0.021, 0);
      put(a, id, 1, 0);
      put(b, id, 0.021, 0);
      put(b, id, 0.021, 0);
      put(a, id, 1, 0);
      put(b, id, 1, 0);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('aC', new BufferAttribute(new Float32Array(C), 3));
  g.setAttribute('aDepth', new BufferAttribute(new Float32Array(D), 1));
  g.setAttribute('aEdge', new BufferAttribute(new Float32Array(E), 1));
  return g;
}

async function loadTexture(
  url: string,
  maxW: number,
  srgb: boolean,
  aniso: number,
): Promise<Texture> {
  let img: ImageBitmap | HTMLImageElement;
  try {
    const b = await take(url);
    img = await createImageBitmap(b);
  } catch {
    img = await new Promise<HTMLImageElement>((ok, no) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => ok(i);
      i.onerror = no;
      i.src = url;
    });
  }
  const w = Math.min(maxW, img.width),
    c = document.createElement('canvas');
  c.width = w;
  c.height = w / 2;
  const x = c.getContext('2d')!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, w, w / 2);
  if ('close' in img) img.close();
  const t = new CanvasTexture(c);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.wrapS = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.onUpdate = () => {
    c.width = c.height = 1;
    t.onUpdate = () => {};
  };
  return t;
}

const dot = (c: number[], srgb = false): Texture => {
  const t = new DataTexture(new Uint8Array(c), 1, 1);
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};
/** Uniforms every material shares. */
const shared = () => ({
  uNoise: { value: noise3D() },
  uTime: { value: 0 },
  uSun: { value: new Vector3() },
  uGlowPos: { value: new Vector3() },
  uGlowCol: { value: new Vector3(1, 0.46, 0.34) },
  uGlow: { value: 0 },
  uRed: { value: 0 },
  uCool: { value: 1 },
  uTc: { value: 0 },
  uH: { value: H0 },
  uSq: { value: 0 },
  uTide: { value: 0 },
  tDay: { value: dot([18, 34, 62, 255], true) },
  tNight: { value: dot([0, 0, 0, 255], true) },
  tBrc: { value: dot([128, 60, 0, 255]) },
  uAxis: { value: new Matrix3() },
  uCam: { value: new Vector3() },
  uInvVP: { value: new Matrix4() },
});
/** Uniforms each world has of its own. */
const planetUniforms = (i: number) => ({
  uTex: { value: new Matrix3() },
  uToWorld: { value: new Matrix3() },
  uAtm: { value: i ? new Vector3(1.0, 0.44, 0.4) : new Vector3(0.3, 0.62, 1.25) },
  uTheirs: { value: i },
  uClock: { value: 0 },
  uPlane: { value: 1 },
  uDark: { value: 0 },
  uCloud: { value: 0 },
  uHaze: { value: 0 },
  uHazeCol: { value: new Vector3() },
  uCrackV: { value: 0 },
  uScale: { value: 1 },
  uHot: { value: 1 },
  uFade: { value: 1 },
  uH: { value: H0 },
  uSq: { value: 0 },
});
interface Planet {
  g: Group;
  u: ReturnType<typeof planetUniforms>;
  m: Shaded;
  core: Shaded;
  at: Shaded;
}

/** Taller than wide, so the universes meet across the middle. */
const upright = (w: number, h: number) => w / h < 0.86;
/** Shares of the height kept clear above and below the planets. */
const edges = (h: number, portrait: boolean, pad: number) =>
  portrait
    ? [clamp(70 / h, 0.06, 0.16), clamp(pad, 0.08, 0.52) + 24 / h]
    : [clamp(62 / h, 0.06, 0.2), clamp(pad, 0.08, 0.52)];
/** How far down the page the two universes meet, from 0 to 1. The title needs it before there is an engine. */
export function seamY(w: number, h: number, pad: number) {
  const [top, bottom] = edges(h, upright(w, h), pad);
  return 0.5 - (bottom - top) / 2;
}

export class Engine {
  readonly r: WebGLRenderer;
  readonly sound = new Sound();
  readonly low: boolean;
  readonly manual: boolean;
  /** Pixel ratio now, its ceiling, and the value it was cut to if the device could not keep up. */
  pr: number;
  readonly maxPR: number;
  cap?: number;
  /** Timeline (0 to 1), mode, seconds of an ending, and speed. */
  u: number;
  mode: Mode = 'live';
  s = 0;
  playing = false;
  view: View = 'space';
  time = 0;
  rate = 1;
  /** Share of the screen height covered by the bottom controls. The interface keeps this current. */
  pad?: number;
  yaw = 0;
  tYaw = 0;
  pitch = 0;
  tPitch = 0;
  zoom = 1;
  tZoom = 1;
  black = 0;
  still: boolean;
  portrait = false;
  /** Canvas size on the page (w, h) and in pixels drawn (W, H). */
  w = 0;
  h = 0;
  W = 0;
  H = 0;
  alive = true;
  lost = false;
  /** Nothing is drawn until both worlds have arrived: the page hides the picture until then, and drawing it slows loading badly on small graphics chips. */
  loading: boolean;
  /** The city and the blasts have arrived too. Until then the clock stops short of contact, and going to the ground or ending a world waits. */
  complete = false;
  /** The city and the blasts are being unpacked, so slow frames say nothing about this device. */
  private busy = false;
  /** Drawing a hidden frame only to prepare it, so once is enough for anything that builds up over frames. */
  rehearsing = false;
  private next?: { what: 'ground' | World; run: () => void };
  S = shared();
  world!: Group;
  scene!: Scene;
  cam!: PerspectiveCamera;
  gcam!: PerspectiveCamera;
  p!: Planet[];
  G!: Ground;
  I!: Impact;
  mFinal!: ShaderMaterial;
  private cutW = 0;
  private fromGround = false;
  private dist?: number;
  private fov?: number;
  private tgt?: Vector3;
  private bot?: number;
  private la?: Spot;
  private lb?: Spot;
  private imOn = false;
  private volOn = false;
  private lf?: number;
  private pts = new Map<number, Spot>();
  private offs: (() => void)[] = [];
  private raf = 0;
  private last: number;
  private ft = 16;
  private n = 0;
  private vis = true;
  private ro!: ResizeObserver;
  private io!: IntersectionObserver;
  private fsScene!: Scene;
  private fsCam!: OrthographicCamera;
  private fsMesh!: Mesh;
  private sky!: ShaderMaterial;
  private vol!: ShaderMaterial;
  private seam!: Shaded;
  private rocks!: Shaded;
  private sparks!: Points<BufferGeometry, ShaderMaterial>;
  private mDown!: ShaderMaterial;
  private mUp!: ShaderMaterial;
  private mRay!: ShaderMaterial;
  private mPre!: ShaderMaterial;
  private blank = dot([0, 0, 0, 255]);
  private rts: WebGLRenderTarget[] = [];
  private rs!: WebGLRenderTarget;
  private rv!: WebGLRenderTarget;
  private rw!: WebGLRenderTarget;
  private rp!: WebGLRenderTarget;
  private rg!: WebGLRenderTarget;
  private rr!: WebGLRenderTarget;
  private dn: WebGLRenderTarget[] = [];
  private up: WebGLRenderTarget[] = [];
  constructor(
    readonly canvas: HTMLCanvasElement,
    private o: Options = {},
  ) {
    this.manual = !!o.manual;
    this.loading = !o.manual;
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.low = o.low ?? (coarse || (navigator.hardwareConcurrency || 8) <= 4);
    const R = (this.r = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: !!o.preserve,
    }));
    R.outputColorSpace = LinearSRGBColorSpace;
    R.toneMapping = NoToneMapping;
    R.autoClear = false;
    this.maxPR = Math.min(devicePixelRatio || 1, this.low ? 2.25 : 2);
    this.pr = Math.min(this.maxPR, this.low ? 2 : 1.75);
    this.u = o.u ?? 0.3;
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.build();
    this.bind();
    this.resize();
    this.apply(0);
    this.loop = this.loop.bind(this);
    this.last = performance.now();
    if (!o.manual) this.raf = requestAnimationFrame(this.loop);
  }

  build() {
    const low = this.low,
      S = this.S;
    const mat = (vs: string, fs: string, u: Uniforms = {}, p: ShaderMaterialParameters = {}) => {
      const { defines, ...q } = p;
      return new ShaderMaterial({
        vertexShader: vs,
        fragmentShader: fs,
        uniforms: { ...S, ...u },
        defines: defines || {},
        ...q,
      });
    };
    const fsq = new PlaneGeometry(2, 2);
    this.fsScene = new Scene();
    this.fsCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsMesh = new Mesh(fsq);
    this.fsMesh.frustumCulled = false;
    this.fsScene.add(this.fsMesh);
    const post = { depthTest: false, depthWrite: false };
    this.cam = new PerspectiveCamera(40, 1, 0.02, 90);
    this.gcam = new PerspectiveCamera(60, 1, 0.01, 200);
    const sc = (this.scene = new Scene()),
      W = (this.world = new Group());
    sc.add(W);
    const geo = plates(low ? 34 : 46),
      aS = new SphereGeometry(1, 96, 64),
      cS = new SphereGeometry(1, 72, 48);
    this.p = [0, 1].map((i): Planet => {
      const g = new Group(),
        u = planetUniforms(i);
      const m = new Mesh(geo, mat(G.PLANET_VS, G.PLANET_FS, u, { side: DoubleSide })),
        core = new Mesh(cS, mat(G.CORE_VS, G.CORE_FS, u)),
        at = new Mesh(
          aS,
          mat(G.ATM_VS, G.ATM_FS, u, {
            side: BackSide,
            blending: AdditiveBlending,
            transparent: true,
            depthWrite: false,
          }),
        );
      [m, core, at].forEach((x) => {
        x.frustumCulled = false;
        g.add(x);
      });
      at.renderOrder = 3;
      if (i) g.rotation.y = Math.PI;
      W.add(g);
      return { g, u, m, core, at };
    });
    this.sky = mat(
      G.FSQ_VS,
      G.SKY_FS,
      { uSeam: { value: 0 }, uStars: { value: 1 }, uBlast: { value: 0 }, uPx: { value: 1 } },
      post,
    );
    const sg = new PlaneGeometry(7.4, 7.4);
    sg.rotateY(Math.PI / 2);
    this.seam = new Mesh(
      sg,
      mat(
        G.SEAM_VS,
        G.SEAM_FS,
        { uAmt: { value: 0 }, uHole: { value: 0 }, uGap: { value: 1 } },
        { side: DoubleSide, blending: AdditiveBlending, transparent: true, depthWrite: false },
      ),
    );
    this.seam.renderOrder = 4;
    W.add(this.seam);
    // rocks and sparks
    const r = rng(99),
      inst = (n: number, base: BufferGeometry) => {
        const g = new InstancedBufferGeometry();
        g.setAttribute('position', base.attributes.position);
        if (base.index) g.setIndex(base.index);
        const a = new Float32Array(n * 4).map(() => r()),
          b = new Float32Array(n * 4).map(() => r());
        g.setAttribute('aS', new InstancedBufferAttribute(a, 4));
        g.setAttribute('aQ', new InstancedBufferAttribute(b, 4));
        g.instanceCount = n;
        return g;
      };
    this.rocks = new Mesh(
      inst(low ? 700 : 1500, new IcosahedronGeometry(1, 1)),
      mat(G.ROCK_VS, G.ROCK_FS, { uSmall: { value: 1 } }),
    );
    this.rocks.frustumCulled = false;
    W.add(this.rocks);
    const nS = low ? 3500 : 9000,
      pg = new BufferGeometry();
    pg.setAttribute('position', new BufferAttribute(new Float32Array(nS * 3), 3));
    pg.setAttribute(
      'aS',
      new BufferAttribute(
        new Float32Array(nS * 4).map(() => r()),
        4,
      ),
    );
    pg.setAttribute(
      'aQ',
      new BufferAttribute(
        new Float32Array(nS * 4).map(() => r()),
        4,
      ),
    );
    this.sparks = new Points(
      pg,
      mat(
        G.SPARK_VS,
        G.SPARK_FS,
        { uPx: { value: 800 } },
        { blending: AdditiveBlending, transparent: true, depthWrite: false },
      ),
    );
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 5;
    W.add(this.sparks);
    this.vol = mat(
      G.FSQ_VS,
      G.VOL_FS,
      {
        uSolid: { value: 1 },
        uSheet: { value: 1 },
        uFbR: { value: 0 },
        uFbHot: { value: 1 },
        uJit: { value: 0 },
        uFbC: { value: new Vector3() },
        uOnly: { value: 0 },
        uFbDen: { value: 1 },
        uSolidD: { value: 0 },
      },
      { ...post, defines: { STEPS: low ? 26 : 40 } },
    );
    // post
    const T = () => ({ value: null });
    this.mDown = new ShaderMaterial({
      vertexShader: G.FSQ_VS,
      fragmentShader: G.DOWN_FS,
      uniforms: { tA: T(), uT: { value: new Vector2() }, uFirst: { value: 0 } },
      ...post,
    });
    this.mUp = new ShaderMaterial({
      vertexShader: G.FSQ_VS,
      fragmentShader: G.UP_FS,
      uniforms: { tA: T(), tB: T(), uT: { value: new Vector2() }, uMix: { value: 1 } },
      ...post,
    });
    this.mRay = new ShaderMaterial({
      vertexShader: G.FSQ_VS,
      fragmentShader: G.RAY_FS,
      uniforms: { tA: T(), uC: { value: new Vector2(0.5, 0.5) }, uL: { value: 0.5 } },
      ...post,
    });
    this.mPre = new ShaderMaterial({
      vertexShader: G.FSQ_VS,
      fragmentShader: `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tS, tV;

void main() {
  vec4 v = texture2D(tV, vUv);
  vec3 c = texture2D(tS, vUv).rgb * v.a + v.rgb;
  gl_FragColor = vec4((c.r >= 0. && c.g >= 0. && c.b >= 0. && c.r < 1e4) ? c : vec3(0.), 1.);
}
`,
      uniforms: { tS: T(), tV: T() },
      ...post,
    });
    this.mFinal = new ShaderMaterial({
      vertexShader: G.FSQ_VS,
      fragmentShader: G.FINAL_FS,
      uniforms: {
        tS: T(),
        tV: T(),
        tB: T(),
        tR: T(),
        uRes: { value: new Vector2() },
        uC: { value: new Vector2(0.5, 0.5) },
        uBloom: { value: 0.5 },
        uRays: { value: 0 },
        uExp: { value: 1 },
        uWhite: { value: 0 },
        uCA: { value: 0 },
        uShock: { value: 0 },
        uShockA: { value: 0 },
        uTime: { value: 0 },
        uWater: { value: -1 },
        uBlack: { value: 0 },
        uVT: { value: new Vector2() },
        uGrain: { value: 0.02 },
      },
      ...post,
    });
    this.G = new Ground(this);
    this.I = new Impact(this);
  }

  /** Everything at once. */
  async load(m: Manifest) {
    await this.loadWorlds(m);
    await this.loadRest(m);
  }
  /** Both worlds, which is all that Orbit and Between need. */
  async loadWorlds(m: Manifest, onProgress?: (p: number) => void) {
    const W = this.low ? 2048 : 4096,
      an = Math.min(8, this.r.capabilities.getMaxAnisotropy()),
      S = this.S;
    let n = 0;
    const step = () => onProgress?.(++n / 4);
    const set = async (k: 'tDay' | 'tNight' | 'tBrc', t: Texture) => {
      await this.upload(t);
      if (!this.alive) return;
      S[k].value = t;
      for (const p of this.p) p.m.material.uniforms[k].value = t;
      step();
    };
    try {
      await Promise.all([
        loadTexture(m.day, W, true, an).then((t) => set('tDay', t)),
        loadTexture(m.night, 2048, true, an).then((t) => set('tNight', t)),
        loadTexture(m.brc, W, false, an).then((t) => set('tBrc', t)),
        this.compile(
          [this.sky, this.mPre, this.mDown, this.mUp, this.mRay, this.mFinal],
          [...this.p.map((p) => p.g), this.seam],
        ).then(step),
      ]);
      if (!this.manual) await this.warm([[0.3, 'live', 0, 'space']]);
    } finally {
      this.loading = false;
      this.last = performance.now();
    }
  }
  /** The city and the blasts, in small steps, because the visitor is already watching. */
  async loadRest(m: Manifest) {
    const at = (t: number) => U_CONTACT + (t / T_CRASH) * (1 - U_CONTACT);
    try {
      await Promise.all([
        ...later(m).map(file),
        this.compile([...this.G.shaders, this.I.fire], [this.G.scene, this.I.g]),
      ]);
      this.busy = true;
      await this.G.load(m);
      await this.I.load(m);
      if (!this.alive) return;
      if (!this.manual)
        await this.warm([
          [0.2, 'live', 0, 'ground'],
          [at(4.5), 'live', 0, 'ground'],
          [at(6), 'live', 0, 'ground'],
          [0.24, 'theirs', 4, 'ground'],
          [0.24, 'ours', 3, 'ground'],
          [at(6), 'live', 0, 'space'],
          [0.24, 'ours', 6, 'space'],
        ]);
      this.complete = true;
      performance.mark('incursion: complete');
    } finally {
      this.busy = false;
      const next = this.next;
      this.next = undefined;
      if (this.complete) next?.run();
      this.emit();
    }
  }
  /** Let the page draw and answer presses between two pieces of work. Shorter when someone is waiting. */
  private breathe() {
    return new Promise<void>((r) =>
      setTimeout(r, this.manual || this.loading || this.next ? 0 : 60),
    );
  }
  /** Send a texture to the graphics chip now, not in the middle of the scene that first uses it. */
  async upload(t: Texture) {
    if (!this.alive || this.lost) return;
    this.r.initTexture(t);
    await this.breathe();
  }
  /** Prepare shaders in the background, where the browser can. */
  private async compile(full: ShaderMaterial[], objects: Object3D[]) {
    const all = [...full.map((m) => new Mesh(this.fsMesh.geometry, m)), ...objects],
      build = (o: Object3D) => this.r.compileAsync(o, this.cam, this.scene);
    if (this.loading || this.manual) await Promise.all(all.map(build));
    for (const o of all) {
      if (!this.alive || this.lost) return;
      // one at a time once the visitor is watching: together they starve small processors
      await build(o);
      // looking up a shader's inputs waits for the graphics chip, so do that now as well
      o.traverse((x) => {
        const m = (x as Mesh).material;
        if (!m) return;
        const program = this.r.properties.get(m).currentProgram;
        program?.getUniforms();
        program?.getAttributes();
      });
      await this.breathe();
    }
  }

  bind() {
    const c = this.canvas,
      on = <E extends Event>(
        t: EventTarget,
        e: string,
        f: (e: E) => void,
        o?: AddEventListenerOptions,
      ) => {
        const g = f as EventListener;
        t.addEventListener(e, g, o);
        this.offs.push(() => t.removeEventListener(e, g, o));
      };
    on(c, 'pointerdown', (e: PointerEvent) => {
      this.pts.set(e.pointerId, [e.clientX, e.clientY]);
      try {
        c.setPointerCapture(e.pointerId);
      } catch {}
      this.o.onGrab?.(true);
    });
    on(c, 'pointermove', (e: PointerEvent) => {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      const b = c.getBoundingClientRect();
      if (this.pts.size === 1) {
        const k = 3.0 / Math.min(b.width, 900);
        this.tYaw -= (e.clientX - p[0]) * k;
        this.tPitch = clamp(this.tPitch + (e.clientY - p[1]) * k, -1.25, 1.25);
      } else {
        const a = [...this.pts.values()],
          d0 = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]);
        this.pts.set(e.pointerId, [e.clientX, e.clientY]);
        const q = [...this.pts.values()],
          d1 = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]);
        if (d0 > 5) this.tZoom = clamp((this.tZoom * d0) / d1, 0.42, 2.1);
      }
      this.pts.set(e.pointerId, [e.clientX, e.clientY]);
    });
    const up = (e: PointerEvent) => {
      this.pts.delete(e.pointerId);
      if (!this.pts.size) this.o.onGrab?.(false);
    };
    on(c, 'pointerup', up);
    on(c, 'pointercancel', up);
    on(
      c,
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        this.tZoom = clamp(this.tZoom * Math.exp(clamp(e.deltaY, -80, 80) * 0.0016), 0.42, 2.1);
      },
      { passive: false },
    );
    on(c, 'webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.o.onLost?.();
    });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(c);
    this.io = new IntersectionObserver((e) => {
      this.vis = e[e.length - 1].isIntersecting;
    });
    this.io.observe(c);
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    on(mq, 'change', () => {
      this.still = mq.matches;
    });
  }

  resize() {
    const c = this.canvas,
      w = Math.max(2, c.clientWidth || 800),
      h = Math.max(2, c.clientHeight || 600);
    if (w !== this.w || h !== this.h) this.dist = undefined;
    const px = Math.sqrt((1.0 * (this.low ? 1.5e6 : 2.8e6)) / (w * h)),
      pr = Math.min(this.pr, px);
    this.w = w;
    this.h = h;
    this.r.setPixelRatio(pr);
    this.r.setSize(w, h, false);
    const W = Math.round(w * pr),
      H = Math.round(h * pr);
    this.W = W;
    this.H = H;
    for (const t of this.rts) t.dispose();
    const rt = (w: number, h: number, s = 0) =>
      new WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), {
        type: HalfFloatType,
        samples: s,
        depthBuffer: s > 0,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        wrapS: ClampToEdgeWrapping,
        wrapT: ClampToEdgeWrapping,
      });
    this.rs = rt(W, H, 4);
    const vd = this.low ? 2.6 : 2.4;
    this.rv = rt(W / vd, H / vd);
    this.rw = rt(W / vd, H / vd);
    this.rp = rt(W / 2, H / 2);
    this.dn = [];
    this.up = [];
    let a = W / 2,
      b = H / 2;
    for (let i = 0; i < 6; i++) {
      a /= 2;
      b /= 2;
      this.dn.push(rt(a, b));
      if (i < 5) this.up.push(rt(a, b));
    }
    this.rg = rt(W, H);
    this.rr = rt(W / 4, H / 4);
    this.rts = [this.rw, this.rg, this.rs, this.rv, this.rp, this.rr, ...this.dn, ...this.up];
    this.mFinal.uniforms.uRes.value.set(W, H);
    this.mFinal.uniforms.uVT.value.set(1 / this.rv.width, 1 / this.rv.height);
    this.portrait = upright(w, h);
  }

  // ---------------------------------------------------------------- control
  play() {
    if (this.mode === 'live' && this.u >= 1) this.seek(0);
    this.playing = true;
    this.emit();
  }
  pause() {
    this.playing = false;
    this.emit();
  }
  seek(u: number) {
    this.next = undefined;
    this.mode = 'live';
    this.s = 0;
    this.u = clamp(u, 0, this.complete ? 1 : U_WAIT);
    this.cutW = 0;
    // the ground lasts a few seconds past contact; scrub back and you are standing there again
    if (this.view === 'ground' && !this.canGround()) this.leave(0);
    else if (this.fromGround && this.canGround()) {
      this.view = 'ground';
      this.fromGround = false;
    }
  }
  get tc() {
    return (Math.max(0, this.u - U_CONTACT) / (1 - U_CONTACT)) * T_CRASH;
  }
  canGround() {
    return this.mode === 'live' ? this.tc < G_END : this.mode === 'theirs' || this.s < S_SWAP;
  }
  leave(w: number) {
    this.view = 'space';
    this.fromGround = true;
    this.cutW = w;
    this.yaw = this.tYaw = 0;
    this.pitch = this.tPitch = 0;
    this.zoom = this.tZoom = 1;
    this.dist = this.fov = this.tgt = undefined;
  }
  setView(v: View) {
    this.next = undefined;
    if (v === this.view) return this.emit();
    if (v === 'ground' && !this.canGround()) return;
    if (v === 'ground' && !this.complete) {
      this.next = { what: v, run: () => this.setView(v) };
      return this.emit();
    }
    this.fromGround = false;
    this.cutW = 0;
    const cut = v === 'ground' || this.view === 'ground';
    if (cut) this.black = 1;
    this.view = v;
    this.tYaw = this.yaw = cut ? 0 : this.yaw;
    this.tYaw = 0;
    this.tPitch = 0;
    if (cut) this.pitch = 0;
    this.tZoom = 1;
    this.emit();
  }
  sacrifice(w: World) {
    if (this.u >= U_CONTACT || this.mode !== 'live') return;
    if (!this.complete) {
      this.next = { what: w, run: () => this.sacrifice(w) };
      return this.emit();
    }
    this.mode = w;
    this.s = 0;
    this.playing = true;
    this.sound.boom(this.view === 'ground' ? 0.35 : 0.9);
    this.emit();
  }
  rewind() {
    this.next = undefined;
    this.mode = 'live';
    this.s = 0;
    this.cutW = 0;
    if (this.fromGround && this.canGround()) {
      this.view = 'ground';
      this.fromGround = false;
    }
    this.emit();
  }
  // Play one hidden frame of each scene ahead of time, so nothing has to be prepared in the middle of an ending.
  // The real picture is drawn again straight after each one, so the visitor never sees them.
  private async warm(scenes: [number, Mode, number, View][]) {
    for (const [u, mode, s, view] of scenes) {
      if (!this.alive || this.lost) return;
      const { dist, fov, bot, lf } = this,
        tgt = this.tgt?.clone(),
        keep = {
          u: this.u,
          mode: this.mode,
          s: this.s,
          view: this.view,
          yaw: this.yaw,
          pitch: this.pitch,
          zoom: this.zoom,
          black: this.black,
          cutW: this.cutW,
        };
      Object.assign(this, { u, mode, s, view, cutW: 0 });
      this.rehearsing = true;
      this.apply(0);
      this.draw();
      this.rehearsing = false;
      Object.assign(this, keep, { dist, fov, bot, lf, tgt });
      this.G.lk = this.G.pad = undefined;
      if (!this.loading) {
        this.apply(1e-4);
        this.draw();
      } else this.dist = this.fov = this.tgt = this.bot = undefined;
      await this.breathe();
    }
  }
  emit() {
    this.o.onState?.(this.info());
  }
  resetCam() {
    this.tYaw = 0;
    this.tPitch = 0;
    this.tZoom = 1;
  }
  info(): Info {
    const k = clamp(this.u / U_CONTACT),
      sec = Math.round(28800 * (1 - k)),
      post = this.u >= U_CONTACT;
    return {
      u: this.u,
      k,
      sec,
      tc: post ? ((this.u - U_CONTACT) / (1 - U_CONTACT)) * T_CRASH : 0,
      post,
      mode: this.mode,
      s: this.s,
      done: this.mode === 'live' ? this.u >= 1 : this.s >= T_SAC,
      playing: this.playing,
      view: this.view,
      km: Math.max(0, Math.round((this.hAt(this.u) - 1) * 2 * R_KM)),
      portrait: this.portrait,
      la: this.la,
      lb: this.lb,
      black: this.black,
      canGround: this.canGround(),
      hush: this.view === 'ground' && this.G.O ? this.G.O.hush : this.cutW || 0,
      roar: this.view === 'ground' && this.G.O ? this.G.O.roar : 0,
      blind: (this.view === 'ground' && !!this.G.O && this.G.O.white > 0.7) || this.cutW > 0.35,
      waits:
        this.next?.what ??
        (!this.complete && this.playing && this.u >= U_WAIT && this.mode === 'live'
          ? 'contact'
          : ''),
    };
  }
  hAt(u: number) {
    const k = clamp(u / U_CONTACT);
    return 1 + (H0 - 1) * Math.pow(1 - k, 1.18);
  }

  // ---------------------------------------------------------------- frame
  apply(dt: number) {
    const S = this.S,
      u = this.u,
      k = clamp(u / U_CONTACT),
      tc = (Math.max(0, u - U_CONTACT) / (1 - U_CONTACT)) * T_CRASH,
      live = this.mode === 'live',
      s = this.s,
      side = this.mode === 'theirs' ? 1 : 0,
      tm = this.time;
    const calm = live ? 0 : ss(5, 11, s),
      post = tc > 0 && live;
    let h = this.hAt(u);
    if (this.portrait && this.view !== 'ground') h = 1 + (h - 1) * 0.72;
    if (post) h = 1 - 0.44 * (1 - Math.exp(-tc * 0.15));
    if (!live) h += 1.0 * ss(1, 13, s) * 0.8;
    const prox = Math.pow(k, 5),
      red = ss(0.22, 0.62, k) * (1 - calm);
    S.uTime.value = tm;
    S.uTc.value = live ? tc : -1;
    S.uRed.value = post ? 1 - ss(17, 20, tc) * 0.6 : red;
    S.uH.value = h;
    const cool = post ? 1 - ss(17.5, 23, tc) * 0.76 : live ? 1 : 1 - ss(7, 14, s) * 0.75;
    S.uCool.value = cool;
    const flash = post ? Math.exp(-tc * 1.1) : 0;
    S.uGlow.value = post
      ? (0.1 + 2.2 * ss(0, 2.2, tc) + 2.2 * ss(2, 6, tc)) * (1 - 0.8 * ss(9, 20, tc))
      : live
        ? prox * 0.55
        : prox * 0.4 * (1 - ss(0, 3, s)) + 2.4 * ss(2.4, 4, s) * (1 - ss(6, 13, s));
    const por = this.portrait,
      sun = por ? [-0.84, 0.2, 0.44] : [-0.6, 0.6, 0.42];
    S.uSun.value.set(sun[0], sun[1], sun[2]).normalize();
    this.world.rotation.z = por ? Math.PI / 2 : 0;
    this.world.updateMatrixWorld(true);
    const inv = new Matrix4().copy(this.world.matrixWorld).invert();
    S.uAxis.value.setFromMatrix4(inv);
    // the two worlds
    this.p.forEach((p, i) => {
      const U = p.u,
        dead = !live && side === i,
        clock = live ? tc : dead ? s * 1.55 : 0;
      p.g.position.x = (i ? 1 : -1) * h;
      p.g.updateMatrixWorld(true);
      U.uH.value = h;
      U.uSq.value = post ? ss(0, 0.5, tc) : 0;
      U.uClock.value = clock;
      U.uPlane.value = live ? 1 : 0;
      U.uDark.value = live
        ? ss(0.62, 1, k) * 0.42
        : dead
          ? 0.4 + s * 0.2
          : ss(0.62, 1, k) * 0.42 * (1 - ss(5, 9, s));
      U.uCloud.value = ss(0.72, 1, k) * (live || dead ? 1 : 1 - calm);
      const br = ss(9.5, 15, clock);
      U.uScale.value = 1 - br * 0.55;
      U.uHot.value = (0.72 + 0.35 * ss(2, 9, clock)) * cool;
      p.core.visible = clock > 0.2 && br < 0.999;
      U.uFade.value = 1 - ss(1.5, 8, clock);
      p.at.visible = U.uFade.value > 0.002;
      U.uToWorld.value.setFromMatrix4(p.g.matrixWorld);
      const spin = tm * 0.006 + (i ? 0.1 : -1.1),
        tilt = i ? 0.36 : -0.3; // texture orientation, slow turn
      const q = new Quaternion()
        .setFromAxisAngle(new Vector3(0, 1, 0), spin)
        .multiply(
          new Quaternion().setFromAxisAngle(
            new Vector3(0, 0, 1),
            por ? (i ? -Math.PI / 2 + 0.42 : Math.PI / 2 - 0.42) : tilt,
          ),
        );
      if (i) q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.0));
      U.uTex.value.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(q));
    });
    const seam = this.seam.material.uniforms,
      sm = live
        ? post
          ? Math.max(0, 1 - tc / 5)
          : ss(0.42, 1, k)
        : ss(0.42, 1, k) * (1 - ss(0, 3, s));
    seam.uAmt.value = sm;
    seam.uHole.value = post ? Math.sqrt(Math.max(0, 1 - h * h)) + 0.02 : 0;
    seam.uGap.value = h - 1;
    this.seam.visible = sm > 0.003;
    const sk = this.sky.uniforms;
    sk.uSeam.value = live
      ? post
        ? 0.87 * (1 - ss(1, 9, tc))
        : 0.12 + 0.75 * ss(0.1, 1, k)
      : (0.12 + 0.75 * ss(0.1, 1, k)) * (1 - ss(0, 4, s) * 0.9);
    sk.uStars.value = post ? 1 - ss(14, 19, tc) * 0.93 : 1 - 0.45 * red;
    sk.uBlast.value = post ? ss(5, 14, tc) * (1 - ss(17, 19, tc)) : 0;
    // from contact on, everything drawn comes from the simulation
    const im = this.I.ready && (post || (!live && s > 0.02));
    this.imOn = im;
    this.I.U.uFade.value = live ? 1 : 1 - ss(5.5, 11.5, s);
    this.I.g.visible = im;
    this.seam.visible = this.seam.visible && !im;
    if (im) {
      if (post) this.I.set((tc / T_CRASH) * 0.8, -1, h, 0);
      else {
        const q = clamp((s - 2.6) / (T_SAC - 2.6));
        this.I.set(
          0.46 * (1 - Math.pow(1 - q, 1.7)) +
            (this.view === 'ground' ? 0.075 * ss(S_POP, S_POP + 0.8, s) * (1 - q) : 0),
          side,
          h,
          ss(0.1, 2.6, s),
        );
      }
      this.p.forEach((p, i) => {
        p.g.visible = !post && i !== side;
      });
    } else
      this.p.forEach((p) => {
        p.g.visible = true;
      });
    this.rocks.visible = this.sparks.visible = post && !im;
    const V = this.vol.uniforms;
    this.volOn = im || post || (!live && s > 2.4);
    V.uSheet.value = post ? 1 - ss(4, 12, tc) * 0.55 - ss(16, 20, tc) * 0.4 : 0;
    V.uFbDen.value = post ? 1 - ss(17.5, 23.5, tc) * 0.9 : 1 - ss(8, 14, s) * 0.85;
    V.uSolid.value = post ? 1 - ss(5, 11, tc) : 1;
    V.uOnly.value = live ? 0 : side ? -1 : 1;
    if (post) {
      V.uFbR.value = 4.3 * ss(5.5, 19, tc) * (tc > 5.5 ? 1 : 0);
      V.uFbHot.value = 1.25 - 0.5 * ss(12, 24, tc);
      V.uFbC.value.set(0, 0, 0);
    } else {
      V.uFbR.value = 0.5 + 3.1 * (1 - Math.exp(-Math.max(0, s - 2.4) * 0.22));
      V.uFbHot.value = (1.0 - 0.6 * ss(5, 14, s)) * ss(2.4, 4, s);
      V.uFbC.value.set((side ? 1 : -1) * h, 0, 0);
    }
    if (!live) S.uTc.value = s;
    V.uSolidD.value = live ? 0 : 1 - ss(3.6, 7.5, s);
    const F = this.mFinal.uniforms;
    F.uTime.value = tm % 100;
    const wo = this.still ? 0 : ss(0, 0.9, this.cutW || 0);
    if (this.still && this.cutW) this.black = Math.max(this.black, this.cutW);
    F.uWhite.value = Math.max(
      post ? Math.exp(-tc * 2.6) * 0.92 * ss(0, 0.06, tc) : 0,
      wo,
      !live ? Math.exp(-Math.pow((s - 3.0) / 0.35, 2)) * 0.45 : 0,
    );
    F.uExp.value = post
      ? mix(1.0, 0.56, ss(0.6, 3, tc)) * (1 + 0.5 * ss(8, 16, tc))
      : live
        ? 1.08
        : 1.08 - 0.46 * ss(2.6, 4, s) * (1 - ss(8, 11, s));
    F.uCA.value = post
      ? 0.004 * flash + 0.0025 * ss(6, 16, tc) * (1 - ss(18, 21, tc))
      : 0.0012 * prox;
    F.uShock.value = post ? tc * 0.34 : Math.max(0, s - 4) * 0.4;
    F.uShockA.value = this.still
      ? 0
      : post
        ? ss(0, 0.1, tc) * (1 - ss(1.5, 3.4, tc))
        : live
          ? 0
          : ss(4, 4.2, s) * (1 - ss(5, 7, s));
    F.uBloom.value = 0.2 + 0.08 * prox;
    F.uRays.value = post ? 0.5 * (1 - ss(17, 19, tc)) : prox * 0.35;
    F.uBlack.value = this.black;
    const shake = this.still
      ? 0
      : post
        ? 0.05 * Math.exp(-tc * 0.35) + 0.018 * ss(8, 16, tc) * (1 - ss(17, 19, tc))
        : !live
          ? 0.03 * Math.exp(-Math.abs(s - 4.6) * 0.8)
          : 0;
    this.camera(dt, h, k, tc, post, shake, live, side, s);
    if (!live && s > 1.2)
      S.uGlowPos.value.copy(this.p[side].g.position).applyMatrix4(this.world.matrixWorld);
    else S.uGlowPos.value.set(0, 0, 0);
    if (this.view === 'ground') this.ground(k, h);
  }

  camera(
    dt: number,
    h: number,
    k: number,
    tc: number,
    post: boolean,
    shake: number,
    live: boolean,
    side: number,
    s: number,
  ) {
    const c = this.cam,
      asp = this.w / this.h,
      por = this.portrait,
      gap = this.view === 'gap',
      l = dt > 0 ? 1 : 0,
      sm = (a: number, b: number, r: number) => (l ? damp(a, b, r, dt) : b);
    this.yaw = sm(this.yaw, this.tYaw, 9);
    this.pitch = sm(this.pitch, this.tPitch, 9);
    this.zoom = sm(this.zoom, this.tZoom, 8);
    const small = this.h < 520 && !por,
      [top, tb] = edges(this.h, por, this.pad ?? (por ? 0.34 : small ? 0.3 : 0.26)),
      bot = (this.bot = this.bot === undefined || !l ? tb : damp(this.bot, tb, 2.6, dt)),
      avail = 1 - bot - top;
    const fov = gap ? (por ? 74 : 58) : 38,
      t = Math.tan((fov * Math.PI) / 360);
    let dist;
    if (gap)
      dist = post
        ? mix(2.0, 5.4, ss(0.3, 7, tc))
        : mix(por ? 7.4 : 3.1, por ? 2.3 : 1.95, ss(por ? 0.3 : 0, 1, k));
    else {
      const along = h + (por ? 1.13 : 1.42),
        across = 1.22;
      dist = por
        ? Math.max(along / (t * avail), across / (t * asp))
        : Math.max(along / (t * asp), across / (t * avail));
      if (post) dist *= 1 + (por ? 3.0 : 2.7) * ss(2.5, 21, tc);
    }
    this.fov = this.fov === undefined ? fov : sm(this.fov, fov, 3.2);
    this.dist = this.dist === undefined ? dist : sm(this.dist, dist, 3.2);
    c.fov = this.fov;
    c.aspect = asp;
    const dr = this.still ? 0 : 1,
      a = this.time,
      yaw =
        this.yaw +
        (gap ? 0.0 : por ? 0.12 : 0.0) +
        (post && !por ? (gap ? 0.35 : 0.72) * ss(0.8, 12, tc) : 0) +
        Math.sin(a * 0.11) * 0.05 * dr,
      pit = clamp(
        this.pitch +
          (gap ? 0.05 : por ? 0.1 : 0.13) +
          (post ? (por ? 0.34 : 0.2) * ss(0.8, 12, tc) : 0) +
          Math.sin(a * 0.083 + 1) * 0.03 * dr,
        -1.45,
        1.45,
      );
    const D = this.dist * this.zoom,
      tgt = this.tgt || (this.tgt = new Vector3()),
      want = new Vector3();
    if (!live)
      want
        .copy(this.p[1 - side].g.position)
        .applyMatrix4(this.world.matrixWorld)
        .multiplyScalar(ss(7, 14, s) * 0.95);
    tgt.lerp(want, l ? 1 - Math.exp(-2.5 * dt) : 1);
    c.position
      .set(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit))
      .multiplyScalar(D)
      .add(tgt);
    c.up.set(0, 1, 0);
    c.lookAt(tgt);
    if (shake) {
      const n = (f: number) => Math.sin(a * f) * Math.sin(a * f * 0.37 + 2);
      c.rotateX(n(31) * shake * 0.35);
      c.rotateY(n(27.3) * shake * 0.35);
      c.rotateZ(n(19.7) * shake * 0.3);
    }
    const off = Math.round((this.H * (bot - top)) / 2);
    c.setViewOffset(this.W, this.H, 0, off, this.W, this.H);
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    const S = this.S;
    S.uCam.value.copy(c.position);
    S.uInvVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
    const pr = (v: Vector3): Spot => {
      const q = v.clone().applyMatrix4(this.world.matrixWorld).project(c);
      return [q.x * 0.5 + 0.5, 1 - (q.y * 0.5 + 0.5)];
    };
    const z = pr(new Vector3(live ? 0 : side ? h : -h, 0, 0));
    this.mFinal.uniforms.uC.value.set(z[0], 1 - z[1]);
    this.la = pr(new Vector3(-h, por ? 0 : 1.18, 0));
    this.lb = pr(new Vector3(h, por ? 0 : 1.18, 0));
  }

  ground(k: number, h: number) {
    this.G.update(k, h);
    {
      const w = this.G.O.white;
      this.mFinal.uniforms.uWhite.value = this.still ? 0 : w;
      if (this.still) this.black = Math.max(this.black, w);
    }
    const q = this.G.U.uPd.value
      .clone()
      .multiplyScalar(5)
      .add(this.gcam.position)
      .project(this.gcam);
    this.lb = [q.x * 0.5 + 0.5, 1 - (q.y * 0.5 + 0.5)];
    this.la = [0.5, 1.2];
    this.mFinal.uniforms.uC.value.set(this.lb[0], 1 - this.lb[1]);
  }

  pass(m: ShaderMaterial, rt: WebGLRenderTarget | null) {
    this.fsMesh.material = m;
    this.r.setRenderTarget(rt);
    this.r.render(this.fsScene, this.fsCam);
  }
  draw() {
    const r = this.r,
      g = this.view === 'ground',
      F = this.mFinal.uniforms;
    const src0 = g ? this.rg : this.rs;
    if (g) this.G.draw(this.rg);
    else {
      r.setRenderTarget(this.rs);
      r.clear();
      this.pass(this.sky, this.rs);
      this.sparks.material.uniforms.uPx.value = this.H;
      this.I.U.uPx.value = this.H;
      r.render(this.scene, this.cam);
    }
    const vol = !g && this.volOn;
    if (vol) {
      const j = this.still ? 0 : (this.time * 7.13) % 1;
      if (this.imOn) {
        const I = this.I.U,
          n = this.manual ? 6 : 1;
        I.tDepth.value = this.rs.texture;
        const cut = this.manual || Math.abs((this.lf ?? -9) - I.uFr.value) > 1.5;
        this.lf = I.uFr.value;
        for (let i = 0; i < n; i++) {
          I.uJit.value = (j + i * 0.618) % 1;
          I.uMix.value = this.manual ? 1 / (i + 1) : cut ? 1 : 0.42;
          I.tPrev.value = this.rw.texture;
          this.pass(this.I.fire, this.rv);
          [this.rv, this.rw] = [this.rw, this.rv];
        }
      } else {
        this.vol.uniforms.uJit.value = j;
        this.pass(this.vol, this.rv);
      }
    }
    const tv = vol ? (this.imOn ? this.rw : this.rv).texture : this.blank;
    this.mPre.uniforms.tS.value = src0.texture;
    this.mPre.uniforms.tV.value = tv;
    this.pass(this.mPre, this.rp);
    let src = this.rp;
    this.dn.forEach((t, i) => {
      const m = this.mDown.uniforms;
      m.tA.value = src.texture;
      m.uT.value.set(1 / src.width, 1 / src.height);
      m.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.mDown, t);
      src = t;
    });
    for (let i = this.up.length - 1; i >= 0; i--) {
      const m = this.mUp.uniforms;
      m.tA.value = src.texture;
      m.tB.value = this.dn[i].texture;
      m.uT.value.set(1 / src.width, 1 / src.height);
      m.uMix.value = 0.72;
      this.pass(this.mUp, this.up[i]);
      src = this.up[i];
    }
    let ray = this.blank;
    if (F.uRays.value > 0.004) {
      this.mRay.uniforms.tA.value = this.dn[1].texture;
      this.mRay.uniforms.uC.value.copy(F.uC.value);
      this.mRay.uniforms.uL.value = 0.62;
      this.pass(this.mRay, this.rr);
      ray = this.rr.texture;
    }
    F.tS.value = src0.texture;
    F.tV.value = tv;
    F.tB.value = this.up[0].texture;
    F.tR.value = ray;
    F.uWater.value = -1;
    const bl = F.uBloom.value,
      ry = F.uRays.value;
    if (g) {
      F.uRays.value = 0;
      F.uExp.value = 1;
      F.uShockA.value = 0;
      F.uCA.value = 0.0006;
      F.uBloom.value = 0.16;
    }
    this.pass(this.mFinal, null);
    F.uBloom.value = bl;
    F.uRays.value = ry;
  }

  tick(dt: number) {
    if (!this.still || this.playing) this.time += dt;
    const was = this.u;
    if (this.playing) {
      if (this.mode === 'live') {
        this.u +=
          this.rate * (this.u < U_CONTACT ? U_CONTACT / T_COUNT : (1 - U_CONTACT) / T_CRASH) * dt;
        if (!this.complete) this.u = Math.min(this.u, U_WAIT);
        const g = this.view === 'ground',
          at = (t: number) => U_CONTACT + (t / T_CRASH) * (1 - U_CONTACT),
          hit = g ? at(T_HIT) : U_CONTACT;
        if (was < U_CONTACT && this.u >= U_CONTACT) {
          this.u = U_CONTACT + 1e-4;
          this.emit();
        }
        if (was < hit && this.u >= hit) {
          this.sound.boom(1);
          this.buzz();
        }
        if (g && was < at(G_END) && this.u >= at(G_END)) {
          this.leave(1);
          this.emit();
        }
        if (this.u >= 1) {
          this.u = 1;
          this.playing = false;
          this.emit();
        }
      } else {
        const w = this.s;
        this.s += dt;
        if (this.view === 'ground' && w < S_POP && this.s >= S_POP) {
          this.sound.boom(1);
          this.buzz();
        }
        if (this.mode === 'ours' && this.view === 'ground' && this.s >= S_SWAP) {
          this.leave(1);
          this.emit();
        }
        if (this.s >= T_SAC) {
          this.s = T_SAC;
          this.playing = false;
          this.emit();
        }
      }
    }
    if (this.cutW) this.cutW = Math.max(0, this.cutW - dt / 1.7);
    this.black = damp(this.black, 0, 3.2, dt);
    if (this.black < 0.004) this.black = 0;
    this.sound.update(this.info());
    this.apply(dt);
    this.draw();
    this.o.onFrame?.(this.info());
  }
  buzz() {
    try {
      navigator.vibrate?.([60, 40, 220]);
    } catch {}
  }
  loop(now: number) {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    const raw = now - this.last;
    this.last = now;
    if (!this.vis || document.hidden || this.lost || this.loading) return;
    // keep it smooth: trade pixels for frames
    if (raw < 250 && !this.busy) {
      this.ft = this.ft * 0.94 + raw * 0.06;
      this.n++;
      if (this.n > (this.ft > 34 ? 26 : 70)) {
        if (this.ft > 26 && this.pr > 0.7) {
          this.pr = Math.max(0.7, this.pr * 0.84);
          this.resize();
          this.n = 0;
          this.cap = this.pr;
        } else if (this.ft < 13 && this.pr < this.maxPR && !this.cap) {
          this.pr = Math.min(this.maxPR, this.pr * 1.12);
          this.resize();
          this.n = 0;
        }
      }
    }
    this.tick(Math.min(raw, 60) / 1000);
  }
  dispose() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    this.offs.forEach((f) => f());
    this.ro.disconnect();
    this.io.disconnect();
    this.sound.stop();
    this.G.dispose();
    for (const t of this.rts) t.dispose();
    this.r.dispose();
  }
}
