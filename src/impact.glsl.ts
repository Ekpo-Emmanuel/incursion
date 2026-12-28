// The collision, drawn from a particle simulation: fields hold log density and log temperature over (|x|, r, time).
const HEAD = /* glsl */ `
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
uniform sampler3D uFld, uNoise, uCloud;
uniform sampler2D uSurf, uTrk;
uniform float uFr, uNF, uL, uTime, uTs;
#define PI 3.14159265

float sat(float x) {
  return clamp(x, 0., 1.);
}

float n3(vec3 p) {
  return texture(uNoise, p).r;
}

float h31(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// black-body colour and brightness, exposed for the screen
vec3 bb(float T) {
  float t = clamp(T, 600., 40000.) / 1000.;
  vec3 c;
  c.r = t < 6.6 ? 1. : 1.29 * pow(t * 10. / 10. - 0., -.1332) * .98;
  c.g = t < 6.6 ? clamp(.39 * log(t * 10.) - .632, 0., 1.) : 1.13 * pow(t, -.0755);
  c.b = t > 6.6 ? 1. : t < 1.9 ? 0. : clamp(.5432 * log(t * 10. - 10.) - 1.196, 0., 1.);
  c = pow(c, vec3(2., 2.7, 2.9));
  float L = pow(clamp(t / 3.6, 0., 2.6), 2.3);
  return c * L * (1. - smoothstep(1.1, .7, t) * .96);
}
`;
export const CRUST_VS =
  HEAD +
  /* glsl */ `
uniform float uSide, uOne;
varying vec3 vD, vW, vP;
varying float vTmp, vStr, vTh;

vec4 sf(float th, float f) {
  return texture2D(uSurf, vec2((th * 96. - .0) / 96., (f + .5) / uNF));
}

void main() {
  vec3 d = normalize(position);
  float th = acos(clamp(d.x, -1., 1.)) / PI;
  float ut = clamp(th, .5 / 96., 95.5 / 96.);
  vec4 s = sf(ut, uFr);
  vec4 a = sf(max(ut - .012, .5 / 96.), uFr), b = sf(min(ut + .012, 95.5 / 96.), uFr);
  vec4 a0 = sf(max(ut - .012, .5 / 96.), 0.), b0 = sf(min(ut + .012, 95.5 / 96.), 0.);
  float st = length(b.xy - a.xy) / max(length(b0.xy - a0.xy), 1e-3);
  vec4 s0 = sf(ut, 0.);
  float hoop = (s.y + .06) / (s0.y + .06);
  vStr = max(st, 1.) * max(hoop, 1.) - 1.;
  vTmp = s.z;
  vTh = th;
  vec2 rd = normalize(d.yz + 1e-5);
  float sx = s.x, r = s.y;
  if (uOne < .5)
    sx = min(sx, -.004);
  float grow = smoothstep(.15, 2.5, vStr);
  float n = (n3(d * 1.4) - .5) * 1.3 + (n3(d * 4.2) - .5) * .7;
  // pre-shock the sphere is exact; the sim surface only offsets it
  vec2 rest = vec2(uOne > .5 ? d.x : d.x - 1.015, length(d.yz));
  vec2 sim = vec2(sx, r) / .984;
  vec2 r0 = vec2(s0.x, s0.y) / .984;
  vec2 q = mix(rest + (sim - r0), sim * (1. + .06 * n), smoothstep(.2, 1.4, vStr));
  q *= 1. + n * .16 * grow;
  vec3 p = vec3(q.x, rd * max(q.y, 0.));
  if (uOne < .5)
    p.x = min(p.x, -.002);
  vD = d;
  vP = p;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const CRUST_FS =
  HEAD +
  /* glsl */ `
uniform sampler2D tDay, tNight, tBrc;
uniform mat3 uTex, uToWorld;
uniform vec3 uSun, uAtm, uGlowPos;
uniform float uGlow, uTheirs, uOne, uCrackT;
varying vec3 vD, vW, vP;
varying float vTmp, vStr, vTh;

vec2 eq(vec3 d) {
  return vec2(atan(d.z, -d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
}

void main() {
  vec3 V = normalize(cameraPosition - vW);
  vec3 d = normalize(vD);
  float hot = smoothstep(1500., 3600., vTmp);
  // rock tears where it is stretched: big rifts first, then shreds
  vec3 wq = d + (vec3(n3(d * 3.), n3(d * 3. + .3), n3(d * 3. + .6)) - .5) * .16;
  float c1 = texture(uCloud, wq * .55).r, c2 = texture(uCloud, wq * 1.7 + .3).r,
        c3 = texture(uCloud, wq * 5.3 + .6).r;
  float rid = 1. - abs(c1 * 2. - 1.);
  float web = max(rid * .96 + .04 * c3, (1. - abs(c2 * 2. - 1.)) * .93);
  float run = uOne > .5 ? 0. : smoothstep(.12, -.10, vTh - uTs * 1.75) * step(.02, uTs);
  float body = c1 * .34 + c2 * .38 + c3 * .28;
  float tear = uOne > .5 ? sat(vStr * .55) : sat(vStr * .42);
  float hole = step(.02, tear) * max(smoothstep(1.0 - tear * .42, 1.02 - tear * .38, web),
                                     smoothstep(tear * 1.02 - .06, tear * 1.02 - .12, body));
  if (tear > .985 || hole > .6)
    discard;
  vec3 Ng = cross(dFdx(vW), dFdy(vW));
  Ng /= max(length(Ng), 1e-12);
  if (dot(Ng, V) < 0.)
    Ng = -Ng;
  vec3 N0 = normalize(uToWorld * d);
  vec3 N = normalize(mix(N0, Ng, smoothstep(.12, .6, vStr)));
  vec3 q = normalize(uTex * d);
  vec2 uv = eq(q), u2 = vec2(fract(uv.x + .5) - .5, uv.y);
  vec2 gx = dFdx(uv), gy = dFdy(uv), hx = dFdx(u2), hy = dFdy(u2);
  if (dot(hx, hx) + dot(hy, hy) < dot(gx, gx) + dot(gy, gy)) {
    gx = hx;
    gy = hy;
  }
  vec3 day = textureGrad(tDay, uv, gx, gy).rgb, ni = textureGrad(tNight, uv, gx, gy).rgb,
       br = textureGrad(tBrc, uv, gx, gy).rgb;
  float water = 1. - smoothstep(.25, .55, br.g);
  if (uTheirs > .5) {
    float l = dot(day, vec3(.3, .59, .11));
    day = mix(mix(vec3(l), day, .55) * vec3(1.18, .8, .62),
              mix(vec3(l), day, .7) * vec3(1.05, .86, 1.18), water);
  }
  float nl = dot(N, uSun);
  vec3 sc = mix(vec3(1.35, .62, .38), vec3(1.38, 1.3, 1.2), smoothstep(-.02, .42, nl));
  float gf;
  if (uOne > .5) {
    vec3 L = uGlowPos - vW;
    float dd = dot(L, L);
    gf = max(dot(N, L / sqrt(dd)) * .8 + .2, 0.) * uGlow / (dd * 1.2 + .15);
  } else {
    vec2 rd = normalize(vP.yz + 1e-5);
    float rj = .12 + uTs * 6.;
    float rr = length(vP.yz);
    vec3 em = vec3(0., rd * (rr + .22 + .5 * sat(uTs * 2.)));
    vec3 l = em - vP;
    float dd = dot(l, l);
    gf = max(dot(normalize(mix(d, normalize(transpose(uToWorld) * N), .5)), l / sqrt(dd)) * .75 +
                 .25,
             0.) *
         uGlow * .62 / (dd * 2.2 + .12) *
         smoothstep(rj * 1.15 + .1, rj * .8, rr * .85 + .55 * max(-vP.x - .1, 0.));
  }
  // the flash arrives before the shock: air is stripped, seas flash to steam, land chars and
  // catches
  float heatL = smoothstep(.10, .75, gf) * smoothstep(.0, .25, uTs);
  float cl = smoothstep(.12, .85, br.b);
  float steam = smoothstep(.12, .5, gf) * (1. - smoothstep(.5, 1.4, gf)) * water *
                smoothstep(.35, .62, c2 + c3 * .3);
  cl = max(cl * (1. - smoothstep(.25, .8, gf)), steam);
  float ch = max(heatL, smoothstep(.02, .35, vStr));
  day = mix(day, vec3(.05, .036, .032) * (.5 + c2 * 1.3), ch * .88);
  vec3 lit = day * day * 1.15 + day * .32;
  vec3 col = lit * max(nl, 0.) * sc;
  col = mix(col, vec3(.92) * sc * max(nl, 0.), cl * .88);
  col += ni * ni * (1. - smoothstep(-.14, .1, nl)) * (1. - cl * .8) * 5. *
         (1. - smoothstep(.02, .12, gf));
  col += mix(lit + .05, vec3(.8), cl * .9) * vec3(1., .62, .36) * gf * 1.25;
  float rim = pow(1. - max(dot(N0, V), 0.), 3.2);
  col += uAtm * rim * smoothstep(-.25, .5, nl) * (1. - smoothstep(.05, .4, gf)) *
         (1. - smoothstep(.02, .3, vStr));
  // burning ground, molten rock, and light through the rifts, at the simulated temperature
  float em = smoothstep(.45, .75, c2 * .6 + c3 * .5) * heatL;
  col += vec3(1., .20, .035) * em * .34 * (1. - water * .75);
  float T = min(vTmp * .6, 6500.) * (.72 + .5 * body);
  col += bb(T) * hot * 1.1;
  float edge = step(.02, tear) *
               smoothstep(.0, .6, hole + smoothstep(.93 - tear * .42, 1.0 - tear * .38, web) * .55);
  col += bb(2600. + 2600. * sat(tear * 1.5)) * edge * (.7 + .6 * c3);
  if (uCrackT > .0) {
    float k = smoothstep(1. - uCrackT * .10, 1., web);
    col += bb(2000. + 1900. * uCrackT) * k * sat(uCrackT * 1.4) * .8;
  }
  if (run > .0) {
    float w = run * (.35 + .65 * c3);
    col += bb(2100. + 1700. * run) * smoothstep(.985 - .07 * run, 1., web) * w * 1.5;
  }
  gl_FragColor = vec4(col, length(cameraPosition - vW));
}
`;
export const SPLASH_VS =
  HEAD +
  /* glsl */ `
attribute vec4 aS;
uniform float uPx, uOne;
uniform vec3 uC;
varying float vT, vA;

vec4 tk(float i, float f) {
  return texture2D(uTrk, vec2((i + .5) / 256., (f + .5) / uNF));
}

void main() {
  float id = floor(aS.x * 256.);
  float lag = (aS.w - .5) * 1.2;
  vec4 t = tk(id, clamp(uFr + lag, 0., uNF - 1.)), t0 = tk(id, 0.);
  float ph = aS.y * 6.28318;
  float sg = aS.z > .5 ? 1. : -1.;
  vec2 q = t.xy * (.93 + .16 * fract(aS.w * 7.3)) * 1.016;
  float mv = length(t.xy - t0.xy);
  vec3 p = vec3(q.x * sg, cos(ph) * q.y, sin(ph) * q.y);
  p += (vec3(n3(p * .35 + aS.xyz), n3(p * .35 + 3. + aS.yzx), n3(p * .35 + 7.)) - .5) * .30 *
       min(mv, 3.);
  vT = max(t.z, 900.) * (.55 + .45 * fract(aS.w * 3.7));
  vA = smoothstep(.12, .7, mv) * smoothstep(.10, .0, t.w - .02);
  if (uOne > .5 && (p.x + uC.x) * sign(uC.x) < .05)
    vA = 0.;
  vec4 mvp = viewMatrix * modelMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mvp;
  float sz = .0045 + .016 * pow(fract(aS.w * 11.), 6.);
  gl_PointSize = clamp(uPx * sz / max(-mvp.z, .1), 1., uPx * .012) * step(.02, vA);
}
`;
export const SPLASH_FS =
  HEAD +
  /* glsl */ `
varying float vT, vA;

void main() {
  vec2 p = gl_PointCoord * 2. - 1.;
  float d = exp(-dot(p, p) * 3.5);
  gl_FragColor = vec4(min(bb(min(vT * .45 + 700., 5200.)), vec3(3.)) * d * vA * .8, 0.);
}
`;
export const FIRE_FS =
  HEAD +
  /* glsl */ `
varying vec2 vUv;
uniform mat4 uInvVP;
uniform vec3 uCam, uSun, uC;
uniform mat3 uAxis;
uniform sampler2D tDepth;
uniform float uJit, uOne, uFade, uOther, uMix;
uniform sampler2D tPrev;

vec2 fld(vec3 p) {
  float f = (uFr + .5) / uNF;
  vec2 q = vec2(abs(p.x), length(p.yz)) / uL;
  if (q.x > .995 || q.y > .995)
    return vec2(0.);
  vec2 o = texture(uFld, vec3(q, f)).rg;
  return vec2(exp2(o.r * 19. - 16.) - 1.6e-5, 300. * exp2(o.g * 9.));
}

vec2 sph(vec3 o, vec3 d, float r) {
  float b = dot(o, d), k = b * b - dot(o, o) + r * r;
  if (k < 0.)
    return vec2(1e5, -1e5);
  k = sqrt(k);
  return vec2(-b - k, -b + k);
}

void main() {
  vec4 f = uInvVP * vec4(vUv * 2. - 1., 1., 1.);
  vec3 wd = normalize(f.xyz / f.w - uCam);
  vec3 d = uAxis * wd, o = uAxis * uCam - uC;
  vec3 sun = uAxis * uSun;
  vec2 b = sph(o, d, uL * 1.18);
  float far = texture2D(tDepth, vUv).a;
  if (b.y < 0. || b.x > b.y) {
    gl_FragColor = mix(texture2D(tPrev, vUv), vec4(0., 0., 0., 1.), uMix);
    return;
  }
  float t0 = max(b.x, 0.), t1 = min(b.y, far);
  if (t1 <= t0) {
    gl_FragColor = mix(texture2D(tPrev, vUv), vec4(0., 0., 0., 1.), uMix);
    return;
  }
  const int N = STEPS;
  float j = fract(h31(vec3(gl_FragCoord.xy, 1.7)) + uJit);
  float T = 1.;
  vec3 C = vec3(0.);
  float sc = 1. / uL;
  float grow = smoothstep(2.0, 7., uL);
  float dt = (t1 - t0) / float(N);
  float t = t0 + dt * j;
  for (int i = 0; i < N; i++) {
    vec3 p = o + d * t;
    // turbulence the simulation is too coarse to carry, stretched along the outflow
    float r = length(p.yz);
    vec2 rd = p.yz / max(r, 1e-3);
    vec3 s =
        vec3(p.x * 1.25, rd * (.55 + .34 * r)) * mix(.42, .20, grow) + vec3(0., -rd * uTs * .055);
    if (uOne > .5) {
      float R = length(p);
      vec3 e = p / max(R, 1e-3);
      s = e * ((.62 + .36 * R) * mix(.62, .27, grow) - uTs * .055) + .13;
    }
    vec3 w =
        vec3(texture(uCloud, s).r, texture(uCloud, s.yzx + .37).r, texture(uCloud, s.zxy + .71).r) -
        .45;
    vec3 q = p + w * mix(.10, .75, grow) * (.35 + .5 * r * sc * 2.);
    vec2 v = fld(q);
    float young = smoothstep(.55, 1.5, uTs);
    float wt = max(smoothstep(2200., 5200., v.y), young);
    v.x *= wt *
           mix(smoothstep(8e-4, 6e-3, v.x), smoothstep(6e-5, 6e-4, v.x), smoothstep(.6, 2.2, uTs));
    if (uOne > .5) {
      float sd = (p.x + uC.x) * sign(uC.x);
      v.x *= smoothstep(-.02, .10, sd) * (1. + 1.2 * exp(-sd * 2.5));
    }
    if (v.x > 1e-5) {
      float n = texture(uCloud, s * 1.9 + .2).r * .6 + texture(uCloud, s * 4.6 + .5).g * .4;
      float fine = texture(uCloud, s * 11.).g;
      float am = smoothstep(.10, .0015, v.x);
      float m = mix(1., exp((n - .52) * 17. + (fine - .62) * 4.), am);
      float rho = v.x * m;
      // thin outer gas radiates its heat away and condenses; only the deep interior stays white
      float skin = (1750. + 4300. * pow(sat(n * 1.25 - .24), 1.9)) *
                   mix(.35, 1., sat(v.y / 9000.)) * mix(1.12, .62, smoothstep(.8, 5.5, uTs));
      float Te = mix(min(v.y * .62, 9000.), skin * mix(1.16, 1., young),
                     max(sat(am * 1.25), smoothstep(.12, .75, T)));
      float cold = smoothstep(2300., 1300., Te) * am * young;
      float k = rho * (170. + 1500. * cold);
      float a = 1. - exp(-k * dt * .72);
      vec3 em = min(bb(Te), vec3(2.4));
      if (am > .2) {
        float sd = fld(q + sun * .05 * uL).x;
        vec3 al = vec3(.32, .26, .23);
        float ph = .35 + .65 * pow(max(dot(d, sun) * .5 + .5, 0.), 3.);
        em += al *
              (vec3(1.25, 1.12, 1.) * exp(-sd * 500.) * .22 * ph +
               vec3(1., .42, .18) * .22 / (.3 + dot(p, p) * .35)) *
              am * young;
      }
      C += T * a * em;
      T *= 1. - a;
      if (T < .012) {
        T = 0.;
        break;
      }
    }
    t += dt * (v.x > 1e-5 ? .72 : 1.45);
    if (t > t1)
      break;
  }
  vec4 oo = vec4(C * uFade, mix(1., T, uFade));
  if (!(oo.r >= 0. && oo.g >= 0. && oo.b >= 0. && oo.a >= 0.))
    oo = vec4(0., 0., 0., 1.);
  gl_FragColor = mix(texture2D(tPrev, vUv), oo, uMix);
}
`;
