#include "ambit.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <limits>
#include <new>
#include <string>
#include <vector>

#include "session/session.hpp"

using namespace ace;

// The numbers in the header are part of the ABI. tests/abi_behavior_test.cpp checks the names one by one.
static_assert(AMBIT_ACTIVITY_COUNT == kActivityCount && AMBIT_MOTION_COUNT == kMotionCount && AMBIT_FACE_COUNT == kFaceCount);
static_assert(AMBIT_PLAY_STARTED == int(PlayResult::Started) && AMBIT_PLAY_UNSUPPORTED == int(PlayResult::Unsupported) &&
              AMBIT_PLAY_BLOCKED == int(PlayResult::Blocked));
static_assert(AMBIT_EVENT_START == int(EventType::Start) && AMBIT_EVENT_END == int(EventType::End));
static_assert(AMBIT_END_FINISHED == int(EndReason::Finished) && AMBIT_END_CANCELLED == int(EndReason::Cancelled));

namespace {

/** The newest events a host has not read yet. */
class EventRing {
 public:
  void push(const ambit_event& e) {
    if (count_ == kCapacity) {
      first_ = (first_ + 1) % kCapacity;
      count_--;
      if (dropped_ < std::numeric_limits<uint64_t>::max()) dropped_++;
    }
    events_[(first_ + count_++) % kCapacity] = e;
  }
  void takeAll(ambit_event* out) {
    for (size_t i = 0; i < count_; i++) out[i] = events_[(first_ + i) % kCapacity];
    first_ = count_ = 0;
  }
  size_t size() const { return count_; }
  uint64_t dropped() const { return dropped_; }

 private:
  static constexpr size_t kCapacity = AMBIT_EVENT_CAPACITY;
  std::array<ambit_event, kCapacity> events_{};
  size_t first_ = 0;
  size_t count_ = 0;
  uint64_t dropped_ = 0;
};

struct Failure {
  ambit_status status;
  std::string message;
};

[[noreturn]] void fail(ambit_status status, std::string message) { throw Failure{status, std::move(message)}; }

void require(bool ok, const char* message) {
  if (!ok) fail(AMBIT_INVALID_ARGUMENT, message);
}

bool inRange(float v, float lo, float hi) { return v >= lo && v <= hi; }  // False for NaN.

}

struct ambit_instance {
  explicit ambit_instance(uint64_t seed) : session(seed) {}

  Session session;
  EventRing events;
  std::string error;
};

namespace {

/** Runs a call that may fail or throw, keeps the reason, and moves the events it caused into the ring. */
template <class Fn>
ambit_status guard(ambit_instance* in, Fn&& fn) noexcept {
  if (!in) return AMBIT_INVALID_ARGUMENT;
  try {
    try {
      fn(in->session);
      for (const Event& e : in->session.takeEvents()) {
        in->events.push({uint32_t(e.type), uint32_t(e.motion), e.type == EventType::End ? uint32_t(e.reason) : 0u});
      }
      return AMBIT_OK;
    } catch (Failure& f) {
      in->error = std::move(f.message);
      return f.status;
    } catch (const std::bad_alloc&) {
      in->error = "not enough memory";
    } catch (const std::exception& e) {
      in->error = e.what();
    }
  } catch (...) {
  }
  return AMBIT_INTERNAL_ERROR;
}

std::string text(const ambit_str& s, const char* what, bool mayBeEmpty = false) {
  if (s.len == 0) {
    if (!mayBeEmpty) fail(AMBIT_INVALID_CONFIG, std::string(what) + " is empty");
    return {};
  }
  require(s.data != nullptr, "a string has a length but no data");
  if (s.len > AMBIT_MAX_NAME_BYTES) fail(AMBIT_INVALID_CONFIG, std::string(what) + " is longer than 256 bytes");
  if (std::memchr(s.data, 0, s.len)) fail(AMBIT_INVALID_CONFIG, std::string(what) + " contains a NUL");
  return {s.data, s.len};
}

/** The same limits as runtime/src/config.ts. */
ModelDescription describe(const ambit_model_desc& d) {
  if (!inRange(d.jump_height, 0.0f, 0.3f)) fail(AMBIT_INVALID_CONFIG, "jump_height must be from 0 to 0.3");
  if (!inRange(d.tilt_degrees, 0.0f, 30.0f)) fail(AMBIT_INVALID_CONFIG, "tilt_degrees must be from 0 to 30");
  if (d.binding_count > AMBIT_MAX_BINDINGS) fail(AMBIT_LIMIT_EXCEEDED, "more than 256 bindings");
  if (d.anchor_count > AMBIT_MAX_ANCHORS) fail(AMBIT_LIMIT_EXCEEDED, "more than 32 anchors");
  require(d.bindings || d.binding_count == 0, "bindings is NULL");
  require(d.anchors || d.anchor_count == 0, "anchors is NULL");

  ModelDescription out;
  out.config = {d.jump_height, d.tilt_degrees};
  for (size_t i = 0; i < d.binding_count; i++) {
    const ambit_binding& b = d.bindings[i];
    if (b.face >= AMBIT_FACE_COUNT) fail(AMBIT_INVALID_CONFIG, "a binding has an unknown face");
    out.bindings.push_back({int(b.face), text(b.node, "the node of a binding"), text(b.target, "the target of a binding")});
  }
  for (size_t i = 0; i < d.anchor_count; i++) {
    const ambit_anchor& a = d.anchors[i];
    AnchorSpec spec{text(a.name, "the name of an anchor"), text(a.node, "the node of an anchor", true)};
    for (const AnchorSpec& other : out.anchors) {
      if (other.name == spec.name) fail(AMBIT_INVALID_CONFIG, "two anchors are called " + spec.name);
    }
    for (int k = 0; k < 3; k++) {
      if (!inRange(a.position[k], -1e6f, 1e6f)) fail(AMBIT_INVALID_CONFIG, "an anchor has a position beyond 1e6");
      spec.position[k] = a.position[k];
    }
    const float* q = a.rotation_xyzw;
    const float length = std::sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (!inRange(length, 1e-6f, 1e6f)) fail(AMBIT_INVALID_CONFIG, "an anchor has a rotation without a usable length");
    spec.rotation = glm::quat(q[3] / length, q[0] / length, q[1] / length, q[2] / length);
    out.anchors.push_back(std::move(spec));
  }
  return out;
}

ambit_status statusOf(LoadStatus s) {
  switch (s) {
    case LoadStatus::Ok: return AMBIT_OK;
    case LoadStatus::InvalidModel: return AMBIT_INVALID_MODEL;
    case LoadStatus::UnsupportedModel: return AMBIT_UNSUPPORTED_MODEL;
    case LoadStatus::InvalidConfig: return AMBIT_INVALID_CONFIG;
  }
  return AMBIT_INTERNAL_ERROR;
}

void needModel(const Session& session) {
  if (!session.hasModel()) fail(AMBIT_INVALID_STATE, "no model is loaded");
}

/*
 * The size a host gives must hold all of version 1. What a newer host has behind it is unknown here, so it must be zero:
 * a host that asks for something this library cannot do is told so.
 */
constexpr size_t kMaxStructSize = 4096;  // Anything above is not a size but garbage.

template <class T>
bool knownPrefix(const T* s) {
  if (s->struct_size < sizeof(T) || s->struct_size > kMaxStructSize) return false;
  const auto* bytes = reinterpret_cast<const unsigned char*>(s);
  for (size_t i = sizeof(T); i < s->struct_size; i++) {
    if (bytes[i]) return false;
  }
  return true;
}

bool flag(uint32_t v) {
  require(v <= 1, "a switch must be 0 or 1");
  return v == 1;
}

}

uint32_t ambit_abi_version(void) { return AMBIT_ABI_VERSION; }

ambit_status ambit_create(const ambit_options* options, ambit_instance** out) {
  if (!out) return AMBIT_INVALID_ARGUMENT;
  *out = nullptr;
  if (!options || !knownPrefix(options) || options->abi_version != AMBIT_ABI_VERSION) return AMBIT_INVALID_ARGUMENT;
  try {
    *out = new ambit_instance(options->seed);
    return AMBIT_OK;
  } catch (...) {
    return AMBIT_INTERNAL_ERROR;
  }
}

ambit_status ambit_destroy(ambit_instance** instance) {
  if (!instance) return AMBIT_OK;
  delete *instance;
  *instance = nullptr;
  return AMBIT_OK;
}

ambit_status ambit_load_model(ambit_instance* instance, const uint8_t* glb, size_t size, const ambit_model_desc* desc) {
  return guard(instance, [&](Session& session) {
    require(glb && size > 0, "glb is NULL or empty");
    require(desc && knownPrefix(desc), "desc is NULL or has a struct_size this library does not know");
    ModelDescription description = describe(*desc);
    ModelData data;
    LoadResult r = loadModel(glb, size, description.bindings, data, description.anchors);
    if (r.status != LoadStatus::Ok) fail(statusOf(r.status), std::move(r.message));
    session.setModel(data, std::move(description));
  });
}

ambit_status ambit_set_activity(ambit_instance* instance, uint32_t activity) {
  return guard(instance, [&](Session& session) {
    require(activity < AMBIT_ACTIVITY_COUNT, "unknown activity");
    session.setActivity(Activity(activity));
  });
}

ambit_status ambit_play(ambit_instance* instance, uint32_t motion, float speed, float intensity, uint32_t* result) {
  return guard(instance, [&](Session& session) {
    require(result != nullptr, "result is NULL");
    require(motion < AMBIT_MOTION_COUNT, "unknown motion");
    require(inRange(speed, 0.25f, 3.0f), "speed must be from 0.25 to 3");
    require(inRange(intensity, 0.0f, 1.0f), "intensity must be from 0 to 1");
    needModel(session);
    *result = uint32_t(session.play(Motion(motion), speed, intensity));
  });
}

ambit_status ambit_set_halted(ambit_instance* instance, uint32_t halted) {
  return guard(instance, [&](Session& session) { session.setHalted(flag(halted)); });
}

ambit_status ambit_set_reduced_motion(ambit_instance* instance, uint32_t reduced) {
  return guard(instance, [&](Session& session) { session.setReducedMotion(flag(reduced)); });
}

ambit_status ambit_tick(ambit_instance* instance, double dt_seconds) {
  return guard(instance, [&](Session& session) {
    require(std::isfinite(dt_seconds) && dt_seconds >= 0.0, "dt_seconds must be finite and not negative");
    needModel(session);
    session.tick(float(std::min(dt_seconds, AMBIT_MAX_STEP_SECONDS)));
  });
}

ambit_status ambit_get_snapshot(ambit_instance* instance, ambit_snapshot* out) {
  return guard(instance, [&](Session& session) {
    require(out && out->struct_size >= sizeof(ambit_snapshot), "out is NULL or has a struct_size this library does not know");
    needModel(session);
    const RenderSnapshot s = session.snapshot();
    out->frame_no = s.frameNo;
    out->model_generation = s.modelGeneration;
    for (int c = 0; c < 4; c++) {
      for (int r = 0; r < 4; r++) out->root_column_major[c * 4 + r] = s.root[c][r];
    }
    for (int f = 0; f < AMBIT_FACE_COUNT; f++) out->face[f] = s.face[f];
    out->extent_radius = s.extent.radius;
    out->extent_top = s.extent.top;
    out->jump_height = s.jumpHeight;
  });
}

ambit_status ambit_read_events(ambit_instance* instance, ambit_event* out, size_t capacity, size_t* written) {
  return guard(instance, [&](Session&) {
    require(written != nullptr, "written is NULL");
    require(out || capacity == 0, "out is NULL");
    const size_t waiting = instance->events.size();
    *written = waiting;
    if (capacity == 0) return;
    if (capacity < waiting) fail(AMBIT_BUFFER_TOO_SMALL, "the events do not fit");
    instance->events.takeAll(out);
  });
}

ambit_status ambit_get_event_stats(ambit_instance* instance, uint64_t* dropped_total) {
  return guard(instance, [&](Session&) {
    require(dropped_total != nullptr, "dropped_total is NULL");
    *dropped_total = instance->events.dropped();
  });
}

// Not guarded, so that asking for the error does not change it.
ambit_status ambit_get_error(ambit_instance* instance, char* out, size_t capacity, size_t* required) {
  if (!instance || !required || (!out && capacity > 0)) return AMBIT_INVALID_ARGUMENT;
  const size_t size = instance->error.size() + 1;
  *required = size;
  if (capacity == 0) return AMBIT_OK;
  if (capacity < size) return AMBIT_BUFFER_TOO_SMALL;
  std::memcpy(out, instance->error.c_str(), size);
  return AMBIT_OK;
}
