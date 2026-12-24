cmake_minimum_required(VERSION 3.24)
# The example is C. CXX is for the static library, which needs the C++ runtime when it is linked.
project(ambit_headless C CXX)

find_package(ambit REQUIRED)
add_executable(headless main.c)
target_link_libraries(headless PRIVATE ambit::ambit)
