cmake_minimum_required(VERSION 3.24)
project(overlay OBJCXX CXX)

if(NOT TARGET ambit::ambit_renderer)
  find_package(ambit_renderer REQUIRED)
endif()

add_executable(overlay main.mm)
set_target_properties(overlay PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED ON)
target_compile_options(overlay PRIVATE -fobjc-arc -Wall -Wextra)
target_compile_definitions(overlay PRIVATE AMBIT_CATALOG="${CMAKE_CURRENT_SOURCE_DIR}/../../../../3Dmodels/catalog.json")
target_link_libraries(overlay PRIVATE ambit::ambit_renderer "-framework AppKit" "-framework QuartzCore")
