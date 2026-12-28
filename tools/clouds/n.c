// tileable 3D cloud noise: R = perlin-worley base, G = worley detail
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#define N 96

static unsigned H(int x, int y, int z, int s) {
  unsigned h = x * 374761393u + y * 668265263u + z * 2147483647u + s * 1274126177u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  h *= 2654435769u;
  return h ^ (h >> 15);
}

static float r(unsigned h) {
  return (h & 0xffffff) / 16777216.f;
}

static int m(int a, int p) {
  a %= p;
  return a < 0 ? a + p : a;
}

static float worley(float x, float y, float z, int p, int s) {
  x *= p;
  y *= p;
  z *= p;
  int i = floorf(x), j = floorf(y), k = floorf(z);
  float d = 9;
  for (int c = -1; c < 2; c++)
    for (int b = -1; b < 2; b++)
      for (int a = -1; a < 2; a++) {
        int X = m(i + a, p), Y = m(j + b, p), Z = m(k + c, p);
        float dx = i + a + r(H(X, Y, Z, s)) - x, dy = j + b + r(H(X, Y, Z, s + 1)) - y,
              dz = k + c + r(H(X, Y, Z, s + 2)) - z;
        float q = dx * dx + dy * dy + dz * dz;
        if (q < d)
          d = q;
      }
  d = sqrtf(d);
  return d > 1 ? 0 : 1 - d;
}

static float g(int X, int Y, int Z, int p, int s, float a, float b, float c) {
  unsigned h = H(m(X, p), m(Y, p), m(Z, p), s);
  float z = r(h) * 2 - 1, t = r(h * 7919u + 13) * 6.2831853f, q = sqrtf(1 - z * z);
  return q * cosf(t) * a + q * sinf(t) * b + z * c;
}

static float f(float t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

static float perlin(float x, float y, float z, int p, int s) {
  x *= p;
  y *= p;
  z *= p;
  int i = floorf(x), j = floorf(y), k = floorf(z);
  float a = x - i, b = y - j, c = z - k, u = f(a), v = f(b), w = f(c), o = 0;
  for (int n = 0; n < 8; n++) {
    int A = n & 1, B = n >> 1 & 1, C = n >> 2;
    o += (A ? u : 1 - u) * (B ? v : 1 - v) * (C ? w : 1 - w) *
         g(i + A, j + B, k + C, p, s, a - A, b - B, c - C);
  }
  return o;
}

int main() {
  static unsigned char o[N * 12][3];
  FILE* F = fopen("n.ppm", "wb");
  fprintf(F, "P6 %d %d 255\n", N * 12, N * 8);
  unsigned char* I = malloc(N * 12 * N * 8 * 3);
#pragma omp parallel for schedule(dynamic)
  for (int z = 0; z < N; z++)
    for (int y = 0; y < N; y++)
      for (int x = 0; x < N; x++) {
        float X = (x + .5f) / N, Y = (y + .5f) / N, Z = (z + .5f) / N;
        float P = 0, a = 1, t = 0;
        for (int q = 0, p = 4; q < 5; q++, p *= 2) {
          P += a * perlin(X, Y, Z, p, q * 7);
          t += a;
          a *= .5;
        }
        P = P / t * 1.6f + .5f;
        float w = worley(X, Y, Z, 4, 50) * .625f + worley(X, Y, Z, 8, 60) * .25f +
                  worley(X, Y, Z, 16, 70) * .125f;
        float b = P;
        b = (b - (w - 1) * .55f) / (1.55f) * 1.f;
        b = (P + w * 1.1f) / 2.05f;
        b = (b - .18f) / .72f;
        float d = worley(X, Y, Z, 8, 80) * .55f + worley(X, Y, Z, 16, 90) * .3f +
                  worley(X, Y, Z, 32, 95) * .15f;
        d = d * 1.35f;
        unsigned char* c = I + 3 * ((z / 12 * N + y) * N * 12 + z % 12 * N + x);
        c[0] = fminf(255, fmaxf(0, b * 255));
        c[1] = fminf(255, fmaxf(0, d * 255));
        c[2] = 0;
      }
  fwrite(I, 1, N * 12 * N * 8 * 3, F);
  (void)o;
  return 0;
}
