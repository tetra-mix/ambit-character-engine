cmake_minimum_required(VERSION 3.24)
project(ambit_headless C)

find_package(ambit REQUIRED)
add_executable(headless main.c)
target_link_libraries(headless PRIVATE ambit::ambit)
