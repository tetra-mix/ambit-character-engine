#include "ambit_renderer.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>
#include <string>

#include "core/names.hpp"
#include "package/package.hpp"
#include "render/sokol_renderer.hpp"
#include "scene/scene.hpp"
#include "surface/surface.hpp"

using namespace ace;

struct anr_surface {
  std::unique_ptr<Surface> surface;
  bool used = false;
};

struct anr_ctx {
  anr_ctx(anr_surface* s, const std::filesystem::path& file) : surface(s), catalog(file), renderer(*s->surface), scene(renderer) {
    surface->used = true;
  }
  ~anr_ctx() { surface->used = false; }

  anr_surface* surface;
  Catalog catalog;
  SokolRenderer renderer;
  Scene scene;
};

namespace {

constexpr int32_t kMaxSize = 8192;
constexpr size_t kMaxPreset = 64 * 1024;
constexpr int32_t kMaxPosition = 1 << 20;

thread_local std::string lastError;

struct Failure {
  int32_t status;
  std::string message;
};

[[noreturn]] void fail(int32_t status, std::string message) { throw Failure{status, std::move(message)}; }

void require(bool ok, const char* message) {
  if (!ok) fail(ANR_INVALID, message);
}

int32_t statusOf(SceneError::Kind kind) {
  switch (kind) {
    case SceneError::Kind::Invalid: return ANR_INVALID;
    case SceneError::Kind::Stale: return ANR_STALE;
    case SceneError::Kind::Unsupported: return ANR_UNSUPPORTED;
    case SceneError::Kind::Gpu: return ANR_GPU_ERROR;
  }
  return ANR_INTERNAL;
}

/** Runs a call that may fail or throw and keeps the reason. `fn` returns a status. */
template <class Fn>
int32_t guard(Fn&& fn) noexcept {
  try {
    try {
      return fn();
    } catch (Failure& f) {
      lastError = std::move(f.message);
      return f.status;
    } catch (const SceneError& e) {
      lastError = e.what();
      return statusOf(e.kind);
    } catch (const PackageError& e) {
      lastError = e.what();
      return ANR_INVALID;
    } catch (const GpuError& e) {
      lastError = e.what();
      return ANR_GPU_ERROR;
    } catch (const std::exception& e) {
      lastError = e.what();
    }
  } catch (...) {
  }
  return ANR_INTERNAL;
}

/** The same, for work on the GPU. */
template <class Fn>
int32_t guardOn(anr_surface* surface, Fn&& fn) noexcept {
  return guard([&] {
    int32_t status = ANR_OK;
    std::exception_ptr error;
    // An exception must not pass through the autorelease pool of Objective-C.
    surface->surface->run([&] {
      try {
        status = fn();
      } catch (...) {
        error = std::current_exception();
      }
    });
    if (error) std::rethrow_exception(error);
    return status;
  });
}

std::string text(const anr_str& s, const char* what) {
  if (s.len == 0) return {};
  if (!s.ptr) fail(ANR_INVALID, std::string(what) + " has a length but no data");
  if (s.len > 4096 || std::memchr(s.ptr, 0, s.len)) fail(ANR_INVALID, std::string(what) + " is too long or contains a NUL");
  return {s.ptr, s.len};
}

bool validSize(int32_t w, int32_t h) { return w >= 1 && h >= 1 && w <= kMaxSize && h <= kMaxSize; }

template <class Make>
int32_t makeSurface(int32_t width, int32_t height, anr_surface** out, Make&& make) {
  if (out) *out = nullptr;
  return guard([&] {
    require(out != nullptr, "out is NULL");
    require(validSize(width, height), "the size must be from 1 to 8192");
    auto surface = std::make_unique<anr_surface>();
    surface->surface = make();
    *out = surface.release();
    return ANR_OK;
  });
}

ReadBytes reader(const std::filesystem::path& path, size_t limit) {
  return [path, limit] { return readFileUpTo(path, limit); };
}

AccessoryAsset assetOf(const AccessoryPackage& p) { return {p.id, p.defaults, p.dynamics, reader(p.model, kMaxAssetBytes)}; }

SceneLook lookOf(ResolvedLook&& look) {
  SceneLook out{{}, std::move(look.shape), std::move(look.colors), std::move(look.measurements), {}};
  for (ResolvedLook::Worn& p : look.parts) {
    out.parts.push_back({p.package->id, std::move(p.description), reader(p.package->model, kMaxAssetBytes)});
  }
  for (WornAccessory& a : look.accessories) {
    out.accessories.push_back({std::move(a.slot), assetOf(*a.package), std::move(a.anchor), a.transform, a.follow, a.transition, a.visible,
                               a.dynamics, std::move(a.colors)});
  }
  return out;
}

int32_t equip(anr_ctx* ctx, ActorRef ref, const std::string& key, std::string slot) {
  const AccessoryPackage* p = ctx->catalog.accessory(key);
  if (!p) fail(ANR_INVALID, "the catalog has no accessory " + key);
  if (slot.empty()) slot = p->slot;
  if (!validName(slot)) fail(ANR_INVALID, "a slot must be 1 to 64 letters, digits, \"_\", \".\" or \"-\"");
  ctx->scene.equip(ref, slot, assetOf(*p));
  return ANR_OK;
}

}

uint32_t anr_version(void) { return ANR_VERSION; }

int32_t anr_get_error(char* out, size_t capacity, size_t* required) {
  if (!required || (!out && capacity > 0)) return ANR_INVALID;
  *required = lastError.size() + 1;
  if (capacity == 0) return ANR_OK;
  if (capacity < *required) return ANR_INVALID;
  std::memcpy(out, lastError.c_str(), *required);
  return ANR_OK;
}

int32_t anr_surface_metal(void* layer, int32_t width, int32_t height, anr_surface** out) {
  return makeSurface(width, height, out, [&]() -> std::unique_ptr<Surface> {
    require(layer != nullptr, "layer is NULL");
#if defined(SOKOL_METAL)
    return makeMetalLayerSurface(layer, width, height);
#else
    fail(ANR_UNSUPPORTED, "Metal is only available on macOS");
#endif
  });
}

int32_t anr_surface_window(void* hwnd, int32_t width, int32_t height, anr_surface** out) {
  return makeSurface(width, height, out, [&]() -> std::unique_ptr<Surface> {
    require(hwnd != nullptr, "hwnd is NULL");
#if defined(SOKOL_D3D11)
    return makeWindowSurface(hwnd, width, height);
#else
    fail(ANR_UNSUPPORTED, "Direct3D is only available on Windows");
#endif
  });
}

int32_t anr_surface_offscreen(int32_t width, int32_t height, anr_surface** out) {
  return makeSurface(width, height, out, [&] { return makeOffscreenSurface(width, height); });
}

int32_t anr_surface_resize(anr_surface* surface, int32_t width, int32_t height) {
  return guard([&] {
    require(surface != nullptr, "surface is NULL");
    require(validSize(width, height), "the size must be from 1 to 8192");
    surface->surface->resize(width, height);
    return ANR_OK;
  });
}

int32_t anr_surface_read(anr_surface* surface, uint8_t* out, size_t size) {
  if (!surface) return guard([]() -> int32_t { fail(ANR_INVALID, "surface is NULL"); });
  return guardOn(surface, [&] {
    require(out != nullptr, "out is NULL");
    require(surface->used, "the surface has no context");
    const std::vector<uint8_t> pixels = surface->surface->read();
    if (pixels.empty()) fail(ANR_UNSUPPORTED, "there is no picture to read");
    require(size == pixels.size(), "the buffer must have the size of the last picture");
    std::memcpy(out, pixels.data(), size);
    return ANR_OK;
  });
}

int32_t anr_surface_destroy(anr_surface** surface) {
  return guard([&] {
    if (!surface || !*surface) return ANR_OK;
    require(!(*surface)->used, "a context still uses the surface");
    delete *surface;
    *surface = nullptr;
    return ANR_OK;
  });
}

int32_t anr_create(anr_surface* surface, anr_str catalog, anr_ctx** out) {
  if (out) *out = nullptr;
  if (!surface || !out) return guard([]() -> int32_t { fail(ANR_INVALID, "surface or out is NULL"); });
  return guardOn(surface, [&] {
    const std::string path = text(catalog, "catalog");
    require(!path.empty(), "catalog is empty");
    if (SokolRenderer::exists()) fail(ANR_UNSUPPORTED, "there can be only one context at a time");
    *out = new anr_ctx(surface, std::filesystem::path(std::u8string(path.begin(), path.end())));
    return ANR_OK;
  });
}

int32_t anr_load(anr_ctx* ctx, uint64_t actor, uint64_t generation, anr_str key) {
  if (!ctx) return guard([]() -> int32_t { fail(ANR_INVALID, "ctx is NULL"); });
  return guardOn(ctx->surface, [&] {
    const std::string id = text(key, "key");
    const CharacterPackage* p = ctx->catalog.character(id);
    if (!p) fail(ANR_INVALID, "the catalog has no character " + id);
    std::optional<SceneLook> look;
    if (p->customization) look = lookOf(ctx->catalog.look(*p));
    ctx->scene.load({actor, generation}, {p->id, p->description, p->profile, reader(p->model, kMaxModelBytes)}, look ? &*look : nullptr);
    return ANR_OK;
  });
}

int32_t anr_dress(anr_ctx* ctx, uint64_t actor, uint64_t generation, anr_str preset) {
  if (!ctx) return guard([]() -> int32_t { fail(ANR_INVALID, "ctx is NULL"); });
  return guardOn(ctx->surface, [&] {
    require(preset.ptr != nullptr && preset.len > 0, "preset is empty");
    require(preset.len <= kMaxPreset, "preset is larger than 64 KiB");
    const ActorRef ref{actor, generation};
    const CharacterPackage* p = ctx->catalog.character(ctx->scene.characterKey(ref));
    ctx->scene.dress(ref, lookOf(ctx->catalog.look(*p, {preset.ptr, preset.len})));
    return ANR_OK;
  });
}

int32_t anr_apply(anr_ctx* ctx, uint64_t actor, uint64_t generation, uint32_t kind, anr_str key, anr_str slot) {
  if (!ctx) return guard([]() -> int32_t { fail(ANR_INVALID, "ctx is NULL"); });
  return guardOn(ctx->surface, [&]() -> int32_t {
    const ActorRef ref{actor, generation};
    const std::string k = text(key, "key"), s = text(slot, "slot");
    switch (kind) {
      case ANR_ACTIVITY: {
        const std::optional<Activity> activity = activityNamed(k);
        if (!activity) fail(ANR_INVALID, "unknown activity " + k);
        ctx->scene.setActivity(ref, *activity);
        return ANR_OK;
      }
      case ANR_PLAY: {
        const std::optional<Motion> motion = motionNamed(k);
        if (!motion) fail(ANR_INVALID, "unknown motion " + k);
        switch (ctx->scene.play(ref, *motion)) {
          case PlayResult::Started: return ANR_OK;
          case PlayResult::Unsupported: fail(ANR_UNSUPPORTED, "this model cannot play " + k);
          case PlayResult::Blocked: fail(ANR_BLOCKED, k + " cannot start now");
        }
        return ANR_INTERNAL;
      }
      case ANR_EQUIP: return equip(ctx, ref, k, s);
      case ANR_REMOVE:
        require(!s.empty(), "slot is empty");
        ctx->scene.remove(ref, s);
        return ANR_OK;
      case ANR_REDUCED_MOTION:
        require(k == "on" || k == "off", "the key must be on or off");
        ctx->scene.setReducedMotion(ref, k == "on");
        return ANR_OK;
      default: fail(ANR_INVALID, "unknown kind");
    }
  });
}

int32_t anr_face(anr_ctx* ctx, uint64_t actor, uint64_t generation, double yaw, double pitch) {
  return guard([&] {
    require(ctx != nullptr, "ctx is NULL");
    // Written so that a NaN fails too.
    require(std::abs(yaw) <= ANR_MAX_FACING_YAW && std::abs(pitch) <= ANR_MAX_FACING_PITCH, "the angles are out of range");
    ctx->scene.setFacing({actor, generation}, float(yaw), float(pitch));
    return ANR_OK;
  });
}

int32_t anr_frame(anr_ctx* ctx, const anr_placement* placements, size_t count, double dt) {
  if (!ctx) return guard([]() -> int32_t { fail(ANR_INVALID, "ctx is NULL"); });
  return guardOn(ctx->surface, [&]() -> int32_t {
    require(placements || count == 0, "placements is NULL");
    require(count <= ANR_MAX_PLACEMENTS, "there are more than 2 placements");
    require(std::isfinite(dt) && dt >= 0.0, "dt must be finite and not negative");
    std::vector<ActorPlacement> placed;
    for (size_t i = 0; i < count; i++) {
      const anr_placement& p = placements[i];
      require(validSize(p.w, p.h) && std::abs(int64_t(p.x)) <= kMaxPosition && std::abs(int64_t(p.y)) <= kMaxPosition,
              "a placement is empty or out of range");
      placed.push_back({{p.actor, p.generation}, {p.x, p.y, p.w, p.h}});
    }
    ctx->scene.tick(placed, float(std::min(dt, ANR_MAX_STEP_SECONDS)));

    Surface& surface = *ctx->surface->surface;
    if (!surface.makeCurrent()) fail(ANR_GPU_ERROR, "the graphics context could not be used");
    sg_pass pass{};
    if (!surface.acquire(pass)) fail(ANR_NO_TARGET, "there is no buffer to draw to right now");
    try {
      ctx->renderer.draw(ctx->scene.views(placed, ctx->renderer.clipDepth()), pass);
    } catch (...) {
      surface.finish(false);
      throw;
    }
    surface.finish(true);
    return ANR_OK;
  });
}

void anr_unload(anr_ctx* ctx, uint64_t actor, uint64_t generation) {
  if (!ctx) return;
  guardOn(ctx->surface, [&] {
    ctx->scene.unload({actor, generation});
    return ANR_OK;
  });
}

void anr_destroy(anr_ctx** ctx) {
  if (!ctx || !*ctx) return;
  anr_ctx* old = *ctx;
  *ctx = nullptr;
  guardOn(old->surface, [&] {
    delete old;
    return ANR_OK;
  });
}
