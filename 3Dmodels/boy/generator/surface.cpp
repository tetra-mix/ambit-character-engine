#include <algorithm>
#include <igl/writeOBJ.h>
#include <openvdb/openvdb.h>
#include <openvdb/tools/VolumeToMesh.h>
#include <vector>
void extractSurface(std::vector<float> &values, int n, const char *path) {
  openvdb::initialize();
  // Smooth the narrow band before extracting the zero isosurface.
  std::vector<float> tmp(values.size(), 12);
  for (float &a : values)
    a = std::clamp(a, -12.f, 12.f);
  for (int step : {1, n, n * n, 1, n, n * n}) {
#pragma omp parallel for
    for (int i = 2 * step; i < int(values.size()) - 2 * step; ++i)
      tmp[i] = (values[i - 2 * step] + 4 * values[i - step] + 6 * values[i] +
                4 * values[i + step] + values[i + 2 * step]) /
               16;
    values.swap(tmp);
  }
  auto grid = openvdb::FloatGrid::create(12.f);
  grid->setTransform(openvdb::math::Transform::createLinearTransform(1.));
  auto acc = grid->getAccessor();
  for (int x = 0; x < n; ++x)
    for (int y = 0; y < n; ++y)
      for (int z = 0; z < n; ++z) {
        float f = values[(x * n + y) * n + z];
        if (f < 12)
          acc.setValue(openvdb::Coord(x - n / 2, y - n / 2, z - n / 2), f);
      }
  std::vector<openvdb::Vec3s> points;
  std::vector<openvdb::Vec4I> quads;
  openvdb::tools::volumeToMesh(*grid, points, quads, 0.);
  Eigen::MatrixXd v(points.size(), 3);
  Eigen::MatrixXi faces(quads.size() * 2, 3);
  for (size_t i = 0; i < points.size(); ++i)
    v.row(i) << points[i][0], points[i][1], points[i][2];
  for (size_t i = 0; i < quads.size(); ++i) {
    auto q = quads[i];
    faces.row(2 * i) << q[0], q[1], q[2];
    faces.row(2 * i + 1) << q[0], q[2], q[3];
  }
  if (!igl::writeOBJ(path, v, faces))
    throw std::runtime_error(path);
}
