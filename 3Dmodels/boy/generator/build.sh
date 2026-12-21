set -euo pipefail
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
mkdir -p boy
g++ -std=c++17 -fopenmp -O2 -Ideps/usr/include -Ideps/usr/include/eigen3 -Ideps/libigl-2.5.0/include -c surface.cpp -o surface.o
g++ -std=c++17 -fopenmp -O3 sculpt.cpp surface.o -o sculpt -l:libopenvdb.so.10.0 -l:libtbb.so.12 -l:libImath-3_1.so.29
./sculpt
python3 mesh.py
python3 package.py
python3 shade.py
