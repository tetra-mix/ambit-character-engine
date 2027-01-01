/*
 * The C interface of the Ambit renderer, version 1.
 *
 * It loads characters from a catalog of packages, moves them and draws them to a surface. ambit.h, in the same library, only
 * tells a host where things are.
 *
 * - Everything belongs to one thread, on macOS the main thread. There are no locks and no callbacks.
 * - Strings are UTF-8 with a length, need no terminating NUL and are borrowed until the function returns.
 * - No panic leaves the library.
 * - Put all characters of a window into one anr_ctx. They share what they have in common.
 */
#ifndef AMBIT_RENDERER_H
#define AMBIT_RENDERER_H

#include <stddef.h>
#include <stdint.h>

#if defined(AMBIT_STATIC)
#define ANR_API
#elif defined(_WIN32)
#if defined(AMBIT_BUILD)
#define ANR_API __declspec(dllexport)
#else
#define ANR_API __declspec(dllimport)
#endif
#elif defined(__GNUC__)
#define ANR_API __attribute__((visibility("default")))
#else
#define ANR_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define ANR_VERSION 1u
#define ANR_MAX_PLACEMENTS 8u
/* The furthest anr_face turns, in degrees. */
#define ANR_MAX_FACING_YAW 45.0
#define ANR_MAX_FACING_PITCH 15.0
/* How far anr_bend tilts, in degrees, and how flat and how tall it makes an actor. */
#define ANR_MAX_BEND_ROLL 45.0
#define ANR_MIN_BEND_STRETCH 0.5
#define ANR_MAX_BEND_STRETCH 1.3
/* The standard deviation of the widest blur of a shadow, in pixels. */
#define ANR_MAX_SHADOW_BLUR 64.0
/* The longest step of anr_frame in seconds. A longer one is cut to it, so that a pause is not caught up with. */
#define ANR_MAX_STEP_SECONDS 0.1

typedef struct anr_ctx anr_ctx;
typedef struct anr_surface anr_surface;

/* What every function returns that can fail. */
enum {
  ANR_OK = 0,
  ANR_INVALID = 1,
  ANR_STALE = 2, /* The generation is not the one on show. */
  ANR_UNSUPPORTED = 3,
  ANR_BLOCKED = 4, /* The motion cannot start now. Try again later. */
  ANR_GPU_ERROR = 5,
  ANR_NO_TARGET = 6, /* The system has no buffer to draw to right now. Try again with the next frame. */
  ANR_INTERNAL = 7
};

/* For anr_apply. The names of activities and motions are those of the web API, such as Thinking and Wave. */
enum {
  ANR_ACTIVITY = 1,       /* key: the activity */
  ANR_PLAY = 2,           /* key: the motion */
  ANR_EQUIP = 3,          /* key: the ID of the accessory; slot: empty for the one its package names */
  ANR_REMOVE = 4,         /* slot. An empty slot is fine. */
  ANR_REDUCED_MOTION = 5, /* key: on or off */
  /*
   * key: on or off. Off, the actor makes no gestures of its own: only what ANR_PLAY starts moves it, besides breathing,
   * blinking and the pose of its activity. For a host that decides itself when something happens. A new generation has them on.
   */
  ANR_GESTURES = 6
};

/* For anr_react: what an actor feels about something that happens to it. */
enum {
  ANR_ENJOY = 1,   /* It likes that. From a strength of 0.6 on it shows that with more than a smile. */
  ANR_NOTICE = 2,  /* It becomes aware of that, and neither likes nor dislikes it. */
  ANR_DISLIKE = 3,
  ANR_ASK = 4,     /* It wants more of what has just ended. */
  ANR_WONDER = 5,  /* It does not know where something has gone, or why. */
  ANR_RELAX = 6    /* It is over, and it takes a breath. */
};

typedef struct anr_str {
  const char* ptr;
  size_t len;
} anr_str;

/* Where to draw an actor, in physical pixels from the top left of the surface. */
typedef struct anr_placement {
  uint64_t actor, generation;
  int32_t x, y, w, h;
} anr_placement;

/* What an actor casts, in physical pixels. With an opacity of 0 there is none of that kind. */
typedef struct anr_shadow {
  /* Its outline on what is behind it, moved to the right and down. `blur` is a standard deviation. */
  double x, y, blur, opacity;
  /* An ellipse without an edge, where it stands: the middle, from the top left of the surface, and half of the size. */
  double ground_x, ground_y, ground_w, ground_h, ground_opacity;
} anr_shadow;

ANR_API uint32_t anr_version(void);

/*
 * Why the last call on this thread that failed did so, in English, with a terminating NUL. *required is the size with the
 * NUL. With capacity 0 only that is written. ANR_INVALID when the buffer is too small.
 */
ANR_API int32_t anr_get_error(char* out, size_t capacity, size_t* required);

/* ---- Surfaces. On failure *out is NULL. Sizes are physical pixels from 1 to 8192. ---- */

/* macOS: `layer` is a CAMetalLayer. The surface sets its device, pixel format and drawable size, and keeps it alive. */
ANR_API int32_t anr_surface_metal(void* layer, int32_t width, int32_t height, anr_surface** out);
/* Windows: `hwnd` needs the style WS_EX_NOREDIRECTIONBITMAP and must live longer than the surface. */
ANR_API int32_t anr_surface_window(void* hwnd, int32_t width, int32_t height, anr_surface** out);
/*
 * Linux: `surface` is a wl_surface of the connection `display`, a wl_display. Both must live longer than the surface made here.
 * Only this attaches buffers to the wl_surface and commits it; its scale, input region and role are for the app. ANR_GPU_ERROR
 * when the GPU cannot show a window with transparency there. An offscreen surface may still work.
 */
ANR_API int32_t anr_surface_wayland(void* display, void* surface, int32_t width, int32_t height, anr_surface** out);
/* Every system: no window. The picture is read with anr_surface_read. */
ANR_API int32_t anr_surface_offscreen(int32_t width, int32_t height, anr_surface** out);

/* Call it when the size or the scale of the window has changed. The next frame has the new size. */
ANR_API int32_t anr_surface_resize(anr_surface* surface, int32_t width, int32_t height);
/* Copies the last picture of an offscreen surface: width * height * 4 bytes, RGBA with premultiplied alpha, top row first. */
ANR_API int32_t anr_surface_read(anr_surface* surface, uint8_t* out, size_t size);
/* Sets *surface to NULL. Destroy its context first: with one alive this does nothing but return ANR_INVALID. */
ANR_API int32_t anr_surface_destroy(anr_surface** surface);

/* ---- Characters ---- */

/*
 * `catalog` is the path of a catalog.json. The packages it names are read now, their models when they are first needed.
 * The surface must live longer than the context, and has one at a time. On failure *out is NULL.
 */
ANR_API int32_t anr_create(anr_surface* surface, anr_str catalog, anr_ctx** out);

/*
 * Shows a character of the catalog as `actor`, a number the host picks. Every load of an actor needs a higher generation than
 * the one before. When it fails, the old one stays. What the old one wore is not taken over.
 */
ANR_API int32_t anr_load(anr_ctx* ctx, uint64_t actor, uint64_t generation, anr_str key);

/*
 * Dresses a character that has a customization, which starts in its default look. `preset` is the JSON of an appearance of
 * version 2, up to 64 KiB, as appearance.export({ version: 2 }) and the Creator write it. It is the whole look: what it leaves
 * out has its default, and accessories it does not name come off. It only names IDs, and all of them must be in the catalog.
 * When it fails, nothing changes. Work with files and the GPU is done here, so do not call it with every frame.
 */
ANR_API int32_t anr_dress(anr_ctx* ctx, uint64_t actor, uint64_t generation, anr_str preset);

ANR_API int32_t anr_apply(anr_ctx* ctx, uint64_t actor, uint64_t generation, uint32_t kind, anr_str key, anr_str slot);

/*
 * Shows what an actor feels, once, with a motion that Ambit picks. `strength` is from 0 to 1. It is not kept: how
 * expressive someone is, the host knows. Like a motion of ANR_PLAY it starts at once, cuts off one that plays, leaves the
 * activity as it is and returns ANR_BLOCKED or ANR_UNSUPPORTED. While ANR_REDUCED_MOTION is on, there may be nothing to be seen
 * of a feeling, and that is ANR_OK. For how it feels for longer, use anr_express and anr_bend.
 */
ANR_API int32_t anr_react(anr_ctx* ctx, uint64_t actor, uint64_t generation, uint32_t reaction, double strength);

/*
 * Turns an actor, such as towards another one. In degrees, seen from the front: a positive `yaw` is to the right of the
 * picture, a positive `pitch` is down. 0, 0 is the front. The actor turns there within a second and stays so, also
 * during motions, which play relative to it. Before its first step, and with ANR_REDUCED_MOTION on, it is there at once.
 * A new generation faces the front again. Angles past the limits above are ANR_INVALID. The motion TurnToProfile, which turns
 * by 90 degrees by itself, shows the back of the head when it is added to a yaw to the right.
 */
ANR_API int32_t anr_face(anr_ctx* ctx, uint64_t actor, uint64_t generation, double yaw, double pitch);

/*
 * Tilts an actor about its middle by `roll` degrees, clockwise in the picture, and stretches its height, on top of all that
 * it plays. It is there at once and stays until the next call: this is for a host that works out itself how something swings
 * or lands, and calls it before each frame. 0, 1 is upright. A body that is very flat or tall reaches over its placement.
 * What it wears sways along. It has no effect while ANR_REDUCED_MOTION is on. A new generation is upright.
 */
ANR_API int32_t anr_bend(anr_ctx* ctx, uint64_t actor, uint64_t generation, double roll, double stretch);

/*
 * Has an actor cast a shadow, until the next call. NULL takes it away. It is behind all actors, and is cut off at the edge of
 * the surface. While a motion lets the actor jump, the ground shows less of it by itself. What the host moves, such as the
 * placement, it has to take into account here, and call this before each frame. The light of the actors comes from the top left. A new generation casts none.
 */
ANR_API int32_t anr_cast(anr_ctx* ctx, uint64_t actor, uint64_t generation, const anr_shadow* shadow);

/*
 * Holds an expression at a weight from 0 to 1, at once and until the next call for the same one. A negative weight lets go of
 * it. `key` is one that the character names itself, such as worry, or eyelids for both of its own: while the eyes are
 * held, an actor does not blink. ANR_UNSUPPORTED when the character does not have it. A new generation holds none.
 */
ANR_API int32_t anr_express(anr_ctx* ctx, uint64_t actor, uint64_t generation, anr_str key, double weight);

/*
 * Moves the placed actors on by `dt` seconds and draws them, the last one in front. The others stand still. With no
 * placements it clears the surface, and `placements` may be NULL. It also hands the picture to the screen.
 */
ANR_API int32_t anr_frame(anr_ctx* ctx, const anr_placement* placements, size_t count, double dt);

/* Does nothing when the generation is not the one on show. */
ANR_API void anr_unload(anr_ctx* ctx, uint64_t actor, uint64_t generation);

/* Sets *ctx to NULL. A NULL context, or a pointer to one, is fine. */
ANR_API void anr_destroy(anr_ctx** ctx);

#ifdef __cplusplus
}
#endif

#endif
