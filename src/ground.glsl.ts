// Ground view: physical sky, ray-marched clouds, the other Earth, a path-traced city plate and live water.
const HEAD = /* glsl */ `
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
varying vec2 vUv;
uniform float uTime, uK, uQuake, uDust, uBlackout, uFlash, uGlowK;
uniform vec3 uSun, uPd;
uniform float uD;
uniform sampler3D uCloud, uNoise;
#define PI 3.14159265
#define YAW 1.3
#define ELV 1.42

float sat(float x) {
  return clamp(x, 0., 1.);
}

float h21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float h31(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float n3(vec3 p) {
  return texture(uNoise, p).r;
}

vec3 heat(float t) {
  t = max(t, 0.);
  return pow(vec3(t), vec3(1.05, 2., 3.)) * vec3(1., .6, .4);
}

vec2 toP(vec3 d) {
  return vec2(atan(d.x, -d.z) / YAW * .5 + .5, sqrt(max(asin(clamp(d.y, -1., 1.)), 0.) / ELV));
}

vec3 toD(vec2 p) {
  float a = (p.x * 2. - 1.) * YAW, e = p.y * p.y * ELV;
  return vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
}
`;
const ATMOS = /* glsl */ `
const float RE = 6371.;  // kilometres
const vec3 BR = vec3(5.8, 13.6, 33.1) * 1e-3;
const vec3 BO = vec3(.65, 1.88, .085) * 1e-3;

float chap(float z, float mu, float H) {
  float X = (RE + z) / H;
  float c = sqrt(PI * .5 * X);
  float m = abs(mu);
  float g = c / ((c - 1.) * m + 1.) * exp(-z / H);
  if (mu >= 0.)
    return g * H;
  float s = sqrt(max(1. - mu * mu, 0.));
  float zp = (RE + z) * s - RE;
  float g0 = sqrt(PI * .5 * (RE + zp) / H) * exp(-min(zp, 200.) / H * step(-60., zp));
  return max(2. * g0 - g, 0.) * H;
}

vec3 sunT(float z, float mu) {
  float zp = (RE + z) * sqrt(max(1. - mu * mu, 0.)) - RE;
  float vis = mu > 0. ? 1. : smoothstep(-9., 5., zp);
  if (vis <= 0.)
    return vec3(0.);
  float r = chap(z, mu, 8.), m = chap(z, mu, 1.3), oz = chap(max(z, 0.), mu, 18.) * .42;
  return exp(-(BR * r + (4.4e-3 + uDust * .02) * m + BO * oz * 1.25)) * vis;
}

vec3 atmos(vec3 d, out vec3 T) {
  float mu = max(d.y, .004);
  float L = min(90. / mu, sqrt(RE * RE * mu * mu + 2. * RE * 90.) - RE * mu);
  vec3 C = vec3(0.), od = vec3(0.);
  float c = dot(d, uSun);
  float pr = .0597 * (1. + c * c);
  float g = .76, pm = .1194 * (1. - g * g) * (1. + c * c) /
                      ((2. + g * g) * pow(1. + g * g - 2. * g * c, 1.5));
  float tp = 0.;
  for (int i = 0; i < 14; i++) {
    float f = (float(i) + .5) / 14.;
    float t = L * f * f;
    float t1 = (float(i) + 1.) / 14.;
    t1 = L * t1 * t1;
    float dt = t1 - tp;
    tp = t1;
    float z = sqrt(RE * RE + t * t + 2. * RE * t * mu) - RE;
    float rr = exp(-z / 8.), rm = exp(-z / 1.3), ro = max(0., 1. - abs(z - 25.) / 15.);
    vec3 bm = vec3(4.4e-3) * rm + vec3(.030, .019, .013) * uDust * rm;
    vec3 ext = BR * rr + bm * 1.1 + BO * ro * 1.3;
    vec3 a = exp(-(od + ext * dt * .5));
    od += ext * dt;
    float ms_ = dot(vec3(d.x, d.y, d.z) * t + vec3(0., RE, 0.), uSun) / (RE + z);
    vec3 st = sunT(z, ms_);
    vec3 st2 = sunT(z + 14., ms_ + .02);
    C += a * dt * (st * (BR * rr * pr + bm * pm) + (st2 * .055 + st * .03) * (BR * rr + bm * .8));
  }
  T = exp(-od);
  return C * 21.;
}
`;
// 8x1: 0 zenith sky, 1 horizon ahead, 2 sun on the ground, 3 light from the other Earth, 4 mean sky
export const PROBE_FS = (PL: string) =>
  HEAD +
  ATMOS +
  PL +
  /* glsl */ `
uniform vec3 uLamp;

void main() {
  float i = floor(vUv.x * 8.);
  vec3 T, c = vec3(0.);
  if (i < .5)
    c = atmos(normalize(vec3(0., 1., -.3)), T);
  else if (i < 1.5)
    c = atmos(normalize(vec3(0., .05, -1.)), T) + uLamp * .30;
  else if (i < 2.5)
    c = sunT(0., uSun.y) * 21. * .25;
  else if (i < 3.5) {
    float a = asin(min(1. / uD, 1.));
    vec3 X = normalize(cross(uPd, vec3(0., 0., 1.))), Y = cross(uPd, X);
    for (int k = 0; k < 16; k++) {
      float f = (float(k) + .5) / 16., r = sqrt(f) * a * .97, p = float(k) * 2.4;
      vec3 d = uPd * cos(r) + (X * cos(p) + Y * sin(p)) * sin(r);
      vec4 q = planet(d, 5.);
      c += q.rgb;
    }
    c *= 1. / 16. * a * a * (1. - uBoom) * uShade;
    c += uLamp;
  } else if (i < 4.5) {
    for (int k = 0; k < 6; k++) {
      float a = float(k) * 1.047;
      c += atmos(normalize(vec3(cos(a), .55, sin(a))), T);
    }
    c /= 6.;
    c += uLamp * .22;
  }
  gl_FragColor = vec4(c, 1.);
}
`;

export const PLANET = /* glsl */ `
uniform sampler2D tDay, tNight, tBrc;
uniform mat3 uPTex;
uniform float uExpo, uShine;
uniform vec3 uEc;
float gPx = 0.;
// once a world is blown apart, the simulated blast (drawn to its own square picture, looking
// straight at it) takes its place
uniform sampler2D tBoom;
uniform float uBoom, uBx, uShade;
uniform vec3 uBg;

vec4 blast(vec3 d) {
  float c = dot(d, uPd);
  vec3 X = normalize(cross(uPd, vec3(0., 1., 0.))), Y = cross(X, uPd);
  vec2 q = vec2(dot(d, X), dot(d, Y)) / max(c, .05) / uBx;
  vec4 v = texture2D(tBoom, clamp(q * .5 + .5, .004, .996));
  return vec4(v.rgb * uBg / uExpo, v.a) * smoothstep(.02, .3, c) * uBoom;
}

vec2 eqp(vec3 d) {
  return vec2(atan(d.z, -d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
}

// Sunlight that reaches a point of the other world, after our own planet and its air have got in
// the way (units: Earth radii)
vec3 eclipse(vec3 P) {
  vec3 v = P - uEc;
  float s = dot(v, uSun);
  float b = length(v - uSun * s);
  if (s > 0.)
    return vec3(1.);
  float pen = .012 + .0047 * abs(s);
  float vis = smoothstep(1. - pen, 1. + pen, b);
  vec3 air = exp(-vec3(.6, 1.5, 3.6) * exp(-max(b - 1., 0.) / .014));
  return vis * air + vec3(.120, .0205, .0062) * (1. - vis) * (.30 + .70 * smoothstep(.15, 1., b));
}

vec4 planet(vec3 d, float lod) {
  float c = dot(d, uPd);
  float disc = c * c * uD * uD - uD * uD + 1.;
  float b = sqrt(max(uD * uD * (1. - c * c), 0.));
  if (c < 0.)
    return vec4(0.);
  float px = max(gPx > 0. ? gPx : fwidth(b), 1e-5);
  float cov = smoothstep(1. + px, 1. - px, b);
  vec3 lim = vec3(0.);
  if (b > .9985) {
    vec3 q = d * (c * uD) - uPd * uD;
    vec3 n = q / max(length(q), 1e-4);
    vec3 e = eclipse(uPd * uD + n);
    float s = smoothstep(-.22, .30, dot(n, uSun));
    float h = max(b - 1., 0.);
    lim = (vec3(.28, .52, 1.) * exp(-h / max(.0036, px * 1.3)) * .8 +
           vec3(.75, .36, .16) * exp(-h / max(.0018, px)) * .6 * (1. - smoothstep(.1, .5, s))) *
          s * e * 2.0;
  }
  float t = c * uD - sqrt(max(disc, 0.));
  vec3 n = normalize(d * t - uPd * uD);
  vec3 m = normalize(uPTex * n);
  vec2 uv = eqp(m), u2 = vec2(fract(uv.x + .5) - .5, uv.y);
  vec2 gx = dFdx(uv), gy = dFdy(uv), hx = dFdx(u2), hy = dFdy(u2);
  if (dot(hx, hx) + dot(hy, hy) < dot(gx, gx) + dot(gy, gy)) {
    gx = hx;
    gy = hy;
  }
  if (lod > .5) {
    gx = vec2(.02, 0.);
    gy = vec2(0., .02);
  }
  if (cov <= 0.)
    return vec4(lim, 0.);
  vec3 day = textureGrad(tDay, uv, gx, gy).rgb, ni = textureGrad(tNight, uv, gx, gy).rgb,
       br = textureGrad(tBrc, uv, gx, gy).rgb;
  float mu = max(-dot(n, d), 0.);
  float nl = dot(n, uSun);
  // detail below what the map holds, so it stays sharp when it fills the sky
  float mg = lod > .5 ? 0. : smoothstep(3.2, 1.5, uD);
  vec2 wq = vec2(n3(m * 9.), n3(m * 9. + .5)) - .5;
  float cl = smoothstep(
      .10, .80, textureGrad(tBrc, uv + vec2(uTime * .00004, 0.) + wq * .0016 * mg, gx, gy).b);
  if (mg > 0.) {
    float w = texture(uCloud, m * 3.1 + wq.x * .03).r, w2 = texture(uCloud, m * 11.).g,
          w3 = texture(uCloud, m * 31.).g;
    float e = (w * .45 + w2 * .35 + w3 * .20);
    cl = sat(mix(cl, smoothstep(.30, .72, cl * .62 + e * .52), mg * .85));
    day *= 1. + (n3(m * 70.) - .5) * .5 * mg + (n3(m * 190.) - .5) * .35 * mg;
  }
  float water = 1. - smoothstep(.25, .55, br.g);
  day = mix(vec3(dot(day, vec3(.3, .59, .11))), day, .82) * vec3(1.05, .97, .95);
  float e = 1. / 1200.;
  float hs = textureGrad(tBrc, uv + vec2(e, 0.), gx, gy).r - br.r;
  float csh = smoothstep(.10, .80, textureGrad(tBrc, uv + vec2(.0016, .001), gx, gy).b);
  vec3 ec = eclipse(uPd * uD + n);
  vec3 sunc =
      mix(vec3(1.25, .60, .30), vec3(1.12, 1.04, .96), smoothstep(-.02, .30, nl)) * ec * 2.6;
  vec3 lit = (day * day * 1.2 + day * .05);
  vec3 col = lit * max(nl + hs * 1.2 * smoothstep(-.03, .14, nl), 0.) * sunc * (1. - csh * .55);
  vec3 hv = normalize(uSun - d);
  col += water * (1. - cl) * pow(max(dot(n, hv), 0.), 70.) * sunc * .55 * step(0., nl);
  float cn = max(nl * .9 + .1 * smoothstep(-.2, .2, nl), 0.);
  col = mix(col, vec3(.86) * sunc * cn * (.82 + .18 * cl), cl * .92);
  // light from our own day side, then their cities, both seen on the dark half
  vec3 alb = mix(lit * 1.1 + .004, vec3(.72), cl * .9);
  col += alb * vec3(.80, .92, 1.1) * uShine *
         max(dot(n, normalize(vec3(0., -1., 0.) - uPd * uD - n)) * .9 + .1, 0.);
  float nn = dot(ni, vec3(.4, .4, .2));
  float nd = 1. - smoothstep(-.12, .06, nl);
  float fine =
      mg > 0. ? .45 + 1.5 * step(.55, h31(floor(m * 2600.))) * step(.35, h31(floor(m * 900.) + 3.))
              : 1.;
  col += vec3(1., .70, .40) * pow(max(nn - .02, 0.), 1.5) * nd * (1. - cl * .88) *
         mix(1., fine, mg) * .24 * (1. - uBlackout * step(h31(floor(m * 38.)), uBlackout * 1.15));
  // storms, and glowing rifts where the two are about to meet
  float a = acos(clamp(dot(n, -uPd), -1., 1.));
  if (lod < .5) {
    float st = step(.93, h21(floor(uv * vec2(90., 45.)) +
                             floor(uTime * 3.1 + h21(floor(uv * vec2(90., 45.))) * 9.)));
    col += vec3(.65, .72, 1.) * cl * st * nd * .10 * smoothstep(.1, .5, uK) * exp(-a * 1.6);
  }
  if (uGlowK > .001) {
    float r1 = 1. - abs(texture(uCloud, m * 1.9 + .2).r * 2. - 1.);
    float r2 = 1. - abs(texture(uCloud, m * 5.3 + .6).r * 2. - 1.);
    float k = smoothstep(.978, 1., r1) * smoothstep(.30, .62, texture(uCloud, m * 4.3).r) +
              smoothstep(.965, 1., r2) * .55 * smoothstep(.70, .93, r1);
    float sp = smoothstep(uGlowK * 1.05, uGlowK * .25, a);
    float lv = k * sp * (1. - cl * .55);
    col += heat(lv * .86) * .27 * uGlowK +
           vec3(1., .20, .05) * pow(smoothstep(.72, 1., r1), 2.) * sp * .075 * uGlowK *
               (1. - cl * .5) +
           vec3(1., .34, .15) * cl * sp * .045 * uGlowK * (.3 + 2. * smoothstep(.75, 1., r1));
  }
  // its air: blue haze thickening to the limb
  float am = 1. - exp(-.055 / max(mu, .03));
  float s = smoothstep(-.2, .35, nl);
  col = col * (1. - am * vec3(.35, .6, .95)) + vec3(.24, .50, 1.) * am * s * ec * 1.9 +
        vec3(.30, .42, .7) * am * uShine * .5;
  return vec4(mix(lim, col, cov), cov);
}
`;

export const PANO_FS =
  HEAD +
  ATMOS +
  /* glsl */ `
uniform sampler2D tProbe, tPrev;
uniform float uFrame, uBlend, uCover, uCity;

vec3 pb(float i) {
  return texture2D(tProbe, vec2((i + .5) / 8., .5)).rgb;
}

float dens(vec3 p, float hi) {
  float h = (p.y - 1.35) / 2.3;
  if (h < 0. || h > 1.)
    return 0.;
  vec3 w = p + vec3(uTime * .006, 0., uTime * .0025);
  float cov = uCover + .20 * (n3(vec3(w.xz * .0135, .2)) - .5) * 2.;
  float b = texture(uCloud, w * vec3(.062, .10, .062)).r;
  float pr = smoothstep(0., .10, h) * smoothstep(1., .35, h);
  float q = sat((b * pr - (1. - cov)) / max(cov, .05));
  if (q <= 0.)
    return 0.;
  if (hi > .5) {
    float e = texture(uCloud, w * .29 + vec3(0., uTime * .0012, 0.)).g * .6 +
              texture(uCloud, w * .83).g * .4;
    q = sat(q - (1. - e) * .42 * (1. - q * .7));
  }
  return q * 1.;
}

void main() {
#ifdef HALF
  // bands of eight rows take turns; the rest keep what they had
  if (mod(floor(gl_FragCoord.y / 8.) + uFrame, 2.) > .5) {
    gl_FragColor = texture2D(tPrev, vUv);
    return;
  }
#endif
  vec3 d = toD(vUv);
  vec3 T;
  vec3 sky = atmos(d, T);
  vec3 pl = pb(3.), mean = pb(4.), zen = pb(0.);
  // the other Earth is itself a lamp: its light scatters in our air too
  vec3 pT = 1. - T;
  float pc = max(dot(d, uPd), 0.);
  float rd = smoothstep(.16, .40, uK);
  sky += pl * (mix(pT, vec3(pT.g), .35 + .65 * rd) * (.16 + .10 * pc * pc) * (1. + 1.6 * rd) +
               uDust * .055 * vec3(1., .42, .30) * (1. - exp(-3. * pT.b)));
  // light bounced up by the city, trapped near the ground
  sky += vec3(1., .52, .24) * .0065 * uCity * .55 * exp(-max(d.y, 0.) * 5.) *
         smoothstep(1.2, .1, abs(vUv.x - .5) * 2.);
  float tr = 1.;
  vec3 C = vec3(0.);
  float mu = d.y;
  if (mu > .012) {
    float t0 = 1.35 / mu, t1 = 3.65 / mu;
    t0 = min(t0, 90.);
    t1 = min(t1, t0 + 26.);
    const int N = CSTEPS;
    float dt = (t1 - t0) / float(N);
    float j = fract(h21(gl_FragCoord.xy) + uFrame * .61803);
    float cs = dot(d, uSun);
    float ph = mix(.0796 * (1. - .6) / pow(max(1.6 - 1.2 * cs, .05), 1.5) * 2.2, .0796, .35);
    float cp = dot(d, uPd);
    float phP = .0796 + .10 * pow(max(cp, 0.), 4.);
    vec3 sd = normalize(vec3(uSun.x, max(uSun.y, .02), uSun.z));
    for (int i = 0; i < N; i++) {
      float t = t0 + dt * (float(i) + j);
      vec3 p = d * t;
      p.y = mu * t;
      float q = dens(p, 1.);
      if (q > .004) {
        float ext = q * 5.5;
        float h = sat((p.y - 1.35) / 2.3);
        float s1 =
            dens(p + sd * .22, 0.) + dens(p + sd * .65, 0.) * 2. + dens(p + sd * 1.5, 0.) * 3.;
        float s2 = dens(p + uPd * .25, 0.) + dens(p + uPd * .8, 0.) * 2.4;
        vec3 st =
            sunT(p.y, uSun.y + p.y / RE * 0. + t * dot(normalize(vec3(d.x, 0., d.z)), uSun) / RE) *
            21.;
        float bs = exp(-s1 * .9) * .75 + exp(-s1 * .22) * .25;
        float bp = exp(-s2 * 1.1) * .7 + exp(-s2 * .25) * .3;
        vec3 L = st * ph * bs * 1.15 + pl * phP * bp * 3.4 +
                 mean * (.055 + .075 * h) * (1. - .6 * rd) +
                 vec3(1., .50, .22) * .0016 * uCity * (1. - h) * exp(-t * .05) +
                 vec3(.75, .8, 1.) * uFlash * .8 *
                     smoothstep(.45, .75, n3(vec3(p.xz * .05, floor(uTime * 2.) * .37)));
        L *= 1. - .45 * exp(-q * 6.);
        float a = 1. - exp(-ext * dt);
        C += tr * a * L;
        tr *= 1. - a;
        if (tr < .02)
          break;
      }
    }
    float fade = exp(-t0 * (.022 + uDust * .03));
    C = mix(sky * (1. - tr), C, fade);
    // thin ice cloud, far above
    vec2 cq = d.xz * (9.5 / mu);
    if (9.5 / mu < 160.) {
      vec2 w = cq * .012 + vec2(uTime * .00025, 0.);
      float ci = texture(uCloud, vec3(w * vec2(1., 2.6), .3)).r * .6 +
                 texture(uCloud, vec3(w * vec2(3., 9.), .7)).r * .4;
      ci = smoothstep(.50, .80, ci) * .42 * exp(-9.5 / mu * .012);
      vec3 cst = sunT(9.5, uSun.y + .054) * 21.;
      sky = mix(sky, cst * .075 * (1. + 2.5 * pow(max(cs, 0.), 6.)) + pl * .10 + mean * .10, ci);
      T *= 1. - ci * .7;
    }
  }
  vec3 c = sky * tr + C;
  float a = dot(T, vec3(.33)) * tr;
  vec4 pv = texture2D(tPrev, vUv);
  vec4 o = vec4(c, a);
  if (!(o.r >= 0. && o.g >= 0. && o.b >= 0. && o.a >= 0.))
    o = vec4(0.);
  gl_FragColor = mix(pv, o, uBlend);
}
`;

export const PLPANO_FS =
  HEAD +
  PLANET +
  /* glsl */ `
void main() {
  vec3 d = toD(vUv);
  vec4 p = uBoom < .999 ? planet(d, 0.) : vec4(0.);
  p.rgb *= uShade;
  gl_FragColor = p * (1. - uBoom) + blast(d);
}
`;

const FALL_FAR = /* glsl */ `
// Air caught between two planets falling together. It heats where the gap is smallest, a little way
// behind the city, and pours outward from there. uFa: gap in km, how much is alight, how hot,
// distance to the touching point.
vec4 fall(vec3 d, float q) {
  if (uFa.y <= .001)
    return vec4(0.);
  float mu = max(d.y, .004), ym = uFa.x * .5 + .12;
  float ce = atan(ym / uFa.w);
  float co = exp(-acos(clamp(dot(d, vec3(0., sin(ce), -cos(ce))), -1., 1.)) / .36);
  if (q > .5) {
    float t = min(ym / mu, 900.);
    vec2 p = d.xz * t + vec2(0., uFa.w);
    float r = length(p);
    float a = uFa.y * smoothstep(95., 15., uFa.x + r * r / 6371.);
    a *= (1. - exp(-.10 / mu * (.4 + uFa.y))) * mix(.35, 1., co);
    return vec4(heat(uFa.z * (.36 + .80 * co)) * a * 1.0 / uExpo, a);
  }
  return vec4(0.);
}
`;
const WALL = /* glsl */ `
// The wall of fire once they touch, or once our own crust lets go. uWa: height, brightness.
vec4 wall(vec3 d, float q) {
  if (uWa.x <= 0.)
    return vec4(0.);
  float yaw = atan(d.x, -d.z), el = asin(clamp(d.y, 0., 1.));
  float n = q > .5 ? .5
                   : texture(uCloud, vec3(yaw * .55, el * .7 - uTime * .35, uTime * .05)).r * .6 +
                         texture(uCloud, vec3(yaw * 1.9, el * 2.4 - uTime * .9, .4)).g * .4;
  float hh = uWa.x * (1.15 + .25 * cos(yaw * 1.3)) + (n - .5) * .34 * sqrt(uWa.x);
  float a = smoothstep(hh + .012, hh - .05, el);
  float gl = exp(-max(el - hh, 0.) * mix(16., 4., uWa.x)) * .85;
  float in_ = sat((hh - el) / max(hh, .02));
  vec3 c = heat(.50 + .95 * in_ * in_ + .95 * (n - .28)) * uWa.y * (.50 + 1.1 * in_ * in_ + .6 * n);
  return vec4((c * a + heat(.62) * gl * uWa.y * .55 * (1. - a)) / uExpo, max(a, gl * .4));
}
`;
// everything burning in the sky, drawn small because it is soft: the hot air, then the wall in front of it
export const FALL_FS =
  HEAD +
  /* glsl */ `
uniform mat4 uInvVP;
uniform vec3 uCam;
uniform float uExpo;
uniform vec4 uFa, uWa;

vec4 fallNear(vec3 d) {
  if (uFa.y <= .001)
    return vec4(0.);
  float mu = max(d.y, .004), ym = uFa.x * .5 + .12;
  float ce = atan(ym / uFa.w);
  float co = exp(-acos(clamp(dot(d, vec3(0., sin(ce), -cos(ce))), -1., 1.)) / .36);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) +
                  fract(uTime * 7.)) *
                .55 +
            h21(gl_FragCoord.xy + fract(uTime) * 37.) * .45,
        tr = 1.;
  vec3 C = vec3(0.);
  const int N = FS;
  for (int i = 0; i < N; i++) {
    float f = (float(i) + j) / float(N);
    float y = ym * (.25 + 1.45 * f), t = min(y / mu, 900.);
    vec2 p = d.xz * t + vec2(0., uFa.w);
    float r = length(p), a = uFa.y * smoothstep(95., 15., uFa.x + r * r / 6371.);
    if (a < .003)
      continue;
    a *= mix(.42, 1., co);
    float an = atan(p.x, p.y), lr = log(r + 3.);
    float n1 = texture(uCloud, vec3(an * .62, lr * .42 - uTime * .16, f * .22)).r,
          n2 = texture(uCloud, vec3(an * 2.1 + f * .1, lr * .95 - uTime * .34, f * .5 + .3)).g,
          n3_ = texture(uCloud,
                        vec3(p / (ym + 3.) * .16 + vec2(0., uTime * .05), f * .35 + uTime * .03))
                    .r,
          n4 = texture(uCloud, vec3(p / (ym + 3.) * .55 + vec2(0., uTime * .12), f * .7)).g;
    float n = n1 * .20 + n2 * .10 + n3_ * .45 + n4 * .25;
    float de = smoothstep(.56 - .34 * a, .80 - .30 * a, n) * a * exp(-pow((f - .52) / .34, 2.));
    float k = de * min(ym * 1.45 / float(N) / mu, 46.) * (.05 + 1.6 / (uFa.x + 1.2));
    float al = 1. - exp(-k);
    C += tr * al * heat(uFa.z * (.26 + 1.7 * n * n) * (.36 + 1.10 * co)) * 1.25;
    tr *= 1. - al;
    if (tr < .02)
      break;
  }
  return vec4(C / uExpo, 1. - tr);
}

${WALL}

void main() {
  vec4 f = uInvVP * vec4(vUv * 2. - 1., 1., 1.);
  vec3 d = normalize(f.xyz / f.w - uCam);
  if (d.y < -.03) {
    gl_FragColor = vec4(0.);
    return;
  }
  d.y = max(d.y, .0003);
  d = normalize(d);
  vec4 a = fallNear(d), b = wall(d, 0.);
  gl_FragColor = vec4(a.rgb * (1. - b.a) + b.rgb, 1. - (1. - a.a) * (1. - b.a));
}
`;

// Drawn twice, once for the sky and once with RIVER set, each over its own part of the screen. In one
// shader, Direct3D works out both for every pixel, which more than doubles the cost. With CITY set it
// draws the small picture of the city that the water reflects.
export const GROUND_FS =
  HEAD +
  PLANET +
  /* glsl */ `
uniform mat4 uInvVP;
uniform vec3 uCam;
uniform sampler2D tPano, tPl, tProbe, tCity, cA, cE, cM, cD;
uniform vec4 uPl;
uniform vec3 uRt, uFw;
uniform float uSpan, uStars, uPix, uHaze, uSea, uEro, uWind, uUnder;
uniform vec4 uFa, uWa;
uniform vec3 uLamp;
uniform sampler2D tFire;
uniform float uFire;

vec3 pb(float i) {
  return texture2D(tProbe, vec2((i + .5) / 8., .5)).rgb;
}

vec3 hazeC(float yaw) {
  return texture2D(tPano, vec2(yaw / YAW * .5 + .5, .13)).rgb;
}

vec4 city(vec3 d, float lod) {
  float yaw = atan(d.x, -d.z), el = asin(clamp(d.y, -1., 1.));
  vec2 uv = vec2(yaw / uSpan + .5, (el * 57.29578 + 1.) / 16.);
  float er = 0.;
  if (uEro > .001) {
    er = texture(uCloud, vec3(uv * vec2(26., 3.4), uEro * .35)).r * .55 +
         texture(uCloud, vec3(uv * vec2(90., 11.), .4)).g * .45;
    uv += vec2((er - .5) * .020, -.055 * er) * uEro * uEro;
  }
  if (uv.y > .998 || uv.y < 0. || abs(uv.x - .5) > .499)
    return vec4(0.);
  vec3 M = textureLod(cM, uv, lod).rgb;
  float al = M.b;
  if (lod < .01)
    M = texture2D(cM, uv).rgb;
  al = M.b;
  float fr = 0.;
  if (uEro > .001) {
    float th = uEro * 1.25 + uv.y * .35 * uEro - .12;
    fr = smoothstep(th + .10, th, er) * smoothstep(0., .25, uEro);
    al *= smoothstep(th - .06, th + .02, er);
  }
  if (al < .004)
    return vec4(0.);
  vec3 A = lod < .01 ? texture2D(cA, uv).rgb : textureLod(cA, uv, lod).rgb;
  vec3 E = lod < .01 ? texture2D(cE, uv).rgb : textureLod(cE, uv, lod).rgb;
  vec2 D = lod < .01 ? texture2D(cD, uv).rg : textureLod(cD, uv, lod).rg;
  A = A * A * 1.6;
  E = E * E * E * 6.;
  float S = M.r * M.r * 5., P = M.g * M.g * 2.;
  vec3 ch = A / max(dot(A, vec3(.33)), .02);
  float km = exp2(D.r * 8.) * .045;
  vec3 sun = pb(2.), amb = pb(4.) * .62 + pb(1.) * .38, pl = pb(3.);
  vec3 c = A * (amb * .95 + pl * .62) + S * ch * sun * .40 + P * ch * pl * 1.1;
  // the grid fails block by block
  float id = D.g;
  float on = step(uBlackout * 1.08, fract(id * 7.31 + .13));
  float fl = mix(
      1., step(.4, h21(vec2(floor(uTime * 11.), floor(id * 91.)))),
      smoothstep(.10, .0, abs(fract(id * 7.31 + .13) - uBlackout * 1.08)) * step(.01, uBlackout));
  on = mix(on * fl, 1. - uBlackout, step(D.g, .012));
  c += pow(E, vec3(1.12, 1.2, 1.28)) * on * .115;
  float hz = 1. - exp(-km * (uHaze));
  c += heat(1.25) * fr * 1.6 / uExpo;
  c = mix(c, hazeC(yaw) * 1.0 + vec3(1., .5, .22) * .002 * (1. - uBlackout), hz);
  return vec4(c * al, al);
}

// the city as the water sees it: read from the small picture drawn once per frame
vec4 mirrored(vec3 d) {
  vec2 uv = vec2(atan(d.x, -d.z) / uSpan + .5, (asin(clamp(d.y, -1., 1.)) * 57.29578 + 1.) / 16.);
  if (uv.y > .998 || abs(uv.x - .5) > .499)
    return vec4(0.);
  return texture2D(tCity, uv);
}

vec3 stars(vec3 d) {
  vec3 o = vec3(0.);
  for (int k = 0; k < 2; k++) {
    float s = k == 0 ? 90. : 190.;
    vec3 p = d * s, i = floor(p);
    float r = h31(i + float(k) * 17.);
    if (r > .972) {
      vec3 c = i + .5 + (vec3(h31(i + 1.), h31(i + 2.), h31(i + 3.)) - .5) * .7;
      float q = length(normalize(c) - d) * s;
      float b = (r - .972) / .028;
      float tw = .75 + .25 * sin(uTime * (3. + r * 40.) + r * 900.);
      o += exp(-q * q * 900. / max(uPix * uPix * s * s * 400., 1.)) * pow(b, 3.) * tw *
           mix(vec3(1., .8, .6), vec3(.7, .82, 1.), h31(i + 5.)) * (k == 0 ? 1. : .5);
    }
  }
  return o * .10;
}

// A flat picture stretches a ball that sits high above the lens axis into an egg. The eye sees a
// circle, so the planet is drawn through a lens of its own, centred on it: stereographic, which
// keeps every sphere round.
vec3 toPlanet(vec3 d) {
  float z = max(dot(d, uFw), 1e-3);
  vec2 q = vec2(dot(d, uRt), d.y) / z - uPl.xy;
  float r = length(q), k = r / (2. * uPl.z), th = 2. * atan(k);
  gPx = uD * max(cos(th), .05) * uPix / (uPl.z * (1. + k * k)) * 1.1;
  vec3 X = normalize(cross(uPd, vec3(0., 1., 0.))), Y = cross(X, uPd);
  q /= max(r, 1e-5);
  return uPd * cos(th) + (X * q.x + Y * q.y) * sin(th);
}

${FALL_FAR}

${WALL}
vec4 gCity;  // sampled once per pixel, before any branch, so the waterline keeps clean edges

vec3 above(vec3 d, float q) {
  vec4 s = texture2D(tPano, toP(d));
  vec4 p;
  if (q < .5) {
    vec3 e = toPlanet(d);
    p = uShade < .002 ? vec4(0., 0., 0., 1.) : uBoom < .999 ? planet(e, 0.) : vec4(0.);
    p.rgb *= uShade;
    gPx = 0.;
    float l = max(p.r, max(p.g, p.b)) * uExpo;
    if (l > .45)
      p.rgb *= (.45 + (l - .45) / (1. + (l - .45) * .52)) / l;
    if (uBoom > 0.)
      p = p * (1. - uBoom) + blast(e);
  } else
    p = texture2D(tPl, toP(d));
  vec3 c = s.rgb * (1. - .7 * uBoom * p.a * s.a) + p.rgb * s.a;
  if (q < .5) {
    if (p.a < .5)
      c += stars(d) * uStars * s.a * s.a * (1. - p.a);
    float sd = acos(clamp(dot(d, uSun), -1., 1.));
    if (p.a < .5)
      c += pb(2.) * smoothstep(.0050, .0040, sd) * 60. * s.a;
  }
  if (uFire > .5) {
    if (q < .5) {
      vec2 fx = 1. / vec2(textureSize(tFire, 0));
      vec4 fa = (texture2D(tFire, vUv + fx * vec2(1.1, .5)) +
                 texture2D(tFire, vUv + fx * vec2(-.5, 1.1)) +
                 texture2D(tFire, vUv + fx * vec2(-1.1, -.5)) +
                 texture2D(tFire, vUv + fx * vec2(.5, -1.1)) + texture2D(tFire, vUv)) *
                .2;
      c = c * (1. - fa.a) + fa.rgb;
    } else {
      vec4 fa = fall(d, q);
      c = c * (1. - fa.a) + fa.rgb;
      vec4 wa = wall(d, q);
      c = c * (1. - wa.a) + wa.rgb;
    }
  }
  vec4 k = q < .5 ? gCity : mirrored(d);
  return c * (1. - k.a) + k.rgb;
}

float wh(vec2 p, float oct) {
  float t = uTime;
  float h = 0.;
  h += (texture(uNoise, vec3(p * .0085 + vec2(t * .006, t * .004), t * .010)).r - .5) * 1.5 * uSea;
  h += (texture(uNoise, vec3(p * vec2(.030, .022) + vec2(-t * .012, t * .015), t * .020 + .3)).r -
        .5) *
       .62;
  if (oct > 1.5)
    h += (texture(uNoise, vec3(p * vec2(.105, .085) + vec2(t * .05, t * .035), t * .05 + .6)).r -
          .5) *
         .20;
  if (oct > 2.5)
    h += (texture(uNoise, vec3(p * .36 + vec2(-t * .11, t * .09), t * .11)).r - .5) * .060;
  return h;
}

#ifdef CITY

void main() {
  float yaw = (vUv.x - .5) * uSpan, el = (vUv.y * 16. - 1.) / 57.29578;
  gl_FragColor = city(vec3(sin(yaw) * cos(el), sin(el), -cos(yaw) * cos(el)), 1.3);
}
#else

void main() {
  vec4 f = uInvVP * vec4(vUv * 2. - 1., 1., 1.);
  vec3 d = normalize(f.xyz / f.w - uCam);
  vec3 c;
  gCity = city(d, 0.);
#ifndef RIVER
  if (d.y <= -.0006)
    discard;
  d.y = max(d.y, .0003);
  d = normalize(d);
  c = above(d, 0.);
#else
  if (d.y > -.0006)
    discard;
  {
    vec4 near = gCity;
    float t = 9. / -d.y;
    vec2 p = vec2(d.x, d.z) * t;
    float fp = uPix * t / max(-d.y, .004);
    float oct = t < 90. ? 3. : t < 420. ? 2. : 1.;
    float e = clamp(fp * .25, .05, 30.);
    float h0 = wh(p, oct), hx = wh(p + vec2(e, 0.), oct), hy = wh(p + vec2(0., e), oct);
    vec2 g = vec2(hx - h0, hy - h0) / e;
    g *= 1.15;
    float lost = .055 + .085 * smoothstep(20., 900., t) +
                 .07 * uWind;  // slope the pixel cannot resolve becomes roughness
    float j = h21(gl_FragCoord.xy + fract(uTime) * 61.);
    vec3 R = vec3(0.);
    float w = 0.;
    for (int i = 0; i < WS; i++) {
      float a = (float(i) + j) / float(WS);
      float s = (a * 2. - 1.);
      s = s * abs(s) * 2.2 * lost;
      float s2 = (h21(gl_FragCoord.xy + float(i) * 7.7) - .5) * lost * .45;
      vec2 dirv = normalize(vec2(d.x, d.z));
      vec2 gg = g + dirv * s + vec2(-dirv.y, dirv.x) * s2;
      vec3 n = normalize(vec3(-gg.x, 1., -gg.y));
      vec3 r = reflect(d, n);
      if (r.y < .002)
        r.y = .002 + abs(r.y) * .4;
      r = normalize(r);
      float co = max(-dot(d, n), 0.);
      float F = .02 + .98 * pow(1. - co, 5.);
      F = mix(F, .55, smoothstep(300., 2500., t) * .35);
      vec3 q = above(r, 1.3);
      R += min(q, vec3(6.)) * F;
      w += 1.;
    }
    R /= w;
    vec3 amb = pb(4.);
    vec3 deep = vec3(.010, .021, .024) * (amb + pb(3.) * .2);
    c = deep + R;
    // wind flattens the swell and tears it into streaks
    if (uWind > .001) {
      float w1 = n3(vec3(p.x * .13, p.y * .016 + uTime * .9, .2)),
            w2 = n3(vec3(p.x * .52, p.y * .055 + uTime * 2.1, .7));
      float fo = smoothstep(.50, .78, w1 * .6 + w2 * .5) * uWind * exp(-t * .0016);
      c = mix(c, (amb * .7 + pb(3.) * .5) * .40, fo * .42);
    }
    // our own crust splitting: light comes up through the river
    if (uUnder > .001) {
      vec2 u = p * .0052;
      float r1 = 1. - abs(texture(uCloud, vec3(u, .31)).r * 2. - 1.),
            r2 = 1. - abs(texture(uCloud, vec3(u * 3.1, .77)).r * 2. - 1.);
      float wd = mix(.024, .095, uUnder * uUnder);
      float cr = smoothstep(1. - wd, 1., r1 + (h0) * .02) +
                 .55 * smoothstep(1. - wd * .8, 1., r2) * smoothstep(.75, .96, r1);
      float gl = pow(smoothstep(.55, 1., r1), 3.);
      c += (heat(.62 + .42 * uUnder + .35 * cr * uUnder) * cr * (.9 + .5 * uUnder) * uUnder +
            vec3(1., .24, .07) * gl * .42 * uUnder * uUnder) /
           uExpo;
    }
    float km = t * .001;
    c = mix(c, hazeC(atan(d.x, -d.z)), 1. - exp(-km * uHaze * .8));
    c = c * (1. - near.a) + near.rgb;
  }
#endif
  gl_FragColor = vec4(c * uExpo, 1.);
}
#endif
`;
// the blast as one picture: glowing crust, then fire in front of it; alpha says how much sky it hides
export const BOOM_FS = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tS, tV;
uniform float uFade;

void main() {
  vec4 s = texture2D(tS, vUv), v = texture2D(tV, vUv);
  float cv = clamp(1. - s.a / 1e4, 0., 1.);
  vec3 c = s.rgb * v.a + v.rgb;
  gl_FragColor = (c.r >= 0. && c.g >= 0. && c.b >= 0. && c.r < 1e4)
                     ? vec4(c, 1. - v.a * (1. - cv)) * uFade
                     : vec4(0.);
}
`;
export const FAR_FS = `
precision highp float;

void main() {
  gl_FragColor = vec4(0., 0., 0., 1e4);
}
`;
export const BOLIDE_VS = /* glsl */ `
attribute vec4 aS;
uniform float uTime, uK;
varying float vA, vX, vY;

void main() {
  float per = 7. + aS.x * 9.;
  float ph = uTime / per + aS.y;
  float t = fract(ph);
  float n = floor(ph);
  float rx = fract(sin((n + aS.z) * 91.7) * 4371.3), ry = fract(sin((n + aS.w) * 57.3) * 2371.9);
  float yaw = (rx - .5) * 2.2, el = .30 + .75 * ry;
  vec3 a = vec3(sin(yaw) * cos(el), sin(el), -cos(yaw) * cos(el));
  vec3 dir = normalize(vec3((aS.z - .5) * 1.1, -.75, (aS.x - .5) * .3));
  float k = t * 4.2;
  float tr = min(k, 1.);
  vec3 h = normalize(a + dir * tr * (.22 + .25 * aS.x)),
       b = normalize(a + dir * max(tr - .16 - .18 * aS.w, 0.) * (.22 + .25 * aS.x));
  vec3 p = mix(h, b, position.x);
  vec3 sd = normalize(cross(h - b + 1e-4, p));
  p += sd * position.y * (.0009 + .0016 * aS.x * aS.x) * (1. - .35 * position.x);
  vX = position.x;
  vY = position.y;
  vA = smoothstep(0., .08, k) * (1. - smoothstep(1., 2.2, k)) * step(aS.z, (uK - .40) * 1.9) *
       (k > 1. ? .35 : 1.) * smoothstep(.13, .24, min(h.y, b.y));
  gl_Position = projectionMatrix * viewMatrix * vec4(p * 60. + cameraPosition, 1.);
}
`;
export const BOLIDE_FS = /* glsl */ `
precision highp float;
varying float vA, vX, vY;

void main() {
  float h = pow(1. - vX, 2.2);
  float s = exp(-vY * vY * 5.);
  float hd = exp(-vX * vX * 900.);
  gl_FragColor = vec4((vec3(1., .50, .22) * h * 1.4 + vec3(1., .92, .8) * hd * 7.) * s * vA, 1.);
}
`;
