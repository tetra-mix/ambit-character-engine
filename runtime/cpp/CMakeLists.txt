cmake_minimum_required(VERSION 3.24)
project(ambit_character_runtime CXX C)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

include(FetchContent)
set(GLM_BUILD_LIBRARY OFF CACHE BOOL "" FORCE)
set(GLM_BUILD_TESTS OFF CACHE BOOL "" FORCE)
FetchContent_Declare(glm
  GIT_REPOSITORY https://github.com/g-truc/glm.git
  GIT_TAG 0af55ccecd98d4e5a8d1fad7de25ba429d60e863
  GIT_SHALLOW FALSE)
FetchContent_Declare(cgltf
  GIT_REPOSITORY https://github.com/jkuhlmann/cgltf.git
  GIT_TAG 52c23814dbb60c2fbb54750ddf41d342d432a498
  SOURCE_SUBDIR none)
FetchContent_MakeAvailable(glm cgltf)

add_library(ace_core STATIC
  core/behavior.cpp
  core/controller.cpp
  core/frame.cpp
  core/motions.cpp
  core/names.cpp
  model/model.cpp
  appearance/appearance.cpp
  attachment/attachment.cpp
  render/draw_list.cpp
  session/session.cpp
  scene/scene.cpp)
target_include_directories(ace_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR} ${cgltf_SOURCE_DIR})
target_link_libraries(ace_core PUBLIC glm::glm-header-only)
target_compile_definitions(ace_core PUBLIC GLM_FORCE_SILENT_WARNINGS)
if(MSVC)
  target_compile_options(ace_core PUBLIC /utf-8 PRIVATE /W3)
  target_compile_definitions(ace_core PRIVATE _CRT_SECURE_NO_WARNINGS)
else()
  # Fused operations round differently. Without this, a motion can end one frame earlier on ARM than in the browser.
  target_compile_options(ace_core PUBLIC -ffp-contract=off PRIVATE -Wall -Wextra)
endif()

if(EMSCRIPTEN)
  add_executable(runtime render/renderer.cpp wasm/exports.cpp)
  target_link_libraries(runtime PRIVATE ace_core)
  target_compile_options(runtime PRIVATE -Wall -Wextra)
  set_target_properties(runtime PROPERTIES SUFFIX ".mjs")
  target_link_options(runtime PRIVATE
    -sMODULARIZE=1
    -sEXPORT_ES6=1
    -sEXPORT_NAME=createRuntime
    -sENVIRONMENT=web
    -sFILESYSTEM=0
    -sALLOW_MEMORY_GROWTH=1
    -sMAXIMUM_MEMORY=2GB
    -sMIN_WEBGL_VERSION=2
    -sMAX_WEBGL_VERSION=2
    -sEXPORTED_FUNCTIONS=_malloc,_free
    -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToUTF8,lengthBytesUTF8,GL)

  option(ACE_PARITY "Build the trace that is compared with the native build" OFF)
  if(ACE_PARITY)
    add_executable(parity_trace tests/parity_trace.cpp)
    target_link_libraries(parity_trace PRIVATE ace_core)
    set_target_properties(parity_trace PROPERTIES SUFFIX ".cjs")
    target_link_options(parity_trace PRIVATE -sENVIRONMENT=node -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1)
  endif()
else()
  enable_testing()
  add_executable(ace_tests tests/main.cpp tests/core_test.cpp tests/behavior_test.cpp tests/attachment_test.cpp tests/fitting_test.cpp
    tests/dynamics_test.cpp tests/session_test.cpp tests/abi_behavior_test.cpp api/ambit.cpp
    tests/model_test.cpp tests/profile_interaction_test.cpp tests/scene_test.cpp tests/appearance_test.cpp)
  target_link_libraries(ace_tests PRIVATE ace_core)
  target_compile_definitions(ace_tests PRIVATE AMBIT_STATIC ACE_REPO_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
  add_test(NAME ace_tests COMMAND ace_tests)
  add_executable(parity_trace tests/parity_trace.cpp)
  target_link_libraries(parity_trace PRIVATE ace_core)

  # The C library. See ../native/README.md.
  option(AMBIT_SHARED "Build the C library as a shared library" ON)
  set(AMBIT_VERSION 0.2.0)
  set(AMBIT_ABI 1)
  set_target_properties(ace_core PROPERTIES POSITION_INDEPENDENT_CODE ON CXX_VISIBILITY_PRESET hidden
    VISIBILITY_INLINES_HIDDEN ON)
  if(AMBIT_SHARED)
    add_library(ambit_native SHARED api/ambit.cpp $<TARGET_OBJECTS:ace_core>)
    target_compile_definitions(ambit_native PRIVATE AMBIT_BUILD)
  else()
    add_library(ambit_native STATIC api/ambit.cpp $<TARGET_OBJECTS:ace_core>)
    target_compile_definitions(ambit_native PUBLIC AMBIT_STATIC)
  endif()
  target_include_directories(ambit_native PUBLIC $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/api>
    $<INSTALL_INTERFACE:include> PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
  target_compile_options(ambit_native PRIVATE $<TARGET_PROPERTY:ace_core,INTERFACE_COMPILE_OPTIONS>)
  target_link_libraries(ambit_native PRIVATE $<BUILD_INTERFACE:glm::glm-header-only>)
  set_target_properties(ambit_native PROPERTIES OUTPUT_NAME ambit EXPORT_NAME ambit VERSION ${AMBIT_VERSION}
    SOVERSION ${AMBIT_ABI} CXX_VISIBILITY_PRESET hidden VISIBILITY_INLINES_HIDDEN ON)

  include(GNUInstallDirs)
  include(CMakePackageConfigHelpers)
  install(TARGETS ambit_native EXPORT ambit)
  install(FILES api/ambit.h DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
  install(EXPORT ambit NAMESPACE ambit:: FILE ambitConfig.cmake DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/ambit)
  write_basic_package_version_file(${CMAKE_CURRENT_BINARY_DIR}/ambitConfigVersion.cmake VERSION ${AMBIT_VERSION}
    COMPATIBILITY SameMinorVersion)
  install(FILES ${CMAKE_CURRENT_BINARY_DIR}/ambitConfigVersion.cmake DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/ambit)

  # A client in C that knows nothing but the header and the library.
  add_executable(abi_test tests/abi_test.c)
  set_target_properties(abi_test PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON)
  target_link_libraries(abi_test PRIVATE ambit_native)
  add_test(NAME abi_test COMMAND abi_test ${CMAKE_CURRENT_SOURCE_DIR}/../test/fixtures/face-sphere.glb)

  # The renderer, a library of its own. See ../native/README.md.
  if(WIN32 OR CMAKE_SYSTEM_NAME STREQUAL "Darwin")
    set(ACE_CAN_RENDER ON)
  else()
    find_package(OpenGL COMPONENTS EGL)
    if(OPENGL_gl_LIBRARY AND OpenGL_EGL_FOUND)
      set(ACE_CAN_RENDER ON)
    else()
      set(ACE_CAN_RENDER OFF)
    endif()
  endif()
  option(AMBIT_RENDERER "Build the renderer library" ${ACE_CAN_RENDER})
  if(NOT AMBIT_RENDERER)
    message(STATUS "The renderer is left out. On Linux it needs the headers of OpenGL and EGL.")
  else()
    include(renderer.cmake)
  endif()
endif()
