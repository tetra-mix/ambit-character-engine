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
  model/model.cpp
  attachment/attachment.cpp
  session/session.cpp)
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
    tests/dynamics_test.cpp tests/session_test.cpp
    tests/model_test.cpp tests/profile_interaction_test.cpp)
  target_link_libraries(ace_tests PRIVATE ace_core)
  target_compile_definitions(ace_tests PRIVATE ACE_REPO_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
  add_test(NAME ace_tests COMMAND ace_tests)
  add_executable(parity_trace tests/parity_trace.cpp)
  target_link_libraries(parity_trace PRIVATE ace_core)
endif()
