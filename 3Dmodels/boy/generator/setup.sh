set -euo pipefail
cd "$(dirname "$0")"
mkdir -p deps
for p in \
    o/openvdb/libopenvdb-dev_10.0.1-2.3+b1_amd64 \
    o/onetbb/libtbb-dev_2022.1.0-1+deb13u1_amd64 \
    e/eigen3/libeigen3-dev_3.4.0-5_all \
    b/boost1.83/libboost1.83-dev_1.83.0-4.2_amd64 \
    i/imath/libimath-dev_3.1.12-1+b3_amd64; do
    curl -fsSL "https://deb.debian.org/debian/pool/main/$p.deb" -o deps/pkg.deb
    dpkg-deb -x deps/pkg.deb deps
done
curl -fLsS https://codeload.github.com/libigl/libigl/tar.gz/refs/tags/v2.5.0 | tar xz -C deps
