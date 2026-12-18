#include <emscripten/emscripten.h>

#include <cmath>
#include <cstdlib>
#include <glm/gtc/matrix_transform.hpp>
#include <string>
#include <vector>

#include "core/controller.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"
#include "render/renderer.hpp"

using namespace ace;

namespace {

// Shared with src/wasm.ts.
enum Status : int { kOk = 0, kInvalidModel = 1, kUnsupportedModel = 2, kInvalidConfig = 3, kGpuFailed = 4 };

int statusOf(LoadStatus s) {
  switch (s) {
    case LoadStatus::Ok: return kOk;
    case LoadStatus::InvalidModel: return kInvalidModel;
    case LoadStatus::UnsupportedModel: return kUnsupportedModel;
    case LoadStatus::InvalidConfig: return kInvalidConfig;
  }
  return kInvalidModel;
}

struct Glb {
  uint8_t* bytes = nullptr;
  size_t size = 0;
};

struct Instance {
  explicit Instance(uint32_t seed) : controller(seed) {}

  Controller controller;
  Renderer renderer;
  GpuModel gpu;
  Frame frame;
  Glb glb;
  std::vector<Binding> bindings;
  std::vector<Binding> pendingBindings;
  MotionConfig pendingConfig;
  std::string message;
  std::vector<std::string> warnings;
  std::vector<int32_t> events;
};

int loadInto(Instance* in, const Glb& glb, const std::vector<Binding>& bindings, GpuModel& gpu, ModelData& data) {
  LoadResult r = loadModel(glb.bytes, glb.size, bindings, data);
  in->message = r.message;
  for (std::string& w : r.warnings) in->warnings.push_back(std::move(w));
  if (r.status != LoadStatus::Ok) return statusOf(r.status);
  if (!in->renderer.upload(data, gpu)) {
    in->message = "the model could not be uploaded to the GPU";
    return kGpuFailed;
  }
  return kOk;
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE Instance* ace_create(uint32_t seed) {
  auto* in = new Instance(seed);
  if (!in->renderer.init()) {
    delete in;
    return nullptr;
  }
  return in;
}

EMSCRIPTEN_KEEPALIVE void ace_destroy(Instance* in) {
  in->renderer.release(in->gpu);
  free(in->glb.bytes);
  delete in;
}

EMSCRIPTEN_KEEPALIVE void ace_config(Instance* in, float jumpHeight, float tiltDegrees) {
  in->pendingBindings.clear();
  in->pendingConfig = {jumpHeight, tiltDegrees};
}

EMSCRIPTEN_KEEPALIVE void ace_bind(Instance* in, int eye, const char* node, const char* target) {
  in->pendingBindings.push_back({eye, node, target});
}

// Takes ownership of bytes, which must come from malloc.
EMSCRIPTEN_KEEPALIVE int ace_load(Instance* in, uint8_t* bytes, size_t size) {
  in->warnings.clear();
  Glb glb{bytes, size};
  GpuModel gpu;
  ModelData data;
  int status = loadInto(in, glb, in->pendingBindings, gpu, data);
  if (status != kOk) {
    free(bytes);
    return status;
  }
  in->renderer.release(in->gpu);
  free(in->glb.bytes);
  in->gpu = std::move(gpu);
  in->glb = glb;
  in->frame = data.frame;
  in->bindings = in->pendingBindings;
  in->controller.setModel(data.caps, in->pendingConfig);
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_restore(Instance* in) {
  in->renderer.forget();
  in->gpu.clear();
  if (!in->renderer.init()) return kGpuFailed;
  ModelData data;
  in->warnings.clear();
  int status = loadInto(in, in->glb, in->bindings, in->gpu, data);
  in->warnings.clear();
  return status;
}

EMSCRIPTEN_KEEPALIVE const char* ace_message(Instance* in) { return in->message.c_str(); }
EMSCRIPTEN_KEEPALIVE int ace_warning_count(Instance* in) { return int(in->warnings.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_warning(Instance* in, int i) { return in->warnings[size_t(i)].c_str(); }
EMSCRIPTEN_KEEPALIVE void ace_clear_warnings(Instance* in) { in->warnings.clear(); }

EMSCRIPTEN_KEEPALIVE void ace_set_activity(Instance* in, int activity) { in->controller.setActivity(Activity(activity)); }

EMSCRIPTEN_KEEPALIVE int ace_play(Instance* in, int motion, float speed, float intensity) {
  return int(in->controller.play(Motion(motion), speed, intensity));
}

EMSCRIPTEN_KEEPALIVE int ace_set_expression(Instance* in, int eye, float weight) {
  std::optional<float> w = std::isnan(weight) ? std::nullopt : std::optional<float>(weight);
  return in->controller.setExpression(eye, w);
}

EMSCRIPTEN_KEEPALIVE int ace_supports(Instance* in, int motion) { return in->controller.supports(Motion(motion)); }
EMSCRIPTEN_KEEPALIVE int ace_supports_expression(Instance* in, int eye) { return in->controller.supportsExpression(eye); }
EMSCRIPTEN_KEEPALIVE void ace_stop(Instance* in) { in->controller.stop(); }
EMSCRIPTEN_KEEPALIVE void ace_set_halted(Instance* in, int halted) { in->controller.setHalted(halted != 0); }
EMSCRIPTEN_KEEPALIVE void ace_set_reduced_motion(Instance* in, int reduced) { in->controller.setReducedMotion(reduced != 0); }
EMSCRIPTEN_KEEPALIVE void ace_update(Instance* in, float dt) { in->controller.update(dt); }

EMSCRIPTEN_KEEPALIVE void ace_render(Instance* in, int width, int height) {
  if (width <= 0 || height <= 0) return;
  Pose pose = in->controller.pose();
  Ortho o = framing(in->frame, in->controller.config().jumpHeight, float(width) / float(height));
  glViewport(0, 0, width, height);
  in->renderer.draw(in->gpu, rootMatrix(pose, in->frame), glm::ortho(o.left, o.right, o.bottom, o.top, o.near, o.far),
                    pose.eye);
}

// Each event is three int32 values: type (0 start, 1 end), motion, reason (0 finished, 1 cancelled).
EMSCRIPTEN_KEEPALIVE int32_t* ace_take_events(Instance* in, int* count) {
  in->events.clear();
  for (const Event& e : in->controller.takeEvents()) {
    in->events.push_back(int32_t(e.type));
    in->events.push_back(int32_t(e.motion));
    in->events.push_back(int32_t(e.reason));
  }
  *count = int(in->events.size() / 3);
  return in->events.data();
}

}
