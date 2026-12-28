// Two Earth-like planets, head-on. 3D SPH + Barnes-Hut gravity. Units: Earth radius, Earth mass,
// G=1.
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include <omp.h>
typedef double D;
#define NMAX 400000
static D x[NMAX][3], v[NMAX][3], a[NMAX][3], u[NMAX], du[NMAX], rho[NMAX], P[NMAX], cs[NMAX],
    h[NMAX], bal[NMAX], m[NMAX], vsig[NMAX];
static int mat[NMAX], id0[NMAX];
static int N;
static const D R0[2] = {.143, .310}, K0[2] = {.090, .115}, NN[2] = {4.0, 4.6}, GA[2] = {.85, 1.3};

static void eos(int i) {
  int q = mat[i];
  D e = rho[i] / R0[q], U = u[i] > 0 ? u[i] : 0;
  D pc = 0, c2 = 0;
  if (e > 1) {
    D en = pow(e, NN[q]);
    pc = K0[q] / NN[q] * (en - 1);
    c2 = K0[q] * en / rho[i];
  }
  D g = e > 1 ? GA[q] : .45 + (GA[q] - .45) * e * e;
  D pt = g * rho[i] * U;
  P[i] = pc + pt;
  c2 += g * (g + 1) * U;
  if (e < 1 && U < .05) {
    P[i] *= 1;
  }
  cs[i] = sqrt(c2 + 1e-6);
}

// ---- tree (morton-sorted octree, implicit)
typedef struct {
  D c[3], s, cm[3], M, hm, bl[3], bh[3];
  int ch[8], b, e, leaf;
} Node;

static Node* T;
static int nT;
static int ord[NMAX];
static unsigned long long key[NMAX];
static int tmpo[NMAX];

static unsigned long long sp(unsigned long long q) {
  q &= 0x1fffff;
  q = (q | q << 32) & 0x1f00000000ffffULL;
  q = (q | q << 16) & 0x1f0000ff0000ffULL;
  q = (q | q << 8) & 0x100f00f00f00f00fULL;
  q = (q | q << 4) & 0x10c30c30c30c30c3ULL;
  q = (q | q << 2) & 0x1249249249249249ULL;
  return q;
}

static int cmp(const void* A, const void* B) {
  unsigned long long p = key[*(int*)A], q = key[*(int*)B];
  return p < q ? -1 : p > q;
}

static int build(int b, int e, int lev) {
  int n = nT++;
  Node* t = &T[n];
  t->b = b;
  t->e = e;
  t->M = 0;
  t->hm = 0;
  for (int k = 0; k < 3; k++) {
    t->cm[k] = 0;
    t->bl[k] = 1e9;
    t->bh[k] = -1e9;
  }
  for (int c = 0; c < 8; c++)
    t->ch[c] = -1;
  if (e - b <= 12 || lev == 0) {
    t->leaf = 1;
    for (int j = b; j < e; j++) {
      int i = ord[j];
      t->M += m[i];
      if (h[i] > t->hm)
        t->hm = h[i];
      for (int k = 0; k < 3; k++) {
        t->cm[k] += m[i] * x[i][k];
        if (x[i][k] < t->bl[k])
          t->bl[k] = x[i][k];
        if (x[i][k] > t->bh[k])
          t->bh[k] = x[i][k];
      }
    }
  } else {
    t->leaf = 0;
    int s = b;
    for (int c = 0; c < 8; c++) {
      int q = s;
      while (q < e && ((key[ord[q]] >> (3 * (lev - 1))) & 7) == (unsigned)c)
        q++;
      if (q > s) {
        int w = build(s, q, lev - 1);
        t = &T[n];
        t->ch[c] = w;
        Node* z = &T[w];
        t->M += z->M;
        if (z->hm > t->hm)
          t->hm = z->hm;
        for (int k = 0; k < 3; k++) {
          t->cm[k] += z->M * z->cm[k];
          if (z->bl[k] < t->bl[k])
            t->bl[k] = z->bl[k];
          if (z->bh[k] > t->bh[k])
            t->bh[k] = z->bh[k];
        }
      }
      s = q;
    }
  }
  t = &T[n];
  for (int k = 0; k < 3; k++)
    t->cm[k] /= t->M;
  t->s = fmax(t->bh[0] - t->bl[0], fmax(t->bh[1] - t->bl[1], t->bh[2] - t->bl[2]));
  return n;
}

static void tree(void) {
  D lo = 1e9, hi = -1e9;
  for (int i = 0; i < N; i++)
    for (int k = 0; k < 3; k++) {
      if (x[i][k] < lo)
        lo = x[i][k];
      if (x[i][k] > hi)
        hi = x[i][k];
    }
  D s = 2097151. / (hi - lo + 1e-9);
#pragma omp parallel for
  for (int i = 0; i < N; i++) {
    key[i] = sp((x[i][0] - lo) * s) << 2 | sp((x[i][1] - lo) * s) << 1 | sp((x[i][2] - lo) * s);
  }
  qsort(ord, N, sizeof(int), cmp);
  nT = 0;
  build(0, N, 21);
}

static int ngb(const D* p, D H, int* L, int sym) {
  int st[256], n = 0, c = 0;
  st[n++] = 0;
  while (n) {
    Node* t = &T[st[--n]];
    D q = sym && t->hm * 2 > H ? t->hm * 2 : H;
    D d = 0;
    for (int k = 0; k < 3; k++) {
      D e = p[k] < t->bl[k] ? t->bl[k] - p[k] : p[k] > t->bh[k] ? p[k] - t->bh[k] : 0;
      d += e * e;
    }
    if (d > q * q)
      continue;
    if (t->leaf)
      for (int j = t->b; j < t->e; j++) {
        if (c < 4000)
          L[c++] = ord[j];
      }
    else
      for (int k = 0; k < 8; k++)
        if (t->ch[k] >= 0)
          st[n++] = t->ch[k];
  }
  return c;
}

#define SG (21. / (16 * M_PI))

static inline D W(D r, D H) {
  D q = r / H;
  if (q >= 2)
    return 0;
  D t = 1 - .5 * q;
  t *= t;
  return SG * t * t * (2 * q + 1) / (H * H * H);
}

static inline D dW(D r, D H) {
  D q = r / H;
  if (q >= 2)
    return 0;
  D t = 1 - .5 * q;
  return SG * (-5 * q) * t * t * t / (H * H * H * H);
}

static void density(void) {
#pragma omp parallel
  {
    int* L = malloc(4000 * sizeof(int));
#pragma omp for schedule(dynamic, 256)
    for (int o = 0; o < N; o++) {
      int i = ord[o];
      for (int it = 0; it < 3; it++) {
        int n = ngb(x[i], 2 * h[i], L, 0);
        D r0 = 0;
        for (int q = 0; q < n; q++) {
          int j = L[q];
          D dx = x[i][0] - x[j][0], dy = x[i][1] - x[j][1], dz = x[i][2] - x[j][2];
          D r = sqrt(dx * dx + dy * dy + dz * dz);
          r0 += m[j] * W(r, h[i]);
        }
        rho[i] = r0;
        D hn = 1.35 * cbrt(m[i] / r0);
        if (hn > .22)
          hn = .22;
        int ok = fabs(hn - h[i]) < .03 * h[i];
        h[i] = .5 * (h[i] + hn);
        if (ok)
          break;
      }
      eos(i);
    }
    free(L);
  }
}

static void force(int visc) {
#pragma omp parallel
  {
    int* L = malloc(4000 * sizeof(int));
    int st[512];
#pragma omp for schedule(dynamic, 256)
    for (int o = 0; o < N; o++) {
      int i = ord[o];
      int n = ngb(x[i], 2 * h[i], L, 1);
      D A[3] = {0, 0, 0}, E = 0, pr = P[i] / (rho[i] * rho[i]), vs = cs[i];
      for (int q = 0; q < n; q++) {
        int j = L[q];
        if (j == i)
          continue;
        D d[3];
        for (int k = 0; k < 3; k++)
          d[k] = x[i][k] - x[j][k];
        D r2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
        D hm = h[i] > h[j] ? h[i] : h[j];
        if (r2 >= 4 * hm * hm)
          continue;
        D r = sqrt(r2) + 1e-12;
        D gi = dW(r, h[i]), gj = dW(r, h[j]), g = .5 * (gi + gj);
        D vr = 0;
        for (int k = 0; k < 3; k++)
          vr += (v[i][k] - v[j][k]) * d[k];
        D pi = 0;
        if (vr < 0) {
          D w = vr / r;
          D c = .5 * (cs[i] + cs[j]);
          D sg = c * 1.0 - 3 * w * .5;
          D rb = .5 * (rho[i] + rho[j]);
          pi = -visc * 1.0 * w * (cs[i] + cs[j] - 3 * w) * .75 / rb;
          if (cs[i] + cs[j] - 3 * w > vs * 2)
            vs = .5 * (cs[i] + cs[j] - 3 * w);
          (void)sg;
        }
        D pj = P[j] / (rho[j] * rho[j]);
        D f = -m[j] * (pr * gi + pj * gj + pi * g) / r;
        for (int k = 0; k < 3; k++)
          A[k] += f * d[k];
        E += m[j] * (pr * gi + .5 * pi * g) * vr / r;
      }
      // gravity
      int c = 0;
      st[c++] = 0;
      while (c) {
        Node* t = &T[st[--c]];
        D d[3], r2 = 0;
        for (int k = 0; k < 3; k++) {
          d[k] = t->cm[k] - x[i][k];
          r2 += d[k] * d[k];
        }
        if (!t->leaf && t->s * t->s > .36 * r2) {
          for (int k = 0; k < 8; k++)
            if (t->ch[k] >= 0)
              st[c++] = t->ch[k];
          continue;
        }
        if (t->leaf && t->s * t->s > .36 * r2) {
          for (int w = t->b; w < t->e; w++) {
            int j = ord[w];
            if (j == i)
              continue;
            D e[3], q = 0;
            for (int k = 0; k < 3; k++) {
              e[k] = x[j][k] - x[i][k];
              q += e[k] * e[k];
            }
            D ep = .5 * (h[i] + h[j]) * .7;
            q += ep * ep;
            D f = m[j] / (q * sqrt(q));
            for (int k = 0; k < 3; k++)
              A[k] += f * e[k];
          }
        } else {
          r2 += h[i] * h[i] * .49;
          D f = t->M / (r2 * sqrt(r2));
          for (int k = 0; k < 3; k++)
            A[k] += f * d[k];
        }
      }
      for (int k = 0; k < 3; k++)
        a[i][k] = A[k];
      du[i] = E;
      vsig[i] = vs;
    }
    free(L);
  }
}

static D dtmin(void) {
  D q = 1e9;
#pragma omp parallel for reduction(min : q)
  for (int i = 0; i < N; i++) {
    D t = .28 * h[i] / vsig[i];
    D A = sqrt(a[i][0] * a[i][0] + a[i][1] * a[i][1] + a[i][2] * a[i][2]);
    D s = .25 * sqrt(h[i] / (A + 1e-9));
    if (s < t)
      t = s;
    if (t < q)
      q = t;
  }
  return q;
}

// ---- planet: hydrostatic profile then equal-mass shells
static int planet(int n0, D MP) {
  int K = 4000;
  static D pr[4001], pm[4001];
  static int pq[4001];
  D mc = .32 * MP, best = 0;
  D lo = .05, hi = 20;
  D Rs = 0;
  for (int it = 0; it < 60; it++) {
    D pc = .5 * (lo + hi), p = pc, M = 0, dr = 1.6 / K;
    int k;
    for (k = 0; k <= K; k++) {
      D r = k * dr;
      int q = M < mc;
      D e = pow(p * NN[q] / K0[q] + 1, 1 / NN[q]);
      D rh = R0[q] * e;
      pr[k] = rh;
      pm[k] = M;
      pq[k] = q;
      if (k)
        p -= M * rh / (r * r) * dr;
      M += 4 * M_PI * r * r * rh * dr;
      if (p <= 0)
        break;
    }
    Rs = k * dr;
    if (M > MP)
      hi = pc;
    else
      lo = pc;
    best = k;
  }
  int kk = best;
  fprintf(stderr, "planet R=%.3f M=%.3f\n", Rs, pm[kk]);
  D dr = 1.6 / K, mp = pm[kk] / n0;
  int c = N;
  D r = 0, Mi = 0;
  int sh = 0;
  while (1) {
    int k0 = r / dr;
    if (k0 >= kk)
      break;
    D rh = pr[k0];
    D l = cbrt(mp / rh);
    D r2 = r + (sh == 0 ? .6 * l : l * .93);
    if (r2 > Rs - .45 * l)
      r2 = Rs;
    int k1 = r2 / dr;
    if (k1 > kk)
      k1 = kk;
    D M2 = pm[k1];
    int ns = (int)((M2 - Mi) / mp + .5);
    if (ns < 1)
      ns = 1;
    D rm = .5 * (r + r2);
    int km = rm / dr;
    D ph = drand48() * 6.28, ct = drand48() * 2 - 1;
    D stq = sqrt(1 - ct * ct);
    for (int j = 0; j < ns; j++) {
      D z = 1 - 2 * (j + .5) / ns, s = sqrt(1 - z * z), f = j * 2.399963 + ph;
      D q[3] = {s * cos(f), s * sin(f), z};
      x[c][0] = rm * (q[0] * ct + q[2] * stq);
      x[c][1] = rm * q[1];
      x[c][2] = rm * (-q[0] * stq + q[2] * ct);
      m[c] = (M2 - Mi) / ns;
      mat[c] = pq[km];
      rho[c] = pr[km];
      h[c] = 1.35 * cbrt(m[c] / rho[c]);
      u[c] = .004 + .05 * (1 - rm / Rs);
      v[c][0] = v[c][1] = v[c][2] = 0;
      c++;
    }
    Mi = M2;
    r = r2;
    sh++;
    if (r >= Rs - 1e-9)
      break;
  }
  int n = c - N;
  N = c;
  return n;
}

int main(int argc, char** argv) {
  int n0 = atoi(argv[1]);
  D vrel = atof(argv[2]), tend = atof(argv[3]);
  int nf = atoi(argv[4]);
  T = malloc(sizeof(Node) * NMAX);
  srand48(3);
  int n = planet(n0, 1);
  for (int i = 0; i < N; i++)
    ord[i] = i;
  fprintf(stderr, "N1=%d\n", N);
  D t = 0;
  tree();
  density();
  force(1);
  for (int s = 0; s < 260; s++) {
    D dt = dtmin() * 1.1;
    for (int i = 0; i < N; i++) {
      for (int k = 0; k < 3; k++) {
        v[i][k] = (v[i][k] + a[i][k] * dt) * (s < 200 ? .93 : .985);
        x[i][k] += v[i][k] * dt;
      }
    }
    tree();
    density();
    force(1);
    t += dt;
    if (s % 50 == 0) {
      D mx = 0;
      for (int i = 0; i < N; i++) {
        D r = sqrt(x[i][0] * x[i][0] + x[i][1] * x[i][1] + x[i][2] * x[i][2]);
        if (r > mx)
          mx = r;
      }
      fprintf(stderr, "relax %d t=%.2f R=%.3f\n", s, t, mx);
    }
  }
  D RR = 0;
  {
    int c = 0;
    D q = 0;
    for (int i = 0; i < n; i++) {
      D r = sqrt(x[i][0] * x[i][0] + x[i][1] * x[i][1] + x[i][2] * x[i][2]);
      if (r > q)
        q = r;
      (void)c;
    }
    RR = q;
  }
  // second planet: mirrored and turned
  D g0 = .03;
  for (int i = 0; i < n; i++) {
    int j = i + n;
    x[j][0] = RR + g0 / 2 - x[i][0];
    x[j][1] = -x[i][2];
    x[j][2] = x[i][1];
    m[j] = m[i];
    mat[j] = mat[i];
    h[j] = h[i];
    rho[j] = rho[i];
    u[j] = u[i];
    for (int k = 0; k < 3; k++)
      v[j][k] = 0;
    v[j][0] = -vrel / 2;
  }
  for (int i = 0; i < n; i++) {
    x[i][0] = -RR - g0 / 2 + x[i][0];
    for (int k = 0; k < 3; k++)
      v[i][k] = 0;
    v[i][0] = vrel / 2;
  }
  N = 2 * n;
  for (int i = 0; i < N; i++) {
    ord[i] = i;
    id0[i] = i;
  }
  FILE* F = fopen(argv[5], "wb");
  fwrite(&N, 4, 1, F);
  fwrite(&nf, 4, 1, F);
  float rr = RR;
  fwrite(&rr, 4, 1, F);
  t = 0;
  int f = 0;
  tree();
  density();
  force(1);
  D dt = dtmin();
  int s = 0;
  double w0 = omp_get_wtime();
  while (f < nf) {
    D tf = tend * pow((D)f / (nf - 1), 1.7);
    if (t >= tf - 1e-9) {
      float q = t;
      fwrite(&q, 4, 1, F);
      for (int i = 0; i < N; i++) {
        float o[6] = {x[i][0], x[i][1], x[i][2], u[i], rho[i], h[i]};
        fwrite(o, 4, 6, F);
      }
      fflush(F);
      if (f % 4 == 0) {
        D ek = 0, ui = 0;
        for (int i = 0; i < N; i++) {
          ek += .5 * m[i] * (v[i][0] * v[i][0] + v[i][1] * v[i][1] + v[i][2] * v[i][2]);
          ui += m[i] * u[i];
        }
        fprintf(stderr, "f%d t=%.3f step %d Ek=%.3f U=%.3f wall %.0fs\n", f, t, s, ek, ui,
                omp_get_wtime() - w0);
      }
      f++;
      continue;
    }
    dt = dtmin();
    if (t + dt > tf)
      dt = tf - t + 1e-12;
#pragma omp parallel for
    for (int i = 0; i < N; i++) {
      for (int k = 0; k < 3; k++) {
        v[i][k] += .5 * dt * a[i][k];
        x[i][k] += dt * v[i][k];
      }
      u[i] += .5 * dt * du[i];
      if (u[i] < 1e-4)
        u[i] = 1e-4;
    }
    tree();
    density();
    force(1);
#pragma omp parallel for
    for (int i = 0; i < N; i++) {
      for (int k = 0; k < 3; k++)
        v[i][k] += .5 * dt * a[i][k];
      u[i] += .5 * dt * du[i];
      if (u[i] < 1e-4)
        u[i] = 1e-4;
    }
    t += dt;
    s++;
  }
  fwrite(mat, 4, N, F);
  fclose(F);
  return 0;
}
