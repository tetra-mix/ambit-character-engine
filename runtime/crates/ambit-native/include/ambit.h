/*
 * The C interface of the Ambit Character Engine, ABI version 1.
 *
 * It moves a character and tells the host what to draw. It opens no files, starts no threads and draws nothing.
 *
 * - An instance belongs to one thread at a time. There are no locks and no callbacks. Two instances share nothing.
 * - Pointers handed to a function are borrowed until it returns. What the library needs later, it copies.
 * - Nothing the library returns points into the library. The host owns every buffer.
 * - Strings are UTF-8 with a length, and need no terminating NUL.
 * - Matrices are column-major. The space is right-handed with Y up. Quaternions are x, y, z, w.
 * - No panic leaves the library.
 */
#ifndef AMBIT_H
#define AMBIT_H

#include <stddef.h>
#include <stdint.h>

#if defined(AMBIT_STATIC)
#define AMBIT_API
#elif defined(_WIN32)
#if defined(AMBIT_BUILD)
#define AMBIT_API __declspec(dllexport)
#else
#define AMBIT_API __declspec(dllimport)
#endif
#elif defined(__GNUC__)
#define AMBIT_API __attribute__((visibility("default")))
#else
#define AMBIT_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define AMBIT_ABI_VERSION 1u

/* The oldest events are dropped when a host leaves more than this many unread. */
#define AMBIT_EVENT_CAPACITY 1024u
/* The longest step of ambit_tick. A longer one is cut to it, so that a pause is not caught up with. */
#define AMBIT_MAX_STEP_SECONDS 0.1
#define AMBIT_MAX_NAME_BYTES 256u
#define AMBIT_MAX_BINDINGS 256u
#define AMBIT_MAX_ANCHORS 32u

typedef struct ambit_instance ambit_instance;

typedef int32_t ambit_status;
enum {
  AMBIT_OK = 0,
  AMBIT_INVALID_MODEL = 1,
  AMBIT_UNSUPPORTED_MODEL = 2,
  AMBIT_INVALID_CONFIG = 3,
  AMBIT_GPU_FAILED = 4, /* Reserved. Nothing here uses a GPU. */
  AMBIT_LIMIT_EXCEEDED = 5,
  AMBIT_UNKNOWN_ANCHOR = 6, /* Reserved. */
  AMBIT_UNKNOWN_ASSET = 7,  /* Reserved. */
  AMBIT_INVALID_ARGUMENT = 8,
  AMBIT_INVALID_STATE = 9,
  AMBIT_BUFFER_TOO_SMALL = 10,
  AMBIT_INTERNAL_ERROR = 11
};

enum {
  AMBIT_ACTIVITY_NONE = 0,
  AMBIT_ACTIVITY_WORKING = 1,
  AMBIT_ACTIVITY_SEARCHING = 2,
  AMBIT_ACTIVITY_CREATING = 3,
  AMBIT_ACTIVITY_PAYMENT = 4,
  AMBIT_ACTIVITY_THINKING = 5,
  AMBIT_ACTIVITY_NEEDS_INPUT = 6,
  AMBIT_ACTIVITY_READY = 7,
  AMBIT_ACTIVITY_PAUSED = 8,
  AMBIT_ACTIVITY_ERROR = 9,
  AMBIT_ACTIVITY_THROTTLED = 10,
  AMBIT_ACTIVITY_COUNT = 11
};

/* Breathe and Float are always on. Playing one of them sets its speed and intensity, and gives no events. */
enum {
  AMBIT_MOTION_BREATHE = 0,
  AMBIT_MOTION_FLOAT = 1,
  AMBIT_MOTION_DOUBLE_BLINK = 2,
  AMBIT_MOTION_EYES_CLOSED = 3,
  AMBIT_MOTION_WINK = 4,
  AMBIT_MOTION_LOOK_AROUND = 5,
  AMBIT_MOTION_CURIOUS_TILT = 6,
  AMBIT_MOTION_SLOW_NOD = 7,
  AMBIT_MOTION_LITTLE_HOP = 8,
  AMBIT_MOTION_SQUISH_AND_STRETCH = 9,
  AMBIT_MOTION_LITTLE_SHIVER = 10,
  AMBIT_MOTION_TURN_TO_PROFILE = 11,
  AMBIT_MOTION_ROCK_TO_REST = 12,
  AMBIT_MOTION_PEEK = 13,
  AMBIT_MOTION_LEAN_CLOSER = 14,
  AMBIT_MOTION_COME_CLOSER = 15,
  AMBIT_MOTION_WATCH_OVERHEAD = 16,
  AMBIT_MOTION_READ_BELOW = 17,
  AMBIT_MOTION_EYE_SMILE = 18,
  AMBIT_MOTION_SQUINT = 19,
  AMBIT_MOTION_SLOW_TO_OPEN = 20,
  AMBIT_MOTION_ONE_EYE_AT_A_TIME = 21,
  AMBIT_MOTION_DOUBLE_TAKE = 22,
  AMBIT_MOTION_LOOK_UP_AND_NOD = 23,
  AMBIT_MOTION_CHIN_DIP = 24,
  AMBIT_MOTION_TAKE_A_BOW = 25,
  AMBIT_MOTION_PERK_LITTLE_HOP = 26,
  AMBIT_MOTION_SHIMMY = 27,
  AMBIT_MOTION_PIROUETTE = 28,
  AMBIT_MOTION_DRIFT_UP = 29,
  AMBIT_MOTION_KEY_PRESS = 30,
  AMBIT_MOTION_LEAN_IN_TO_READ = 31,
  AMBIT_MOTION_MEETING_LISTEN = 32,
  AMBIT_MOTION_THINKING_INSPECTING = 33,
  AMBIT_MOTION_THINKING_CONSIDERING_TWO_OPTIONS = 34,
  AMBIT_MOTION_THINKING_DISAGREEING = 35,
  AMBIT_MOTION_RAISE_A_BROW = 36,
  AMBIT_MOTION_WAVE = 37,
  AMBIT_MOTION_BACKFLIP = 38,
  AMBIT_MOTION_BARREL_ROLL = 39,
  AMBIT_MOTION_TRACE_A_TRIANGLE = 40,
  AMBIT_MOTION_LOW_SWEEP = 41,
  AMBIT_MOTION_BANK_AT_THE_EDGE = 42,
  AMBIT_MOTION_UNFOLD = 43,
  AMBIT_MOTION_BLOSSIE_LOOK_AROUND = 44,
  AMBIT_MOTION_STUDY_FIND_THE_MIDDLE = 45,
  AMBIT_MOTION_STUDY_FACTOR_DOWN = 46,
  AMBIT_MOTION_STUDY_ODD_ONE_LEFT = 47,
  AMBIT_MOTION_WORK_COUNT_THROUGH = 48,
  AMBIT_MOTION_WORK_PROOF_TWO_COLUMNS = 49,
  AMBIT_MOTION_WORK_WORK_THE_ERASER = 50,
  AMBIT_MOTION_WORK_UNDERLINE = 51,
  AMBIT_MOTION_PULSE_TWO_TICKS_AND_A_HOLD = 52,
  AMBIT_MOTION_BUSY_TWO_LANE_DASH = 53,
  AMBIT_MOTION_BUSY_AUGER_WALK = 54,
  AMBIT_MOTION_COUNT = 55
};

/* The index into ambit_snapshot.face, and ambit_binding.face. */
enum {
  AMBIT_FACE_BLINK_LEFT = 0,
  AMBIT_FACE_BLINK_RIGHT = 1,
  AMBIT_FACE_BROW_LEFT = 2,
  AMBIT_FACE_BROW_RIGHT = 3,
  AMBIT_FACE_COUNT = 4
};

/* What came of ambit_play. */
enum { AMBIT_PLAY_STARTED = 0, AMBIT_PLAY_UNSUPPORTED = 1, AMBIT_PLAY_BLOCKED = 2 };

enum { AMBIT_EVENT_START = 0, AMBIT_EVENT_END = 1 };
enum { AMBIT_END_FINISHED = 0, AMBIT_END_CANCELLED = 1 };

/*
 * Three structs travel in arrays or inside others: ambit_binding, ambit_anchor and ambit_event. Together with ambit_str they
 * never change within ABI version 1. A later version adds new types and new functions beside them.
 *
 * ambit_options, ambit_model_desc and ambit_snapshot start with struct_size, which the host sets to sizeof of the struct it
 * was compiled with. Later versions add fields at the end only. A library refuses input with fields it does not know unless
 * they are zero, and leaves the fields of a snapshot that it does not know alone.
 */
typedef struct ambit_str {
  const char* data;
  size_t len;
} ambit_str;

typedef struct ambit_options {
  uint32_t struct_size;
  uint32_t abi_version; /* AMBIT_ABI_VERSION */
  uint64_t seed;        /* The same seed and the same calls give the same motion. */
} ambit_options;

/* Ties a morph target of the GLB to an expression. */
typedef struct ambit_binding {
  uint32_t face;
  ambit_str node;
  ambit_str target;
} ambit_binding;

/* A named place on the character. Without a node, the position is in the scene. */
typedef struct ambit_anchor {
  ambit_str name;
  ambit_str node;
  float position[3];
  float rotation_xyzw[4]; /* 0, 0, 0, 1 for none. It need not have length 1, but all zeros is an error. */
} ambit_anchor;

typedef struct ambit_model_desc {
  uint32_t struct_size;
  float jump_height;  /* 0 to 0.3, as a share of the height. 0.15 is usual. */
  float tilt_degrees; /* 0 to 30. 16 is usual. */
  const ambit_binding* bindings;
  size_t binding_count;
  const ambit_anchor* anchors;
  size_t anchor_count;
} ambit_model_desc;

typedef struct ambit_snapshot {
  uint32_t struct_size;
  uint64_t frame_no;         /* The number of ticks so far. */
  uint64_t model_generation; /* 1 for the first model, and one more for every later one. */
  float root_column_major[16];
  float face[4]; /* The weights of the expressions, 0 to 1. */
  /* What the picture has to hold, as a share of the height and measured from the middle of the character. */
  float extent_radius;
  float extent_top;
  float jump_height; /* Of the model that is shown. The framing leaves room for it. */
} ambit_snapshot;

typedef struct ambit_event {
  uint32_t type;
  uint32_t motion;
  uint32_t reason; /* Why it ended. 0 for AMBIT_EVENT_START. */
} ambit_event;

/* The ABI version the library was built with. */
AMBIT_API uint32_t ambit_abi_version(void);

/* On failure *out is NULL. */
AMBIT_API ambit_status ambit_create(const ambit_options* options, ambit_instance** out);

/* Sets *instance to NULL. A NULL instance, or a pointer to one, is fine. Copies of the pointer must not be used any more. */
AMBIT_API ambit_status ambit_destroy(ambit_instance** instance);

/*
 * Shows the model in a GLB of up to 256 MiB. When it fails, the old model and everything else stay as they were.
 * A binding or an anchor that names something the GLB does not have is left out without an error.
 */
AMBIT_API ambit_status ambit_load_model(ambit_instance* instance, const uint8_t* glb, size_t size, const ambit_model_desc* desc);

/* May be called before a model is loaded. */
AMBIT_API ambit_status ambit_set_activity(ambit_instance* instance, uint32_t activity);

/*
 * Plays one motion. Speed is 0.25 to 3 and intensity 0 to 1. Whether it started is in *result, and is not an error.
 * Needs a model.
 */
AMBIT_API ambit_status ambit_play(ambit_instance* instance, uint32_t motion, float speed, float intensity, uint32_t* result);

/* 1 stops the clock and 0 lets it run. Both may be called before a model is loaded. */
AMBIT_API ambit_status ambit_set_halted(ambit_instance* instance, uint32_t halted);
/* 1 leaves out large movements. */
AMBIT_API ambit_status ambit_set_reduced_motion(ambit_instance* instance, uint32_t reduced);
/*
 * 0 leaves out the gestures a character makes by itself: only ambit_play starts one then, besides breathing, blinking and the
 * pose of the activity. For a host that decides itself when something happens. 1 is the default.
 */
AMBIT_API ambit_status ambit_set_gestures(ambit_instance* instance, uint32_t on);

/* Moves the clock on by 0 or more seconds. Needs a model. */
AMBIT_API ambit_status ambit_tick(ambit_instance* instance, double dt_seconds);

/* The host sets out->struct_size first. Needs a model. */
AMBIT_API ambit_status ambit_get_snapshot(ambit_instance* instance, ambit_snapshot* out);

/*
 * Moves all waiting events to `out`, oldest first, and their number to *written.
 * With capacity 0 it only writes the number that waits. When they do not fit, it writes that number, returns
 * AMBIT_BUFFER_TOO_SMALL and takes nothing.
 */
AMBIT_API ambit_status ambit_read_events(ambit_instance* instance, ambit_event* out, size_t capacity, size_t* written);

/* How many events were dropped unread since the instance was created. Reading does not reset it. */
AMBIT_API ambit_status ambit_get_event_stats(ambit_instance* instance, uint64_t* dropped_total);

/*
 * Why the last call that failed on this instance failed, in English, with a terminating NUL. Empty when none has failed.
 * *required is the size with the NUL. With capacity 0 only that is written. A buffer that is too small is left alone.
 */
AMBIT_API ambit_status ambit_get_error(ambit_instance* instance, char* out, size_t capacity, size_t* required);

#ifdef __cplusplus
}
#endif

#endif
