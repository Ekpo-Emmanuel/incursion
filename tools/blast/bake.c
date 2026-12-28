// particles -> axisymmetric density/temperature fields over time + the motion of the original
// surface + tracks for thrown melt
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#define GX 96
#define GR 96
#define TH 96
#define NTR 256

typedef struct {
  float x, y, z, u, rho, h;
} Pt;

static int cmpf(const void* a, const void* b) {
  float p = *(float*)a, q = *(float*)b;
  return p < q ? -1 : p > q;
}

int main(int c, char** v) {
  int single = atoi(v[3]);
  FILE* F = fopen(v[1], "rb");
  int N, nf;
  float R;
  fread(&N, 4, 1, F);
  fread(&nf, 4, 1, F);
  fread(&R, 4, 1, F);
  int M = single ? N : N / 2;
  Pt* p = malloc(sizeof(Pt) * N);
  float* q = malloc(4 * N);
  unsigned char* fld = calloc((size_t)GX * GR * nf * 2, 1);
  float *L = malloc(4 * nf), *tm = malloc(4 * nf);
  float* sf = calloc(TH * nf * 4, 4);
  float* tr = calloc(NTR * nf * 4, 4);
  int* bin = malloc(4 * M);
  int* trk = malloc(4 * NTR);
  float cx = single ? 0 : -(R + .015);
  int fr;
  double *D = malloc(8 * GX * GR), *E = malloc(8 * GX * GR);
  for (fr = 0; fr < nf; fr++) {
    float t;
    if (fread(&t, 4, 1, F) != 1)
      break;
    if (fread(p, sizeof(Pt), N, F) != (size_t)N)
      break;
    tm[fr] = t;
    if (fr == 0) {
      int k = 0;
      srand(5);
      for (int i = 0; i < M; i++) {
        float X = p[i].x - cx, r = sqrtf(p[i].y * p[i].y + p[i].z * p[i].z),
              d = sqrtf(X * X + r * r);
        bin[i] = -1;
        if (d > R * .955) {
          float th = atan2f(r, X) / M_PI;
          bin[i] = fminf(TH - 1, th * TH);
        }
      }
      while (k < NTR) {
        int i = ((unsigned)rand() * 32768u + rand()) % M;
        float X = p[i].x - cx, r = sqrtf(p[i].y * p[i].y + p[i].z * p[i].z);
        if (sqrtf(X * X + r * r) > R * .80 && (single || rand() % 3 || X > .2))
          trk[k++] = i;
      }
    }
    for (int i = 0; i < N; i++) {
      float X = p[i].x, r2 = p[i].y * p[i].y + p[i].z * p[i].z;
      q[i] = fmaxf(fabsf(X), sqrtf(r2));
    }
    qsort(q, N, 4, cmpf);
    float l = q[(int)(N * .985)] * 1.12;
    if (l < 2.15 * (single ? .55 : 1))
      l = 2.15 * (single ? .55 : 1);
    L[fr] = l;
    memset(D, 0, 8 * GX * GR);
    memset(E, 0, 8 * GX * GR);
    float dx = l / GX;
    for (int i = 0; i < N; i++) {
      float X = fabsf(p[i].x), r = sqrtf(p[i].y * p[i].y + p[i].z * p[i].z);
      float s = fmaxf(p[i].h * .62, dx * .75);
      float rr = 3 * s;
      int x0 = (X - rr) / dx - 1, x1 = (X + rr) / dx + 1, r0 = (r - rr) / dx - 1,
          r1 = (r + rr) / dx + 1;
      for (int b = r0; b <= r1; b++) {
        int B = b < 0 ? -1 - b : b;
        if (B >= GR)
          continue;
        float w = (b + .5f) * dx - r;
        w = expf(-w * w / (2 * s * s));
        for (int a = x0; a <= x1; a++) {
          int A = a < 0 ? -1 - a : a;
          if (A >= GX)
            continue;
          float g = (a + .5f) * dx - X;
          g = expf(-g * g / (2 * s * s)) * w / (2 * M_PI * s * s);
          float ring = 2 * M_PI * fmaxf((B + .5f) * dx, .35 * s);
          double m = g / ring / M * (single ? 1 : 1);
          D[B * GX + A] += m;
          E[B * GX + A] += m * p[i].u;
        }
      }
    }
    for (int k = 0; k < GX * GR; k++) {
      double d = D[k] * (single ? 1 : 1);
      double T = d > 1e-12 ? E[k] / D[k] * 62600. : 0;
      double a = (log2(d + 1e-9) + 16) / 19.;
      double b = log2(fmax(T, 300) / 300) / 9.;
      size_t o = ((size_t)fr * GX * GR + k) * 2;
      fld[o] = fmax(0, fmin(255, a * 255));
      fld[o + 1] = fmax(0, fmin(255, b * 255));
    }
    // surface by angle from contact
    static double S[TH][5];
    memset(S, 0, sizeof S);
    for (int i = 0; i < M; i++)
      if (bin[i] >= 0) {
        double* s = S[bin[i]];
        s[0]++;
        s[1] += p[i].x;
        s[2] += sqrtf(p[i].y * p[i].y + p[i].z * p[i].z);
        s[3] += p[i].u;
        s[4] += p[i].rho;
      }
    for (int k = 0; k < TH; k++) {
      double a[5] = {0};
      for (int j = -5; j <= 5; j++) {
        int z = k + j;
        if (z < 0)
          z = -1 - z;
        if (z >= TH)
          z = 2 * TH - 1 - z;
        double w = exp(-j * j / 5.);
        for (int e = 0; e < 5; e++)
          a[e] += w * S[z][e];
      }
      float* o = sf + (fr * TH + k) * 4;
      o[0] = a[1] / a[0];
      o[1] = a[2] / a[0];
      o[2] = a[3] / a[0] * 62600;
      o[3] = a[4] / a[0];
    }
    for (int k = 0; k < NTR; k++) {
      Pt* z = p + trk[k];
      float* o = tr + (fr * NTR + k) * 4;
      o[0] = z->x;
      o[1] = sqrtf(z->y * z->y + z->z * z->z);
      o[2] = z->u * 62600;
      o[3] = z->rho;
    }
  }
  fprintf(stderr, "%d frames, R=%.3f\n", fr, R);
  FILE* O = fopen(v[2], "wb");
  int hd[6] = {GX, GR, fr, TH, NTR, 0};
  fwrite(hd, 4, 6, O);
  fwrite(&R, 4, 1, O);
  fwrite(L, 4, fr, O);
  fwrite(tm, 4, fr, O);
  fwrite(fld, 1, (size_t)GX * GR * fr * 2, O);
  fwrite(sf, 4, TH * fr * 4, O);
  fwrite(tr, 4, NTR * fr * 4, O);
  fclose(O);
  return 0;
}
