FetchContent_Declare(sokol
  GIT_REPOSITORY https://github.com/floooh/sokol.git
  GIT_TAG 5dbd803c64d44a7371af06c7c9c7419e698dba05
  SOURCE_SUBDIR none)
FetchContent_Declare(json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
  SOURCE_SUBDIR none)
FetchContent_MakeAvailable(sokol json)

add_library(ace_renderer OBJECT
  package/package.cpp
  render/sokol_renderer.cpp
  surface/offscreen.cpp
  surface/sokol.cpp)
target_link_libraries(ace_renderer PUBLIC ace_core)
target_include_directories(ace_renderer SYSTEM PUBLIC ${sokol_SOURCE_DIR} ${json_SOURCE_DIR}/include)
set_target_properties(ace_renderer PROPERTIES POSITION_INDEPENDENT_CODE ON CXX_VISIBILITY_PRESET hidden
  VISIBILITY_INLINES_HIDDEN ON)

if(WIN32)
  target_sources(ace_renderer PRIVATE surface/d3d11.cpp)
  target_compile_definitions(ace_renderer PUBLIC SOKOL_D3D11 NOMINMAX WIN32_LEAN_AND_MEAN)
  set(ACE_GPU_LIBRARIES d3d11 dxgi dxguid dcomp d3dcompiler)
elseif(APPLE)
  enable_language(OBJCXX)
  target_sources(ace_renderer PRIVATE surface/metal.mm)
  target_compile_definitions(ace_renderer PUBLIC SOKOL_METAL)
  set_source_files_properties(surface/sokol.cpp PROPERTIES LANGUAGE OBJCXX)
  set_source_files_properties(surface/metal.mm surface/sokol.cpp PROPERTIES COMPILE_OPTIONS -fobjc-arc)
  set(ACE_GPU_LIBRARIES "-framework Metal" "-framework QuartzCore" "-framework CoreGraphics" "-framework Foundation")
else()
  target_sources(ace_renderer PRIVATE surface/device_gl.cpp)
  target_compile_definitions(ace_renderer PUBLIC SOKOL_GLCORE)
  set(ACE_GPU_LIBRARIES GL EGL)
endif()
if(NOT MSVC)
  target_compile_options(ace_renderer PRIVATE -Wall -Wextra)
  set_property(SOURCE render/sokol_renderer.cpp APPEND PROPERTY COMPILE_OPTIONS -Wno-unused-function
    -Wno-missing-field-initializers)
  set_property(SOURCE surface/sokol.cpp APPEND PROPERTY COMPILE_OPTIONS -w)
endif()

set(ACE_RENDERER_OBJECTS $<TARGET_OBJECTS:ace_core> $<TARGET_OBJECTS:ace_renderer>)
if(AMBIT_SHARED)
  add_library(ambit_renderer SHARED api/ambit_renderer.cpp ${ACE_RENDERER_OBJECTS})
  target_compile_definitions(ambit_renderer PRIVATE AMBIT_BUILD)
else()
  add_library(ambit_renderer STATIC api/ambit_renderer.cpp ${ACE_RENDERER_OBJECTS})
  target_compile_definitions(ambit_renderer PUBLIC AMBIT_STATIC)
endif()
target_include_directories(ambit_renderer PUBLIC $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/api>
  $<INSTALL_INTERFACE:include>)
target_include_directories(ambit_renderer PRIVATE
  $<TARGET_PROPERTY:ace_renderer,INTERFACE_INCLUDE_DIRECTORIES> $<TARGET_PROPERTY:ace_core,INTERFACE_INCLUDE_DIRECTORIES>)
target_compile_definitions(ambit_renderer PRIVATE $<TARGET_PROPERTY:ace_renderer,INTERFACE_COMPILE_DEFINITIONS>)
target_compile_options(ambit_renderer PRIVATE $<TARGET_PROPERTY:ace_core,INTERFACE_COMPILE_OPTIONS>)
target_link_libraries(ambit_renderer PRIVATE $<BUILD_INTERFACE:glm::glm-header-only> ${ACE_GPU_LIBRARIES})
set_target_properties(ambit_renderer PROPERTIES VERSION ${AMBIT_VERSION} SOVERSION 1 CXX_VISIBILITY_PRESET hidden
  VISIBILITY_INLINES_HIDDEN ON)

# A CMake package of its own. It may be missing, since a build can stop after ambit_native.
install(TARGETS ambit_renderer EXPORT ambit_renderer OPTIONAL)
install(FILES api/ambit_renderer.h DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(EXPORT ambit_renderer NAMESPACE ambit:: FILE ambit_rendererConfig.cmake
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/ambit_renderer)
write_basic_package_version_file(${CMAKE_CURRENT_BINARY_DIR}/ambit_rendererConfigVersion.cmake VERSION ${AMBIT_VERSION}
  COMPATIBILITY SameMinorVersion)
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/ambit_rendererConfigVersion.cmake
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/ambit_renderer)

add_executable(package_test tests/main.cpp tests/package_test.cpp package/package.cpp)
target_link_libraries(package_test PRIVATE ace_core)
target_include_directories(package_test SYSTEM PRIVATE ${json_SOURCE_DIR}/include)
target_compile_definitions(package_test PRIVATE ACE_REPO_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
add_test(NAME package_test COMMAND package_test)

# Knows nothing but the header and the library, and looks at the pixels.
add_executable(renderer_test tests/main.cpp tests/renderer_test.cpp)
target_link_libraries(renderer_test PRIVATE ambit_renderer)
target_compile_definitions(renderer_test PRIVATE ACE_REPO_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
add_test(NAME renderer_test COMMAND renderer_test)

add_executable(renderer_abi_test tests/renderer_abi_test.c)
set_target_properties(renderer_abi_test PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON)
target_link_libraries(renderer_abi_test PRIVATE ambit_renderer)
add_test(NAME renderer_abi_test COMMAND renderer_abi_test)

if(APPLE OR WIN32)
  # They need a session with a screen.
  add_library(ambit::ambit_renderer ALIAS ambit_renderer)
endif()
if(APPLE)
  add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../native/examples/overlay-macos overlay-macos)
  # Draws for a few seconds and asks the system where clicks would land.
  add_test(NAME overlay COMMAND overlay --measure 3)
elseif(WIN32)
  add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../native/examples/overlay-windows overlay-windows)
  # Next to the DLL.
  set_target_properties(overlay PROPERTIES RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})
  # Looks at the screen and moves the real mouse.
  add_test(NAME overlay COMMAND overlay --check ${CMAKE_CURRENT_BINARY_DIR}/overlay.bmp)
endif()
