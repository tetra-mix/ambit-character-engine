/* Compiled as C, against the shared library alone. The layouts below are ABI version 1 and must never change. */
#include "ambit.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define P sizeof(void*)
_Static_assert(sizeof(float) == 4 && sizeof(size_t) == P, "a platform the ABI does not cover");
_Static_assert(sizeof(ambit_str) == 2 * P && offsetof(ambit_str, len) == P, "ambit_str");
_Static_assert(sizeof(ambit_event) == 12 && offsetof(ambit_event, motion) == 4 && offsetof(ambit_event, reason) == 8, "ambit_event");
_Static_assert(sizeof(ambit_binding) == 5 * P && offsetof(ambit_binding, node) == P && offsetof(ambit_binding, target) == 3 * P,
               "ambit_binding");
_Static_assert(offsetof(ambit_anchor, node) == 2 * P && offsetof(ambit_anchor, position) == 4 * P &&
                   offsetof(ambit_anchor, rotation_xyzw) == 4 * P + 12 && sizeof(ambit_anchor) == (4 * P + 28 + P - 1) / P * P,
               "ambit_anchor");
_Static_assert(sizeof(ambit_options) == 16 && offsetof(ambit_options, abi_version) == 4 && offsetof(ambit_options, seed) == 8,
               "ambit_options");
_Static_assert(offsetof(ambit_model_desc, jump_height) == 4 && offsetof(ambit_model_desc, tilt_degrees) == 8 &&
                   offsetof(ambit_model_desc, bindings) == (12 + P - 1) / P * P &&
                   offsetof(ambit_model_desc, anchor_count) == offsetof(ambit_model_desc, bindings) + 3 * P,
               "ambit_model_desc");
_Static_assert(offsetof(ambit_snapshot, frame_no) == 8 && offsetof(ambit_snapshot, model_generation) == 16 &&
                   offsetof(ambit_snapshot, root_column_major) == 24 && offsetof(ambit_snapshot, face) == 88 &&
                   offsetof(ambit_snapshot, extent_radius) == 104 && offsetof(ambit_snapshot, extent_top) == 108 &&
                   offsetof(ambit_snapshot, jump_height) == 112 && sizeof(ambit_snapshot) == 120,
               "ambit_snapshot");

static void expect(int ok, const char* what) {
  if (ok) return;
  fprintf(stderr, "FAIL %s\n", what);
  exit(1);
}

static ambit_str str(const char* s) {
  ambit_str out;
  out.data = s;
  out.len = strlen(s);
  return out;
}

int main(int argc, char** argv) {
  static uint8_t glb[4 << 20];
  size_t size, waiting = 0;
  FILE* f;
  uint32_t result = 99;
  int i;
  ambit_instance* character = NULL;
  ambit_options options = {sizeof(ambit_options), AMBIT_ABI_VERSION, 1};
  ambit_binding bindings[2];
  ambit_anchor anchors[2];
  ambit_model_desc desc;
  ambit_snapshot snapshot;
  ambit_event events[2];

  expect(argc == 2, "usage: abi_test <face-sphere.glb>");
  f = fopen(argv[1], "rb");
  expect(f != NULL, "open the GLB");
  size = fread(glb, 1, sizeof glb, f);
  fclose(f);

  memset(bindings, 0, sizeof bindings);
  bindings[0].face = AMBIT_FACE_BLINK_LEFT;
  bindings[0].node = str("Ball");
  bindings[0].target = str("Blink.L");
  bindings[1].face = AMBIT_FACE_BLINK_RIGHT;
  bindings[1].node = str("Ball");
  bindings[1].target = str("Blink.R");
  memset(anchors, 0, sizeof anchors);
  anchors[0].name = str("head");
  anchors[0].position[1] = 1.0f;
  anchors[0].rotation_xyzw[3] = 1.0f;
  anchors[1].name = str("face");
  anchors[1].position[2] = 0.5f;
  anchors[1].rotation_xyzw[3] = 1.0f;
  memset(&desc, 0, sizeof desc);
  desc.struct_size = sizeof desc;
  desc.jump_height = 0.15f;
  desc.tilt_degrees = 16.0f;
  desc.bindings = bindings;
  desc.binding_count = 2;
  desc.anchors = anchors;
  desc.anchor_count = 2;

  expect(ambit_abi_version() == AMBIT_ABI_VERSION, "version");
  expect(ambit_create(&options, &character) == AMBIT_OK, "create");
  expect(ambit_load_model(character, glb, size, &desc) == AMBIT_OK, "load");
  expect(ambit_set_activity(character, AMBIT_ACTIVITY_WORKING) == AMBIT_OK, "activity");
  /* Only works when both elements of the array were read, since a blink needs both eyes. */
  expect(ambit_play(character, AMBIT_MOTION_DOUBLE_BLINK, 1.0f, 1.0f, &result) == AMBIT_OK && result == AMBIT_PLAY_STARTED, "play");
  for (i = 0; i < 60; i++) expect(ambit_tick(character, 1.0 / 60.0) == AMBIT_OK, "tick");
  memset(&snapshot, 0, sizeof snapshot);
  snapshot.struct_size = sizeof snapshot;
  expect(ambit_get_snapshot(character, &snapshot) == AMBIT_OK && snapshot.frame_no == 60, "snapshot");
  expect(snapshot.root_column_major[15] == 1.0f && snapshot.jump_height == 0.15f, "matrix");
  expect(ambit_read_events(character, events, 2, &waiting) == AMBIT_OK && waiting == 2, "events");
  expect(events[1].type == AMBIT_EVENT_END && events[1].motion == AMBIT_MOTION_DOUBLE_BLINK, "the second event");
  expect(ambit_destroy(&character) == AMBIT_OK && character == NULL, "destroy");
  puts("abi_test passed");
  return 0;
}
