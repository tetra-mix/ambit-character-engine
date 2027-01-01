/* Compiled as C. The layouts below are version 1 and must never change. */
#include "ambit_renderer.h"

#include <stdio.h>

#define P sizeof(void*)
_Static_assert(sizeof(anr_str) == 2 * P && offsetof(anr_str, len) == P, "anr_str");
_Static_assert(sizeof(anr_placement) == 32 && offsetof(anr_placement, generation) == 8 && offsetof(anr_placement, x) == 16 &&
                   offsetof(anr_placement, h) == 28,
               "anr_placement");
_Static_assert(sizeof(anr_shadow) == 72 && offsetof(anr_shadow, ground_x) == 32, "anr_shadow");
_Static_assert(ANR_ACTIVITY == 1 && ANR_PLAY == 2 && ANR_EQUIP == 3 && ANR_REMOVE == 4 && ANR_REDUCED_MOTION == 5 &&
                   ANR_GESTURES == 6,
               "kinds");
_Static_assert(ANR_OK == 0 && ANR_INVALID == 1 && ANR_STALE == 2 && ANR_UNSUPPORTED == 3 && ANR_BLOCKED == 4 &&
                   ANR_GPU_ERROR == 5 && ANR_NO_TARGET == 6 && ANR_INTERNAL == 7,
               "statuses");

int main(void) {
  anr_str none = {NULL, 0};
  anr_ctx* ctx = NULL;
  size_t size = 0;
  if (anr_version() != ANR_VERSION) return 1;
  if (anr_create(NULL, none, &ctx) != ANR_INVALID || ctx != NULL) return 2;
  if (anr_get_error(NULL, 0, &size) != ANR_OK || size < 2) return 3;
  if (anr_frame(NULL, NULL, 0, 0.0) != ANR_INVALID) return 4;
  if (anr_dress(NULL, 1, 1, none) != ANR_INVALID) return 5;
  if (anr_face(NULL, 1, 1, 0.0, 0.0) != ANR_INVALID) return 6;
  if (anr_bend(NULL, 1, 1, 0.0, 1.0) != ANR_INVALID) return 7;
  if (anr_express(NULL, 1, 1, none, 0.0) != ANR_INVALID) return 8;
  if (anr_react(NULL, 1, 1, ANR_ENJOY, 1.0) != ANR_INVALID) return 9;
  if (anr_cast(NULL, 1, 1, NULL) != ANR_INVALID) return 10;
  anr_unload(NULL, 1, 1);
  anr_destroy(&ctx);
  anr_destroy(NULL);
  puts("ambit_renderer.h passed");
  return 0;
}
