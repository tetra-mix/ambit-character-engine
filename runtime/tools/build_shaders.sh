#!/bin/sh
# Writes cpp/render/shaders/character.glsl.h. Needs sokol-shdc from this commit of floooh/sokol-tools-bin:
# 4f5b2796806875dcf0a5a5dfa9f9dab462726a5e
# Usage: SHDC=<path to sokol-shdc> tools/build_shaders.sh
set -eu
cd "$(dirname "$0")/../cpp/render/shaders"
"${SHDC:-sokol-shdc}" --input character.glsl --output character.glsl.h --slang glsl410:hlsl5:metal_macos \
  --format sokol --ifdef --no-log-cmdline
