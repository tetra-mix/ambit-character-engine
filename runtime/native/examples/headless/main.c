/* Moves a character for two seconds and prints where it is. Nothing is drawn. */
#include <ambit.h>
#include <stdio.h>
#include <stdlib.h>

static void check(ambit_instance* character, ambit_status status, const char* what) {
  char message[256] = "";
  size_t required = 0;
  if (status == AMBIT_OK) return;
  if (character) ambit_get_error(character, message, sizeof message, &required);
  fprintf(stderr, "%s failed with %d: %s\n", what, (int)status, message);
  exit(1);
}

static uint8_t* read_file(const char* path, size_t* size) {
  FILE* f = fopen(path, "rb");
  uint8_t* bytes = NULL;
  long length;
  if (!f || fseek(f, 0, SEEK_END) != 0 || (length = ftell(f)) <= 0) {
    fprintf(stderr, "cannot read %s\n", path);
    exit(1);
  }
  rewind(f);
  bytes = malloc((size_t)length);
  if (!bytes || fread(bytes, 1, (size_t)length, f) != (size_t)length) exit(1);
  fclose(f);
  *size = (size_t)length;
  return bytes;
}

int main(int argc, char** argv) {
  const ambit_options options = {sizeof(ambit_options), AMBIT_ABI_VERSION, 1};
  const ambit_binding bindings[] = {
      {AMBIT_FACE_BLINK_LEFT, {"Eye.L", 5}, {"Blink", 5}},
      {AMBIT_FACE_BLINK_RIGHT, {"Eye.R", 5}, {"Blink", 5}},
  };
  const ambit_anchor head = {{"head", 4}, {"Head", 4}, {0.0f, 449.4311f, 9.3837f}, {0.0f, 0.0f, 0.0f, 1.0f}};
  const ambit_model_desc desc = {sizeof(ambit_model_desc), 0.15f, 16.0f, bindings, 2, &head, 1};
  ambit_instance* character = NULL;
  uint8_t* glb;
  size_t size;
  uint32_t result;
  int frame;

  if (argc != 2) {
    fprintf(stderr, "usage: headless <3Dmodels/boy/model.glb>\n");
    return 2;
  }
  check(NULL, ambit_create(&options, &character), "ambit_create");
  glb = read_file(argv[1], &size);
  check(character, ambit_load_model(character, glb, size, &desc), "ambit_load_model");
  free(glb);
  check(character, ambit_set_activity(character, AMBIT_ACTIVITY_WORKING), "ambit_set_activity");
  check(character, ambit_play(character, AMBIT_MOTION_LITTLE_HOP, 1.0f, 1.0f, &result), "ambit_play");

  for (frame = 0; frame < 120; frame++) {
    ambit_event events[16];
    size_t count = 0, i;
    check(character, ambit_tick(character, 1.0 / 60.0), "ambit_tick");
    /* A host that draws would hand the matrix and the weights to its renderer here. */
    if (frame % 15 == 14) {
      ambit_snapshot s;
      s.struct_size = sizeof s;
      check(character, ambit_get_snapshot(character, &s), "ambit_get_snapshot");
      printf("%.2f s  height %+.3f  eyes %.2f %.2f\n", (frame + 1) / 60.0, s.root_column_major[13], s.face[0], s.face[1]);
    }
    check(character, ambit_read_events(character, events, 16, &count), "ambit_read_events");
    for (i = 0; i < count; i++) {
      printf("%.2f s  motion %u %s\n", (frame + 1) / 60.0, (unsigned)events[i].motion,
             events[i].type == AMBIT_EVENT_START ? "started" : "ended");
    }
  }
  ambit_destroy(&character);
  return 0;
}
