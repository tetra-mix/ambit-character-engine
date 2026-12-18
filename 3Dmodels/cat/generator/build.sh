set -e
g++ -std=c++17 -O1 -Ideps/usr/include -Ideps/usr/include/eigen3 -Ideps/libigl-2.5.0/include cat.cpp -o cat -l:libopenvdb.so.10.0 -l:libtbb.so.12 -l:libImath-3_1.so.29
./cat
