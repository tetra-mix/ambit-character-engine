#include <algorithm>
#include <cmath>
#include <string>
#include <vector>
using namespace std;
struct V {
  double x, y, z;
  V operator+(V q) const { return {x + q.x, y + q.y, z + q.z}; }
  V operator-(V q) const { return {x - q.x, y - q.y, z - q.z}; }
  V operator*(double s) const { return {x * s, y * s, z * s}; }
  double dot(V q) const { return x * q.x + y * q.y + z * q.z; }
  double len() const { return sqrt(dot(*this)); }
  V unit() const { return *this * (1 / len()); }
  V cross(V q) const {
    return {y * q.z - z * q.y, z * q.x - x * q.z, x * q.y - y * q.x};
  }
};
constexpr int N = 391;
vector<float> field(N * N * N, 999);
int idx(double p) { return clamp(int(p + N / 2), 0, N - 1); }
template <class F> void add(V c, V r, double k, F shape) {
  r = r + V{k, k, k};
#pragma omp parallel for
  for (int i = idx(c.x - r.x); i <= idx(c.x + r.x); i++)
    for (int j = idx(c.y - r.y); j <= idx(c.y + r.y); j++)
      for (int l = idx(c.z - r.z); l <= idx(c.z + r.z); l++) {
        V p = {double(i - N / 2), double(j - N / 2), double(l - N / 2)};
        float &a = field[(i * N + j) * N + l];
        double b = shape(p - c), h = max(0., k - abs(a - b));
        a = min(double(a), b) - h * h / (4 * k);
      }
}

// Build the crown around the occiput, with a rounded transition into the nape.
void cap() {
  add({0, 0, -8}, {164, 151, 163}, 10, [](V p) {
    double cap = (V{p.x / 151, p.y / 143, p.z / 144}.len() - 1) * 149;
    double fringe =
        (.99 * p.z - 53 - p.y - .00105 * p.x * p.x - .00095 * p.y * p.y) * .71;
    double h = max(0., 29. - abs(cap - fringe));
    return max(cap, fringe) + h * h / (4 * 29);
  });
}
// Quadratic centre line, tapered elliptical sections normal to the end-to-end
// axis. 'mid' sets the bend of the lock and 'normal' points out of the scalp.
void lock(V start, V mid, V end, double w, double d, V normal,
          double taper = .45, double blend = 6) {
  V axis = (end - start).unit(), u = axis.cross(normal).unit(),
    v = u.cross(axis);
  double L = (end - start).len() / 2;
  V c = (start + end) * .5;
  V bend = mid - c;
  bend = bend - axis * bend.dot(axis);
  auto extent = [&](double a, double b, double e, double f) {
    return abs(a) * L + abs(b) * w * 1.2 + abs(e) * d * 1.2 + abs(f);
  };
  add(c,
      {extent(axis.x, u.x, v.x, bend.x), extent(axis.y, u.y, v.y, bend.y),
       extent(axis.z, u.z, v.z, bend.z)},
      blend, [=](V p) {
        double t = axis.dot(p) / L;
        V q = p - bend * max(0., 1 - t * t);
        double s = 1 - taper * clamp(t, -1., 1.);
        double f = V{t, q.dot(u) / (w * s), q.dot(v) / (d * s)}.len() - 1;
        return f * min({L, w, d});
      });
}

void nape() {
  lock({-46, -8, -54}, {-17, -82, -91}, {8, -146, -35}, 46, 32, {0, -.4, -1},
       .37, 9);
  for (double s : {-1., 1.}) {
    lock({7 * s, 91, -74}, {50 * s, -7, -137}, {36 * s, -141, -57}, 57, 29,
         {.3 * s, 0, -1}, .49, 11);
    lock({60 * s, 73, -64}, {104 * s, -26, -98}, {77 * s, -145, -26}, 51, 27,
         {s, 0, -.68}, .5, 8);
    lock({101 * s, 46, -40}, {130 * s, -40, -36}, {104 * s, -116, 39}, 47, 25,
         {s, 0, 0}, .43, 10);
    lock({58 * s, 101, -33}, {121 * s, 29, -79}, {134 * s, -58, -83}, 45, 25,
         {s, 0, -.7}, .46, 10);
    lock({14 * s, 123, -34}, {88 * s, 60, -116}, {120 * s, -26, -106}, 46, 23,
         {.58 * s, 0, -1}, .48, 7);
    lock({-16 * s, 127, -28}, {53 * s, 111, -106}, {93 * s, 38, -142}, 39, 21,
         {.4 * s, .45, -1}, .34, 7);
  }
  lock({-57, 124, -15}, {-46, 78, -131}, {49, -23, -155}, 46, 24, {0, .4, -1},
       .39, 7);
  lock({-14, 106, -66}, {18, 15, -144}, {84, -58, -139}, 41, 23, {.25, .3, -1},
       .42, 8);
  lock({-57, 86, -60}, {-76, 4, -137}, {-29, -83, -143}, 47, 23, {-.5, .3, -1},
       .45, 8);
  lock({15, 65, -67}, {-8, -31, -144}, {22, -102, -122}, 41, 21, {0, .2, -1},
       .52, 9);
}
// An artist-controlled path through the fringe and crown. The last coordinate
// is the radius of the lock, independent of the position of its spine.
struct Knot {
  double x, y, z, r;
  Knot operator+(Knot q) const { return {x + q.x, y + q.y, z + q.z, r + q.r}; }
  Knot operator*(double s) const { return {x * s, y * s, z * s, r * s}; }
};
void sweep(vector<Knot> k, V normal, double depth, double blend) {
  normal = normal.unit();
  const double aspect = 1 / (depth * depth) - 1;
  static vector<float> brush(N * N * N, 999);
  int x0 = N, y0 = N, z0 = N, x1 = 0, y1 = 0, z1 = 0;
  // Piecewise quadratic splines share tangents. Stamp a flattened cross-section
  // at short intervals, then combine the entire lock with the scalp only once.
  for (int m = 1; m < int(k.size()) - 1; ++m) {
    Knot a = m == 1 ? k[m - 1] : (k[m - 1] + k[m]) * .5;
    Knot b = k[m];
    Knot c = m == int(k.size()) - 2 ? k[m + 1] : (k[m] + k[m + 1]) * .5;
    int steps = max(14, int(1.15 * V{a.x - c.x, a.y - c.y, a.z - c.z}.len()));
    for (int step = 0; step <= steps; step++) {
      double t = double(step) / steps;
      Knot p = a * ((1 - t) * (1 - t)) + b * (2 * t * (1 - t)) + c * (t * t);
      double r = p.r + blend + 3;
      int lo = idx(p.x - r), hi = idx(p.x + r), ly = idx(p.y - r),
          hy = idx(p.y + r), lz = idx(p.z - r), hz = idx(p.z + r);
      x0 = min(x0, lo);
      x1 = max(x1, hi);
      y0 = min(y0, ly);
      y1 = max(y1, hy);
      z0 = min(z0, lz);
      z1 = max(z1, hz);
      for (int i = lo; i <= hi; i++) {
        double dx = i - N / 2 - p.x;
        for (int j = ly; j <= hy; j++) {
          double dy = j - N / 2 - p.y;
          double xy = dx * dx + dy * dy;
          if (xy > r * r)
            continue;
          double along = dx * normal.x + dy * normal.y;
          float *row = brush.data() + (i * N + j) * N;
          for (int l = lz; l <= hz; l++) {
            double dz = l - N / 2 - p.z;
            double h = along + dz * normal.z;
            double d = xy + dz * dz + aspect * h * h;
            if (d < r * r)
              row[l] = min(row[l], float((sqrt(d) - p.r) * depth));
          }
        }
      }
    }
  }
  for (int i = x0; i <= x1; ++i)
    for (int j = y0; j <= y1; ++j)
      for (int l = z0; l <= z1; ++l) {
        int n = (i * N + j) * N + l;
        float &a = field[n], &b = brush[n];
        if (b == 999)
          continue;
        double h = max(0., blend - abs(a - b));
        a = min(a, b) - h * h / (4 * blend);
        b = 999;
      }
}
void temples() {
  for (double s : {-1., 1.}) {
    lock({101 * s, 21, -51}, {138 * s, -17, 19}, {142 * s, -49, 50}, 38, 20,
         {s, 0, 0}, .42, 10);
    lock({95 * s, 58, 0}, {137 * s, -6, 51}, {137 * s, -62, 68}, 30, 17,
         {s, 0, .4}, .58, 8);
    lock({94 * s, 76, 9}, {148 * s, 13, 2}, {148 * s, -57, -22}, 46, 19,
         {s, 0, 0}, .38, 8);
    lock({60 * s, 104, 41}, {128 * s, 34, 73}, {152 * s, -24, 33}, 41, 26,
         {s, .15, .6}, .40, 12);
    // The front edge turns into the sideburns ahead of the ear.
    sweep({{102 * s, 50, 68, 27},
           {130 * s, 7, 78, 24},
           {131 * s, -24, 86, 18},
           {134 * s, -49, 76, 9}},
          {s, 0, .4}, .77, 10);
    sweep({{77 * s, 82, 63, 23},
           {115 * s, 69, 61, 29},
           {136 * s, 43, 49, 33},
           {153 * s, 24, 23, 29},
           {166 * s, 5, -10, 16},
           {181 * s, -1, -30, 5}},
          {s, .12, .2}, .77, 6);
    sweep({{35 * s, 116, 29, 20},
           {83 * s, 105, 44, 28},
           {111 * s, 91, 37, 30},
           {139 * s, 76, 20, 23},
           {163 * s, 62, -14, 5}},
          {s, .55, .4}, .76, 6);
  }
}
void fringe() {
  // Four large locks on the brow, with the two middle tips offset.
  sweep({{-42, 91, 66, 32},
         {-64, 68, 96, 42},
         {-81, 42, 119, 43},
         {-103, 17, 121, 39},
         {-127, -10, 111, 27},
         {-141, -25, 93, 12}},
        {-.6, .12, 1}, .81, 8);
  sweep({{-18, 107, 57, 37},
         {-32, 72, 119, 36},
         {-19, 32, 138, 33},
         {-6, 8, 148, 32},
         {8, -14, 151, 20},
         {14, -24, 155, 9}},
        {0, .1, 1}, .81, 6);
  sweep({{7, 91, 65, 28},
         {17, 49, 123, 33},
         {29, 11, 144, 25},
         {34, -16, 153, 7}},
        {.12, .1, 1}, .84, 5);
  sweep({{15, 94, 56, 39},
         {50, 63, 110, 42},
         {86, 32, 116, 40},
         {106, 5, 113, 35},
         {132, -17, 103, 21},
         {141, -27, 92, 10}},
        {.6, .12, 1}, .82, 7);
  // A second layer follows the crown across the main fringe.
  sweep({{-42, 121, 68, 16},
         {-71, 111, 104, 24},
         {-96, 82, 140, 28},
         {-115, 52, 142, 28},
         {-133, 30, 127, 20},
         {-150, 17, 115, 7}},
        {-.66, .3, 1}, .76, 6);
  sweep({{-39, 118, 71, 17},
         {-34, 106, 112, 24},
         {-24, 81, 145, 30},
         {-6, 51, 161, 31},
         {22, 30, 166, 20},
         {42, 21, 166, 7}},
        {0, .36, 1}, .78, 5);
  sweep({{-27, 117, 61, 16},
         {4, 116, 99, 21},
         {38, 91, 142, 26},
         {62, 60, 151, 24},
         {89, 36, 146, 7}},
        {.25, .36, 1}, .76, 5);
  sweep({{2, 120, 47, 17},
         {47, 111, 90, 25},
         {90, 85, 115, 28},
         {117, 60, 113, 23},
         {139, 47, 95, 7}},
        {.6, .36, 1}, .8, 7);
}
void crown() {
  for (double s : {-1., 1.})
    lock({56 * s, 102, 55}, {114 * s, 70, 24}, {147 * s, 19, -11}, 39, 19,
         {s, .4, 0}, .34, 12);
  sweep({{-73, 95, -9, 24},
         {-64, 114, 6, 18},
         {-34, 127, 14, 22},
         {18, 120, 17, 21}},
        {-.25, 1, 0}, .8, 13);
  sweep({{-17, 103, -39, 29},
         {24, 122, -38, 23},
         {55, 127, -20, 15},
         {76, 120, -2, 5}},
        {0, 1, 0}, .8, 8);
  sweep({{-96, 86, 18, 27},
         {-75, 107, 57, 27},
         {-41, 119, 72, 21},
         {4, 99, 75, 18}},
        {-.5, 1, .4}, .82, 13);
  sweep({{26, 106, 9, 28},
         {-29, 119, 10, 22},
         {-56, 118, 19, 17},
         {-85, 135, 36, 5}},
        {0, 1, 0}, .78, 12);
  sweep({{-65, 105, 29, 24},
         {-41, 132, 14, 25},
         {-9, 137, 2, 27},
         {25, 133, -12, 23},
         {58, 115, -24, 20}},
        {0, 1, 0}, .83, 10);
}
void extractSurface(vector<float> &, int, const char *);
int main() {
  cap();
  nape();
  temples();
  fringe();
  crown();
  extractSurface(field, N, "hair.obj");
}
