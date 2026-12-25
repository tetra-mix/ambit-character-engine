# The C library for apps in C, C++, Objective-C++ or Swift. Cargo builds it, and this makes it a CMake package. See README.md.
cmake_minimum_required(VERSION 3.24)
project(ambit C)

option(AMBIT_SHARED "Build a shared library" ON)
option(AMBIT_RENDERER "With ambit_renderer.h. Without it there is only ambit.h, which needs no GPU" ON)
option(AMBIT_EXAMPLES "Build the tests and the examples" ${PROJECT_IS_TOP_LEVEL})
set(AMBIT_VERSION 0.6.0)

set(crate ${CMAKE_CURRENT_SOURCE_DIR}/../crates/ambit-native)
set(target_dir ${CMAKE_CURRENT_BINARY_DIR}/cargo)
set(arguments --release --locked --manifest-path ${crate}/Cargo.toml --target-dir ${target_dir})
if(NOT AMBIT_RENDERER)
  list(APPEND arguments --no-default-features)
endif()
if(NOT AMBIT_SHARED)
  set(name ${CMAKE_STATIC_LIBRARY_PREFIX}ambit_native${CMAKE_STATIC_LIBRARY_SUFFIX})
  list(APPEND arguments --crate-type staticlib)
else()
  set(name ${CMAKE_SHARED_LIBRARY_PREFIX}ambit_native${CMAKE_SHARED_LIBRARY_SUFFIX})
  list(APPEND arguments --crate-type cdylib)
  # Without a name of its own, a program would look for it where it was built.
  if(APPLE)
    list(APPEND arguments -- -C link-arg=-Wl,-install_name,@rpath/${name})
  elseif(NOT WIN32)
    list(APPEND arguments -- -C link-arg=-Wl,-soname,${name})
  endif()
endif()
set(files ${target_dir}/release/${name})
if(AMBIT_SHARED AND WIN32)
  list(APPEND files ${target_dir}/release/${name}.lib)
endif()

# Always runs, since only Cargo knows what has changed.
add_custom_target(ambit_cargo ALL COMMAND cargo rustc ${arguments} BYPRODUCTS ${files} USES_TERMINAL VERBATIM)

include(GNUInstallDirs)
include(CMakePackageConfigHelpers)
configure_file(ambitConfig.cmake.in ambitConfig.cmake @ONLY)
write_basic_package_version_file(ambitConfigVersion.cmake VERSION ${AMBIT_VERSION} COMPATIBILITY SameMinorVersion)
if(AMBIT_SHARED AND WIN32)
  install(FILES ${target_dir}/release/${name} DESTINATION ${CMAKE_INSTALL_BINDIR})
  install(FILES ${target_dir}/release/${name}.lib DESTINATION ${CMAKE_INSTALL_LIBDIR})
else()
  install(FILES ${files} DESTINATION ${CMAKE_INSTALL_LIBDIR})
endif()
install(DIRECTORY ${crate}/include/ DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/ambitConfig.cmake ${CMAKE_CURRENT_BINARY_DIR}/ambitConfigVersion.cmake
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/ambit)

# The same target as in the package, for whoever adds this directory to their build.
set(ambit_library_dir ${target_dir}/release)
set(ambit_runtime_dir ${target_dir}/release)
set(ambit_include_dir ${crate}/include)
include(${CMAKE_CURRENT_BINARY_DIR}/ambitConfig.cmake)
add_dependencies(ambit::ambit ambit_cargo)

if(NOT AMBIT_EXAMPLES)
  return()
endif()
enable_testing()
# CMake looks into a library to see that macOS needs this, but there is no library yet when it does.
set(CMAKE_BUILD_RPATH ${target_dir}/release)

# Hosts in C that know nothing but the headers and the library.
function(add_c_test test)
  add_executable(${test} tests/${test}.c)
  set_target_properties(${test} PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON)
  target_link_libraries(${test} PRIVATE ambit::ambit)
  if(MSVC)
    target_compile_options(${test} PRIVATE /W3)
  else()
    target_compile_options(${test} PRIVATE -Wall -Wextra)
  endif()
  if(WIN32 AND AMBIT_SHARED)
    add_custom_command(TARGET ${test} POST_BUILD
      COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:ambit::ambit> $<TARGET_FILE_DIR:${test}>)
  endif()
  add_test(NAME ${test} COMMAND ${test} ${ARGN})
endfunction()

add_c_test(ambit ${CMAKE_CURRENT_SOURCE_DIR}/../test/fixtures/face-sphere.glb)
if(AMBIT_RENDERER)
  add_c_test(ambit_renderer)
  # These need a session with a screen.
  if(APPLE)
    add_subdirectory(examples/overlay-macos)
    # Draws for a few seconds and asks the system where clicks would land.
    add_test(NAME overlay COMMAND overlay --measure 3)
  elseif(WIN32)
    add_subdirectory(examples/overlay-windows)
    set_target_properties(overlay PROPERTIES RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})
    if(AMBIT_SHARED)
      add_custom_command(TARGET overlay POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:ambit::ambit> $<TARGET_FILE_DIR:overlay>)
    endif()
    # Looks at the screen and moves the real mouse.
    add_test(NAME overlay COMMAND overlay --check ${CMAKE_CURRENT_BINARY_DIR}/overlay.bmp)
  endif()
endif()
