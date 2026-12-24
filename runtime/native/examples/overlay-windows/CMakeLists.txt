cmake_minimum_required(VERSION 3.24)
project(overlay CXX)

if(NOT TARGET ambit::ambit_renderer)
  find_package(ambit_renderer REQUIRED)
endif()

add_executable(overlay main.cpp)
target_compile_features(overlay PRIVATE cxx_std_20)
target_compile_definitions(overlay PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN
  AMBIT_CATALOG="${CMAKE_CURRENT_SOURCE_DIR}/../../../../3Dmodels/catalog.json")
if(MSVC)
  target_compile_options(overlay PRIVATE /W4 /utf-8)
endif()
target_link_libraries(overlay PRIVATE ambit::ambit_renderer user32 gdi32 shell32 wtsapi32 psapi dwmapi)
