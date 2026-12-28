// Shared GLSL ---------------------------------------------------------------
export const COMMON = /* glsl */ `
precision highp float;
precision highp sampler3D;
precision highp sampler2D;
uniform sampler3D uNoise;
#define PI 3.14159265

float sat(float x) {
  return clamp(x, 0., 1.);
}

float h11(float p) {
  p = fract(p * .1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float h31(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 h33(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float n3(vec3 p) {
  return texture(uNoise, p).r;
}

float fbm3(vec3 p) {
  return n3(p) * .55 + n3(p * 2.03 + .37) * .28 + n3(p * 4.1 + .71) * .17;
}

vec3 heat(float t) {
  t = max(t, 0.);
  return pow(vec3(t), vec3(1.05, 2.0, 3.0)) * vec3(1., .66, .52);
}

mat3 rotAxis(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1. - c;
  return mat3(c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
              a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
              a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}

// half distance between the two centres, t seconds after contact
float crush(float t) {
  return 1. - .44 * (1. - exp(-max(t, 0.) * .15));
}
`;

// Squash against the shared mid-plane, plus the piled-up lip around it
export const DEFORM = /* glsl */ `
uniform float uH, uSq, uTide;

vec3 deform(vec3 p) {
  float k = .045;
  p.x += uTide * pow(max(p.x, 0.), 6.) * .05;
  if (uSq > 0.001) {
    float z = uH - p.x;
    float sp = .5 * (z + sqrt(z * z + k * k));
    float over = sp - z;
    float r = max(length(p.yz), 1e-4);
    vec2 rd = p.yz / r;
    float n = n3(vec3(rd * .9, uH * .35)) - .5;
    float lq = (sp - .05) / .11;
    float lip = exp(-lq * lq);
    float rc = sqrt(max(1. - uH * uH, 0.));
    r += over * .55 * smoothstep(0., .5, r) +
         lip * (.10 + .22 * n) * uSq * smoothstep(.0, .4, rc) * smoothstep(rc * .45, rc, r);
    p.x = uH - sp;
    p.yz = rd * r;
  }
  return p;
}
`;

export const PLANET_VS =
  COMMON +
  DEFORM +
  /* glsl */ `
attribute vec3 aC;
attribute float aDepth;
attribute float aEdge;
uniform float uClock, uPlane, uCrackV;
varying vec3 vDir, vW, vL;
varying float vDepth, vEdge, vAng, vTT, vHeatD;
varying vec4 vRot;

void main() {
  vec3 rnd = h33(aC * 71.3 + 3.1);
  vec3 dir = normalize(position);
  float inner = .80 + .08 * rnd.x + .07 * (n3(dir * 1.7) - .5);
  vec3 p = dir * mix(1., inner, aDepth);
  float ang = acos(clamp(aC.x, -1., 1.)) / PI;
  p = deform(p);
  vec3 c = deform(aC * .94);
  float start = 3.2 + ang * 6.5 + rnd.y * 1.6;
  float tt = max(uClock - start, 0.);
  float lift = tt * tt / (tt + 1.6);
  vec3 lat = vec3(0., normalize(aC.yz + 1e-4));
  vec3 v = normalize(aC * vec3(aC.x > 0. ? mix(1., .12, uPlane) : 1.05, 1., 1.) +
                     lat * (1. - ang) * .8 * uPlane + (rnd - .5) * .7);
  float sp = .16 + .30 * rnd.z * rnd.z + .12 * (1. - ang);
  vec3 ax = normalize(rnd - .5 + 1e-3);
  float an = lift * (.25 + .9 * rnd.x) * (rnd.y > .5 ? 1. : -1.);
  mat3 R = rotAxis(ax, an);
  float sc = 1. - .35 * smoothstep(2., 14., tt);
  p = R * (p - c) * sc + c + v * lift * sp * 1.5;
  vRot = vec4(ax, an);
  vL = p;
  vDir = dir;
  vDepth = aDepth;
  vEdge = aEdge;
  vTT = tt;
  vAng = acos(clamp(dir.x, -1., 1.)) / PI;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const PLANET_FS =
  COMMON +
  /* glsl */ `
uniform sampler2D tDay, tNight, tBrc;
uniform mat3 uTex;
uniform mat3 uToWorld;
uniform vec3 uSun, uAtm, uGlowPos, uGlowCol, uHazeCol;
uniform float uGlow, uClock, uH, uSq, uTime, uTheirs, uRed, uDark, uCloud, uHaze, uCool, uPlane;
varying vec3 vDir, vW, vL;
varying float vDepth, vEdge, vAng, vTT, vHeatD;
varying vec4 vRot;

vec2 eq(vec3 d) {
  return vec2(atan(d.z, -d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
}

void main() {
  vec3 V = normalize(cameraPosition - vW);
  float front = uClock / 10.;  // how far the fracture has run, contact to antipode
  float past = front - vAng;
  vec3 Ng = cross(dFdx(vW), dFdy(vW));
  Ng /= max(length(Ng), 1e-12);
  vec3 col;
  float cool = uCool;
  mat3 R = rotAxis(vRot.xyz, vRot.w);
  if (vDepth < .02) {
    vec3 d = normalize(uTex * vDir);
    vec2 uv = eq(d);
    vec2 uv2 = vec2(fract(uv.x + .5) - .5, uv.y);
    vec2 gx = dFdx(uv), gy = dFdy(uv), hx = dFdx(uv2), hy = dFdy(uv2);
    if (dot(hx, hx) + dot(hy, hy) < dot(gx, gx) + dot(gy, gy)) {
      gx = hx;
      gy = hy;
    }
    vec3 day = textureGrad(tDay, uv, gx, gy).rgb;
    vec3 night = textureGrad(tNight, uv, gx, gy).rgb;
    vec3 brc = textureGrad(tBrc, uv, gx, gy).rgb;
    float e = 1. / 1400.;
    float hxp = textureGrad(tBrc, uv + vec2(e, 0.), gx, gy).r - brc.r,
          hyp = textureGrad(tBrc, uv + vec2(0., e), gx, gy).r - brc.r;
    vec3 E = normalize(cross(vec3(0., 1., 0.), d) + 1e-5), No = cross(d, E);
    vec3 nT = normalize(d + (E * hxp - No * hyp) * 2.6);
    vec3 N0 = normalize(uToWorld * (R * (d * uTex)));
    vec3 N = normalize(uToWorld * (R * (nT * uTex)));
    float ndl0 = dot(N0, uSun), ndl = dot(N, uSun);
    float water = 1. - smoothstep(.25, .55, brc.g);
    // the other Earth: older, drier, a different hour of history
    if (uTheirs > .5) {
      float l = dot(day, vec3(.3, .59, .11));
      vec3 land = mix(vec3(l), day, .55) * vec3(1.18, .80, .62);
      vec3 sea = mix(vec3(l), day, .7) * vec3(1.05, .86, 1.18);
      day = mix(land, sea, water);
      night = night.bgr * vec3(.9, 1.0, 1.1);
    }
    // clouds, swept aside as the gap closes and stripped by the shock
    vec3 cd = d;
    float cs = uTime * .004;
    vec2 cuv = vec2(uv.x + cs, uv.y);
    float cl = smoothstep(.12, .85, textureGrad(tBrc, cuv, gx, gy).b);
    float near = smoothstep(.34, .0, vAng);
    float sw = n3(vDir * 2.3 + vec3(uTime * .01));
    cl *= 1. - uCloud * near * smoothstep(.2, .7, sw + near * .6);
    cl *= 1. - smoothstep(-.02, .10, past) * .92;
    vec3 sunE = normalize(uSun * uToWorld) * mat3(1.);
    float shc = smoothstep(.15, .9, textureGrad(tBrc, cuv + vec2(.0035, .0025), gx, gy).b);
    float dl = smoothstep(-.12, .35, ndl0);
    vec3 sunC = mix(vec3(1.35, .62, .38), vec3(1.38, 1.3, 1.2), smoothstep(-.02, .42, ndl0));
    sunC = mix(sunC, sunC * vec3(1.1, .72, .68), uRed * .75);
    float burn = smoothstep(.0, .22, past);
    float char_ = n3(vDir * 3.1) * .6 + n3(vDir * 7.) * .4;
    day = mix(day, vec3(.045, .03, .028) * (.5 + char_ * 1.5), burn * .80);
    vec3 lit = day * day * 1.15 + day * .32;
    col = lit * max(ndl, 0.) * sunC * (1. - shc * .55 * (1. - burn));
    // sun on water
    vec3 Hh = normalize(uSun + V);
    float fr = pow(1. - max(dot(N0, V), 0.), 4.);
    col += water * (1. - burn) * (1. - cl) * sunC *
           (pow(max(dot(N0, Hh), 0.), 160.) * .10 + pow(max(dot(N0, Hh), 0.), 30.) * .05) * dl;
    col += water * (1. - burn) * fr * uAtm * .10 * dl;
    // night side
    float flick =
        step(.35, h11(floor(uTime * 9.) + floor(uv.x * 90.) * 7. + floor(uv.y * 60.) * 13.));
    float edge = smoothstep(-.02, .03, vAng - uDark);
    float lights = edge * mix(1., flick, smoothstep(.09, .0, vAng - uDark) * step(.001, uDark));
    float nl = dot(night, vec3(.4, .4, .2));
    col += night * night * (1. - smoothstep(-.14, .1, ndl0)) * (1. - cl * .8) * lights *
           (1. - burn) * 5.5 * smoothstep(.03, .25, nl);
    // clouds
    vec3 cc = vec3(.95) * sunC * (max(ndl0, 0.) * .95 + .015) + uAtm * .02;
    col = mix(col, cc, cl * .9);
    // light thrown by the seam or the impact
    vec3 L = uGlowPos - vW;
    float dd = dot(L, L);
    L /= sqrt(dd);
    float gl = min(max(dot(N0, L) * .75 + .25, 0.) / (dd * 1.4 + .12), 1.6);
    vec3 alb = mix(day * .75 + .05, vec3(.8), cl * .9);
    col += alb * uGlowCol * uGlow * gl;
    // air
    float rim = pow(1. - max(dot(N0, V), 0.), 3.2);
    float air = (1. - smoothstep(.0, .3, past));
    col += uAtm * rim * (smoothstep(-.25, .5, ndl0) * 1.05 + uGlow * gl * .25) * air;
    col = mix(col, col * vec3(1.05, .6, .55) + vec3(.02, .0, .002), uRed * .35 * (1. - burn));
    // fracture network
    float w = .012 + .05 * sat(past * 1.6);
    float open = smoothstep(.0, .12, past + (n3(vDir * 1.3) - .5) * .16);
    float ck = (1. - smoothstep(w * .25, w * (.35 + 1.1 * n3(vDir * 2.2)), vEdge)) * open;
    float rd = 1. - abs(fbm3(vDir * 1.9 + 7.) * 2. - 1.);
    rd = smoothstep(.93, .995, rd);
    float rd2 = 1. - abs(fbm3(vDir * 4.6 + 3.) * 2. - 1.);
    rd2 = smoothstep(.94, 1., rd2);
    float pulse = .75 + .25 * sin(uTime * 1.7 + vDir.y * 9.);
    float ember = smoothstep(.50, .80, n3(vDir * 2.6 + uTime * .004)) * burn * .26;
    float lava =
        max(max(ck * .86, (rd * .62 + rd2 * .18) * open * smoothstep(0., .25, past)), ember) *
        pulse * exp(-vTT * .10);
    col += heat(lava * cool * 1.15) * 2.6;
    // shock front racing round the globe
    float sq = past + (n3(vDir * 2.1) - .5) * .05;
    float sf = exp(-sq * sq * (sq > 0. ? 1500. : 26000.)) * (.35 + 1.1 * n3(vDir * 6.)) *
               step(.02, uClock) * (1. - smoothstep(.85, 1.05, front));
    col += vec3(1., .72, .62) * sf * 1.6 * (1. - vAng * .5);
    // incandescent where the crusts meet
    if (uSq > .001) {
      float dm = uH - vL.x;
      float rr = length(vL.yz);
      float t = 1. - smoothstep(.0, .16 + .10 * sat(uClock * .2),
                                dm - (n3(vDir * 2.7 + uTime * .02) - .5) * .16);
      col += heat(t * 1.2 * cool) * 4. * uSq * exp(-vTT * 1.1);
    }
  } else {
    // broken faces: dark basalt over glowing mantle
    float g = n3(vDir * 4. + vDepth * .7) * .6 + n3(vDir * 9. + vDepth) * .4;
    vec3 rock = mix(vec3(.035, .026, .028), vec3(.13, .09, .085), g);
    float nd = max(dot(Ng, uSun), 0.);
    vec3 L = uGlowPos - vW;
    float dd = dot(L, L);
    col = rock * (nd * 1.3 + .03) +
          rock * uGlowCol * uGlow *
              min(max(dot(Ng, L / sqrt(dd)) * .6 + .4, 0.) / (dd * 1.2 + .3), 1.);
    float t = smoothstep(.02, 1., vDepth + (g - .5) * .8);
    float c2 = exp(-vTT * .16) * cool;
    col += heat(t * c2 * 1.12) * 2.4;
  }
  col = mix(col, uHazeCol, uHaze);
  gl_FragColor = vec4(col, 1.);
}
`;

export const CORE_VS =
  COMMON +
  DEFORM +
  /* glsl */ `
uniform float uScale;
varying vec3 vD, vW, vN;

void main() {
  vD = normalize(position);
  vec3 p = deform(vD * .84);
  p *= uScale * (1. + .10 * (n3(vD * 1.1) - .5));
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * vD);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const CORE_FS =
  COMMON +
  /* glsl */ `
uniform float uTime, uHot;
varying vec3 vD, vW, vN;

void main() {
  float t = uTime * .012;
  float a = fbm3(vD * 1.2 + vec3(t, 0., -t));
  float b = n3(vD * 3. + a * .8 - vec3(0., t * 2., 0.));
  float v = smoothstep(.28, .75, a * .6 + b * .5);
  float r = pow(1. - max(dot(vN, normalize(cameraPosition - vW)), 0.), 2.);
  gl_FragColor = vec4(heat((.32 + v * .95 + r * .2) * uHot) * 3.2, 1.);
}
`;

export const ATM_VS =
  COMMON +
  DEFORM +
  /* glsl */ `
varying vec3 vN, vW;
varying float vX;

void main() {
  vec3 d = normalize(position);
  vec3 p = d * 1.13;
  if (uSq > .001)
    p.x = min(p.x, uH + .02);
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * d);
  vX = d.x;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const ATM_FS =
  COMMON +
  /* glsl */ `
uniform vec3 uAtm, uSun, uGlowCol, uGlowPos;
uniform float uFade, uGlow, uRed;
varying vec3 vN, vW;
varying float vX;

void main() {
  vec3 V = normalize(vW - cameraPosition);
  float c = max(dot(vN, V), 0.);
  float k = smoothstep(0., .46, c);
  k = k * k * k * k * k * (1. - smoothstep(.46, .60, c) * .35);
  float s = smoothstep(-.45, .6, dot(vN, uSun));
  vec3 L = uGlowPos - vW;
  float gl = uGlow / (dot(L, L) * 2. + .2);
  vec3 col = uAtm * k * (s * .95 + .02) + uGlowCol * k * gl * .35;
  gl_FragColor = vec4(col * uFade, 1.);
}
`;

// Sky: two universes meeting along the mid-plane ------------------------------
export const FSQ_VS = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}
`;
export const SKY_FS =
  COMMON +
  /* glsl */ `
varying vec2 vUv;
uniform mat4 uInvVP;
uniform vec3 uCam;
uniform mat3 uAxis;
uniform float uTime, uRed, uSeam, uStars, uBlast, uPx;

float stars(vec3 d, float s, float th) {
  vec3 p = d * s, i = floor(p);
  float o = 0.;
  vec3 r = h33(i);
  if (r.x > th) {
    vec3 c = i + .5 + (r.yzx - .5) * .6;
    vec3 q = normalize(c);
    float dd = length(d - q) * s;
    float b = (r.x - th) / (1. - th);
    o = smoothstep(.055 + .10 * b * b, .0, dd) * (.25 + b * b * 1.6);
    o *= .8 + .2 * sin(uTime * (1. + r.y * 3.) + r.z * 40.);
  }
  return o;
}

void main() {
  vec4 f = uInvVP * vec4(vUv * 2. - 1., 1., 1.);
  vec3 d = normalize(uAxis * normalize(f.xyz / f.w - uCam));
  vec3 oc = uAxis * uCam;
  float par = oc.x / (length(oc) + 1e-3);
  float wob = (fbm3(vec3(d.yz * .35, uTime * .006)) - .5) * .10;
  float x = d.x + par + wob * (.10 + .25 * uSeam);
  float side = smoothstep(-.02, .02, x);
  vec3 q = d * .55;
  float a = fbm3(q + vec3(.1, uTime * .0012, .3)), b = fbm3(q * 1.7 + a * .5 + 4.);
  float neb = smoothstep(.42, .80, a * .62 + b * .45);
  vec3 A = mix(vec3(.0011, .0024, .008), vec3(.008, .028, .085), neb * neb * 1.2) +
           vec3(.02, .05, .11) * pow(neb, 5.);
  vec3 B = mix(vec3(.0065, .0009, .0022), vec3(.085, .007, .016), neb * neb * 1.2) +
           vec3(.13, .03, .025) * pow(neb, 5.);
  vec3 R = mix(vec3(.011, .0008, .0016), vec3(.155, .011, .014), neb * 1.15);
  vec3 col = mix(mix(A, R * .9, uRed * (.55 + .45 * smoothstep(-1., 0., d.x))),
                 mix(B, R * 1.15, uRed * .7), side);
  vec3 ds = d * (side > .5 ? mat3(.36, .48, -.8, -.8, .6, 0., .48, .64, .6) : mat3(1.));
  float st = stars(ds, 60., .95) * .9 + stars(ds, 130., .93) * .6;
  col += st * mix(vec3(.75, .88, 1.3), vec3(1.3, .85, .75), side) * uStars * 1.1;
  float ax = abs(x);
  float fil = n3(vec3(d.yz * 2.4, uTime * .03));
  col += vec3(1., .42, .42) * uSeam *
         (exp(-ax * (110. - 50. * uSeam)) * (.2 + .6 * fil) + exp(-ax * 11.) * .045);
  col += vec3(1., .9, .86) * uSeam * exp(-ax * 600.) * (.4 + fil);
  col += vec3(1., .35, .28) * uBlast * .10 * exp(-ax * 2.);
  gl_FragColor = vec4(col, 1000.);
}
`;

// The membrane between worlds, seen as a rippling sheet --------------------------
export const SEAM_VS = /* glsl */ `
varying vec3 vP, vW, vN;

void main() {
  vP = position;
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * vec3(1., 0., 0.));
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const SEAM_FS =
  COMMON +
  /* glsl */ `
varying vec3 vP, vW, vN;
uniform float uTime, uAmt, uHole, uGap;

void main() {
  float r = length(vP.yz);
  vec2 a = vP.yz / max(r, 1e-4);
  float n = fbm3(vec3(a * .5, r * .35 - uTime * .04));
  float fil =
      smoothstep(.86, 1., 1. - abs(n3(vec3(a * 2.6, r * .16 - uTime * .035) + n * .12) * 2. - 1.));
  float rip = .5 + .5 * sin((r - uTime * .35 + n * .5) * 22.);
  rip = pow(rip, 6.);
  float reach = exp(-r * r * mix(1.6, .55, uAmt));
  float I = (fil * .55 + rip * .10 + .03) * reach * smoothstep(uHole * .9, uHole + .12, r) *
            smoothstep(3.6, 2.0, r);
  I += exp(-r * r * (5. + uGap * 9.)) * .9 * (1. - step(.01, uHole));
  float g = abs(dot(vN, normalize(cameraPosition - vW)));
  I *= mix(1.5, .6, smoothstep(0., .35, g));
  gl_FragColor = vec4(mix(vec3(1., .28, .34), vec3(1., .86, .82), sat(I)) * I * uAmt * 1.5, 1.);
}
`;

// Thrown rock -----------------------------------------------------------------
const BALLISTIC = /* glsl */ `
uniform float uTc, uTime;

vec3 throwPos(vec4 s, vec4 q, out float age, out float born) {
  born = s.y * s.y * 13.;
  age = uTc - born;
  float ph = s.x * 2. * PI;
  vec3 rad = vec3(0., cos(ph), sin(ph));
  float h = crush(born);
  float rc = sqrt(max(1. - h * h, 0.));
  float cone = (q.x - .5) * (.35 + .9 * q.y * q.y);
  float sp = (.22 + 1.1 * pow(s.z, 3.)) * (1. - .35 * born / 13.);
  float a = max(age, 0.);
  float tr = (1. - exp(-a * .12)) / .12;
  vec3 v = normalize(rad + vec3(sin(cone) * 1.3, 0., 0.) +
                     cross(rad, vec3(1., 0., 0.)) * (q.z - .5) * .35);
  return rad * (rc * .97 + .03) + v * sp * tr * .62;
}
`;
export const ROCK_VS =
  COMMON +
  BALLISTIC +
  /* glsl */ `
attribute vec4 aS, aQ;
varying vec3 vW, vP;
varying float vAge;
uniform float uSmall;

void main() {
  float age, born;
  vec3 c = throwPos(aS, aQ, age, born);
  float sz = (.006 + .05 * pow(aQ.w, 7.) + .012 * aS.w) * uSmall * smoothstep(0., .25, age);
  vec3 p = position;
  p *= .7 + .6 * n3(position * .35 + aS.xyz);
  p = rotAxis(normalize(aQ.xyz - .5 + 1e-3), age * (1. + 3. * aS.w) + aS.x * 9.) * p *
      vec3(1., .72 + .3 * aS.w, .8);
  vP = position;
  vAge = age;
  vec4 w = modelMatrix * vec4(c + p * sz, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const ROCK_FS =
  COMMON +
  /* glsl */ `
varying vec3 vW, vP;
varying float vAge;
uniform vec3 uSun, uGlowPos, uGlowCol;
uniform float uGlow, uCool;

void main() {
  vec3 N = cross(dFdx(vW), dFdy(vW));
  N /= max(length(N), 1e-12);
  float g = n3(vP * .6);
  vec3 rock = mix(vec3(.05, .035, .035), vec3(.17, .12, .11), g);
  vec3 L = uGlowPos - vW;
  float dd = dot(L, L);
  vec3 col = rock * (max(dot(N, uSun), 0.) * 1.4 + .04) +
             rock * uGlowCol * uGlow * max(dot(N, L / sqrt(dd)) * .8 + .2, 0.) / (dd + .15) * 1.3;
  float t = exp(-max(vAge, 0.) * .30) * uCool;
  col += heat(t * (.15 + g * .95)) * 1.7;
  gl_FragColor = vec4(col, 1.);
}
`;
export const SPARK_VS =
  COMMON +
  BALLISTIC +
  /* glsl */ `
attribute vec4 aS, aQ;
uniform float uPx;
varying float vT;

void main() {
  vec4 s = aS;
  s.z = pow(s.z, .8);
  float age, born;
  vec3 c = throwPos(s, aQ, age, born);
  c += (vec3(n3(c * .4 + aS.xyz), n3(c * .4 + 3. + aS.yzx), n3(c * .4 + 7.)) - .5) * .25 *
       min(max(age, 0.), 4.) * .3;
  vT = exp(-max(age, 0.) * (.22 + .5 * aQ.w)) * step(0., age);
  vec4 mv = viewMatrix * modelMatrix * vec4(c, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize =
      clamp(uPx * (.006 + .014 * aQ.w * aQ.w) / max(-mv.z, .1), 1., uPx * .02) * step(.02, vT);
}
`;
export const SPARK_FS =
  COMMON +
  /* glsl */ `
varying float vT;
uniform float uCool;

void main() {
  vec2 p = gl_PointCoord * 2. - 1.;
  float d = exp(-dot(p, p) * 4.);
  gl_FragColor = vec4(heat(vT * 1.15 * uCool) * d * 3.2, 1.);
}
`;

// Volumetric fire and ejecta, ray-marched at low resolution ------------------------
export const VOL_FS =
  COMMON +
  /* glsl */ `
varying vec2 vUv;
uniform mat4 uInvVP;
uniform vec3 uCam;
uniform mat3 uAxis;
uniform float uTc, uH, uSolid, uSheet, uFbR, uFbHot, uTime, uJit, uCool, uGapGlow;
uniform vec3 uFbC;
uniform float uOnly, uFbDen, uSolidD;

vec2 sph(vec3 o, vec3 d, vec3 c, float r) {
  vec3 q = o - c;
  float b = dot(q, d), k = b * b - dot(q, q) + r * r;
  if (k < 0.)
    return vec2(1e5, -1e5);
  k = sqrt(k);
  return vec2(-b - k, -b + k);
}

void main() {
  vec4 f = uInvVP * vec4(vUv * 2. - 1., 1., 1.);
  vec3 d = normalize(uAxis * (f.xyz / f.w - uCam)), o = uAxis * uCam;
  float rc = sqrt(max(1. - uH * uH, 0.));
  float Rs = rc + 3.1 * (1. - exp(-max(uTc, 0.) * .17));
  float Rb =
      max(uSheet > 0. ? Rs : 0., uFbR * 1.05 + length(uFbC) * step(.001, length(uFbC))) + .15;
  vec2 b = uSheet > 0. ? sph(o, d, vec3(0.), Rb) : sph(o, d, uFbC, uFbR * 1.05 + .1);
  if (b.y < 0. || b.x > b.y) {
    gl_FragColor = vec4(0., 0., 0., 1.);
    return;
  }
  float t0 = max(b.x, 0.), t1 = b.y;
  // planets hide what is behind them until they fail
  float hit = 1e5, hitD = 1e5;
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? -1. : 1.;
    vec2 k = sph(o, d, vec3(s * uH, 0., 0.), .985);
    if (k.x < k.y && k.y > 0.) {
      float te = max(k.x, 0.);
      vec3 q = o + d * te;
      if (q.x * s < 0. && uSheet > 0.) {
        te = -o.x / d.x;
        vec3 r = o + d * te;
        if (length(r - vec3(s * uH, 0., 0.)) > 1.)
          te = 1e5;
      }
      if (uOnly == 0. || uOnly == s)
        hit = min(hit, te);
      else
        hitD = min(hitD, te);
    }
  }
  const int N = STEPS;
  float dt = (t1 - t0) / float(N);
  float jit = fract(h31(vec3(gl_FragCoord.xy, 1.7)) + uJit);
  float T = 1.;
  vec3 C = vec3(0.);
  float t = t0 + dt * jit;
  float thick = .035 + .02 * min(uTc, 3.);
  for (int i = 0; i < N; i++) {
    vec3 p = o + d * t;
    float block = t > hit ? 1. - uSolid : 1.;
    if (t > hitD)
      block = min(block, 1. - uSolidD);
    if (block > .01) {
      float den = 0., tmp = 0.;
      if (uSheet > 0.) {
        float r = length(p.yz);
        float u = max(r - rc, 0.);
        float w = thick * .8 + u * .13;
        float ex = exp(-p.x * p.x / (w * w));
        if (ex > .02) {
          vec2 rd = p.yz / max(r, 1e-3);
          vec3 q = vec3(p.x * .55, rd * (.55 + r * .30)) + vec3(0., rd * (-uTc * .055));
          float n = n3(q * .9 + vec3(r * .25 - uTc * .05, 0., 0.)) * .62 +
                    n3(q * 2.3 + vec3(-uTc * .07, .3, .7)) * .38;
          float env = smoothstep(Rs, Rs * .45, r) * smoothstep(rc * .55 - .05, rc * .98, r);
          n += (n3(vec3(rd * 3.2, r * .35 - uTc * .10)) - .5) * .35;
          float k = smoothstep(.47, .74, n + env * .10) * env * ex;
          den += k * 4.6 * uSheet;
          tmp += k * exp(-u * .95) * 1.35 * (.35 + n * 1.1);
        }
      }
      if (uFbR > .01) {
        vec3 q = p - uFbC;
        float r = length(q) / uFbR;
        r *= 1. + .5 * (n3(normalize(q + 1e-4) * .55 + uTc * .004) - .45);
        if (r < 1.) {
          vec3 qq = q / (uFbR * .55 + .45);
          float n = fbm3(qq * .75 - normalize(q + 1e-4) * uTc * .02 - vec3(0., uTime * .004, 0.));
          n = (n - .5) * 1.7 + .5;
          float k =
              smoothstep(.40, .78, n + .55 * (1. - r) * (1. - r) + .06) * smoothstep(1., .55, r);
          den += k * uFbDen * 4.2 / (.5 + uFbR * .5);
          tmp += k * uFbHot * (pow(1. - r, 1.5) * 1.25 + .20 + (n - .5) * 1.15);
        }
      }
      if (den > .002) {
        den *= block;
        float te = tmp / max(den * .16, .06) * .16 * uCool;
        vec3 em = heat(clamp(tmp * uCool * 1.05, 0., 1.25)) * 2.7 * mix(uCool, 1., .35) *
                  smoothstep(0., .12, uCool);
        em *= mix(vec3(.84, .86, 1.28), vec3(1.1, .94, .82), smoothstep(-.35, .35, p.x));
        float al = 1. - exp(-den * dt * 2.2);
        C += T * al * (em + vec3(.012, .006, .008));
        T *= 1. - al;
        if (T < .02)
          break;
      }
    }
    t += dt;
  }
  gl_FragColor = vec4(C, T);
}
`;

export const DOWN_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tA;
uniform vec2 uT;
uniform float uFirst;

vec3 s(vec2 o) {
  vec3 c = clamp(texture2D(tA, vUv + o * uT).rgb, 0., 40.);
  if (uFirst > .5) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(.55, 1.9, l);
    c /= 1. + l * .06;
  }
  return c;
}

void main() {
  vec3 c =
      s(vec2(0.)) * 4. + s(vec2(1., 1.)) + s(vec2(-1., 1.)) + s(vec2(1., -1.)) + s(vec2(-1., -1.));
  gl_FragColor = vec4(c / 8., 1.);
}
`;
export const UP_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tA, tB;
uniform vec2 uT;
uniform float uMix;

vec3 s(vec2 o) {
  return texture2D(tA, vUv + o * uT).rgb;
}

void main() {
  vec3 c = s(vec2(2., 0.)) + s(vec2(-2., 0.)) + s(vec2(0., 2.)) + s(vec2(0., -2.)) +
           2. * (s(vec2(1., 1.)) + s(vec2(-1., 1.)) + s(vec2(1., -1.)) + s(vec2(-1., -1.)));
  gl_FragColor = vec4(texture2D(tB, vUv).rgb + c / 12. * uMix, 1.);
}
`;
export const RAY_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tA;
uniform vec2 uC;
uniform float uL;

void main() {
  vec2 d = (uC - vUv) * uL / 20.;
  vec2 u = vUv;
  vec3 c = vec3(0.);
  float w = 1.;
  float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.99, 78.23))) * 43758.5);
  u += d * j;
  for (int i = 0; i < 20; i++) {
    c += texture2D(tA, u).rgb * w;
    w *= .93;
    u += d;
  }
  gl_FragColor = vec4(c / 12., 1.);
}
`;

export const FINAL_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D tS, tV, tB, tR;
uniform vec2 uRes, uC;
uniform float uBloom, uRays, uExp, uWhite, uCA, uShock, uShockA, uTime, uWater, uBlack, uGrain;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.);
}

float hs(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

float ns(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hs(i), hs(i + vec2(1., 0.)), f.x), mix(hs(i + vec2(0., 1.)), hs(i + 1.), f.x),
             f.y);
}

uniform vec2 uVT;

vec3 sc(vec2 u) {
  vec4 v = (texture2D(tV, u + uVT * vec2(.9, .4)) + texture2D(tV, u + uVT * vec2(-.4, .9)) +
            texture2D(tV, u + uVT * vec2(-.9, -.4)) + texture2D(tV, u + uVT * vec2(.4, -.9))) *
           .25;
  vec3 c = texture2D(tS, u).rgb * v.a + v.rgb;
  return (c.r >= 0. && c.g >= 0. && c.b >= 0. && c.r < 1e4) ? c : vec3(0.);
}

void main() {
  vec2 u = vUv;
  float asp = uRes.x / uRes.y;
  float wat = 0.;
  if (uWater > -0.5 && u.y < uWater) {
    float dy = uWater - u.y;
    wat = 1.;
    float z = 1. / (dy + .015);
    float w = ns(vec2((u.x - .5) * asp * z * 3., z * 5. + uTime * .9)) +
              .5 * ns(vec2((u.x - .5) * asp * z * 8., z * 11. - uTime * 1.3));
    u.y = uWater + dy * 1.05 + (w - .75) * (.012 + dy * .10);
    u.x += (w - .75) * .006;
    u.y = min(u.y, .995);
  }
  vec2 q = (u - uC) * vec2(asp, 1.);
  float r = length(q);
  if (uShockA > .001) {
    float k = (r - uShock) / .05;
    float g = exp(-k * k) * uShockA;
    u -= normalize(q + 1e-5) / vec2(asp, 1.) * g * .016;
  }
  vec2 ca = (u - .5) * uCA;
  vec3 c = vec3(sc(u + ca).r, sc(u).g, sc(u - ca).b);
  vec3 b = vec3(texture2D(tB, u + ca).r, texture2D(tB, u).g, texture2D(tB, u - ca).b);
  c += b * uBloom + texture2D(tR, u).rgb * uRays;
  if (wat > .5) {
    float dy = uWater - vUv.y;
    c *= mix(.72, .30, smoothstep(0., .32, dy));
    c += vec3(.012, .001, .002);
  }
  float vg = 1. - dot(vUv - .5, vUv - .5) * .75;
  c *= vg;
  c = c * (1. + uWhite * 5.) + vec3(1., .42, .34) * uWhite * uWhite * .55 +
      vec3(1., .93, .90) * pow(uWhite, 7.) * 4.;
  c = aces(c * uExp);
  c = pow(c, vec3(1. / 2.2));
  c *= 1. - uBlack;
  c += (hs(vUv * uRes + fract(uTime) * 91.) - .5) * uGrain;
  gl_FragColor = vec4(c, 1.);
}
`;
