#include <emscripten/emscripten.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <glm/gtc/matrix_transform.hpp>
#include <string>
#include <vector>

#include "attachment/attachment.hpp"
#include "core/controller.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"
#include "render/renderer.hpp"

using namespace ace;

namespace {

enum Status : int {
  kOk = 0,
  kInvalidModel = 1,
  kUnsupportedModel = 2,
  kInvalidConfig = 3,
  kGpuFailed = 4,
  kLimitExceeded = 5,
  kUnknownAnchor = 6,
  kUnknownAsset = 7,
};

constexpr size_t kMaxAssetBytes = 64u << 20;
constexpr float kExtentEase = 0.3f;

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

struct GpuAsset {
  int handle;
  Glb glb;
  GpuModel gpu;
  bool uploaded;
  std::vector<std::string> materials;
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
  std::vector<AnchorSpec> anchors;
  std::vector<AnchorSpec> pendingAnchors;
  CharacterFit fit;
  CharacterFit pendingFit;
  MotionConfig pendingConfig;
  std::string message;
  std::vector<Warning> warnings;
  std::vector<int32_t> events;

  AttachmentManager attachments;
  std::vector<GpuAsset> assets;
  uint32_t accessoriesVersion = 0;
  std::vector<SlotAsset> stagedSlots;
  std::vector<float> scratch;
  std::vector<float> encoded;
  std::vector<std::string> anchorNames;
  std::vector<std::string> inspectedMaterials;
  float inspectedHeight = 0.0f;
  Extent extent;
  Extent extentFrom;
  Extent extentTo;
  float extentT = kExtentEase;
};

int loadInto(Instance* in, const Glb& glb, const std::vector<Binding>& bindings, const std::vector<AnchorSpec>& anchors,
             GpuModel& gpu, ModelData& data) {
  LoadResult r = loadModel(glb.bytes, glb.size, bindings, data, anchors);
  in->message = r.message;
  for (Warning& w : r.warnings) in->warnings.push_back(std::move(w));
  if (r.status != LoadStatus::Ok) return statusOf(r.status);
  if (!in->renderer.upload(data, gpu)) {
    in->message = "the model could not be uploaded to the GPU";
    return kGpuFailed;
  }
  return kOk;
}

GpuAsset* gpuAsset(Instance* in, int handle) {
  for (GpuAsset& a : in->assets) {
    if (a.handle == handle) return &a;
  }
  return nullptr;
}

bool uploadAsset(Instance* in, GpuAsset& a) {
  ModelData data;
  if (loadModel(a.glb.bytes, a.glb.size, {}, data).status != LoadStatus::Ok) return false;
  a.uploaded = in->renderer.upload(data, a.gpu);
  return a.uploaded;
}

void retarget(Instance* in) {
  Extent target = in->attachments.extent(in->frame, in->controller.behaviorSlots());
  if (in->controller.halted()) {
    in->extent = in->extentFrom = in->extentTo = target;
    in->extentT = kExtentEase;
    return;
  }
  in->extentFrom = in->extent;
  in->extentTo = target;
  in->extentT = 0.0f;
}

void sync(Instance* in) {
  AttachmentManager& m = in->attachments;
  m.setClock(in->controller.halted(), in->controller.reducedMotion());
  if (in->controller.accessoriesVersion() != in->accessoriesVersion) {
    in->accessoriesVersion = in->controller.accessoriesVersion();
    m.setBehaviorAttachments(in->controller.behaviorAccessories());
  }
  for (int handle : m.collect(in->controller.behaviorSlots())) {
    auto it = std::find_if(in->assets.begin(), in->assets.end(), [&](const GpuAsset& a) { return a.handle == handle; });
    if (it == in->assets.end()) continue;
    in->renderer.release(it->gpu);
    free(it->glb.bytes);
    in->assets.erase(it);
  }
}

Placement placement(const float* t) {
  return {{t[0], t[1], t[2]}, glm::normalize(glm::quat(t[6], t[3], t[4], t[5])), {t[7], t[8], t[9]}};
}

std::optional<Dynamics> dynamicsFrom(const float* t) {
  if (t[0] == 0.0f) return std::nullopt;
  return Dynamics{t[1], t[2], t[3], t[4], {t[5] != 0.0f, t[6] != 0.0f, t[7] != 0.0f}, {t[8] != 0.0f, t[9] != 0.0f, t[10] != 0.0f}};
}

std::vector<MaterialOverride> materialsFrom(const float* t) {
  std::vector<MaterialOverride> out;
  for (int i = 0; i < int(t[0]); i++) {
    const float* e = t + 1 + i * 5;
    MaterialOverride o{int(e[0])};
    if (e[1] >= 0.0f) o.color = glm::vec3(e[1], e[2], e[3]);
    if (e[4] >= 0.0f) o.opacity = e[4];
    out.push_back(o);
  }
  return out;
}

}

extern "C" {

EMSCRIPTEN_KEEPALIVE Instance* ace_create(uint32_t seed) {
  auto* in = new Instance(seed);
  if (!in->renderer.init()) {
    delete in;
    return nullptr;
  }
  return in;
}

EMSCRIPTEN_KEEPALIVE Instance* ace_inspector_create() { return new Instance(0); }

EMSCRIPTEN_KEEPALIVE int ace_inspect(Instance* in, uint8_t* bytes, size_t size) {
  in->warnings.clear();
  ModelData data;
  LoadResult r = loadModel(bytes, size, in->pendingBindings, data, in->pendingAnchors);
  free(bytes);
  in->message = r.message;
  in->warnings = std::move(r.warnings);
  in->anchorNames.clear();
  for (const Anchor& a : data.anchors) in->anchorNames.push_back(a.name);
  in->inspectedMaterials = std::move(data.materials);
  in->inspectedHeight = data.frame.height;
  return r.status == LoadStatus::Ok ? kOk : statusOf(r.status);
}

EMSCRIPTEN_KEEPALIVE int ace_inspected_material_count(Instance* in) { return int(in->inspectedMaterials.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_inspected_material_name(Instance* in, int i) {
  return in->inspectedMaterials[size_t(i)].c_str();
}
EMSCRIPTEN_KEEPALIVE float ace_inspected_height(Instance* in) { return in->inspectedHeight; }

EMSCRIPTEN_KEEPALIVE void ace_destroy(Instance* in) {
  in->renderer.release(in->gpu);
  free(in->glb.bytes);
  for (GpuAsset& a : in->assets) {
    in->renderer.release(a.gpu);
    free(a.glb.bytes);
  }
  delete in;
}

EMSCRIPTEN_KEEPALIVE float* ace_scratch(Instance* in, int count) {
  in->scratch.assign(size_t(count), 0.0f);
  return in->scratch.data();
}

EMSCRIPTEN_KEEPALIVE void ace_config(Instance* in, float jumpHeight, float tiltDegrees) {
  in->pendingBindings.clear();
  in->pendingAnchors.clear();
  in->pendingFit = {};
  in->pendingConfig = {jumpHeight, tiltDegrees};
}

EMSCRIPTEN_KEEPALIVE void ace_measurement(Instance* in, const char* name, float value) {
  in->pendingFit.measurements.push_back({name, value});
}

EMSCRIPTEN_KEEPALIVE void ace_override(Instance* in, const char* key, const float* t) {
  in->pendingFit.overrides.push_back({key, placement(t)});
}

EMSCRIPTEN_KEEPALIVE void ace_bind(Instance* in, int face, const char* node, const char* target) {
  in->pendingBindings.push_back({face, node, target});
}

EMSCRIPTEN_KEEPALIVE void ace_anchor(Instance* in, const char* name, const char* node, const float* t) {
  in->pendingAnchors.push_back({name, node, {t[0], t[1], t[2]}, glm::quat(t[6], t[3], t[4], t[5])});
}

EMSCRIPTEN_KEEPALIVE int ace_load(Instance* in, uint8_t* bytes, size_t size) {
  in->warnings.clear();
  Glb glb{bytes, size};
  GpuModel gpu;
  ModelData data;
  int status = loadInto(in, glb, in->pendingBindings, in->pendingAnchors, gpu, data);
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
  in->anchors = in->pendingAnchors;
  in->controller.setModel(data.caps, in->pendingConfig);
  in->fit = in->pendingFit;
  in->fit.height = data.frame.height;
  in->attachments.setCharacter(in->fit);
  in->anchorNames.clear();
  for (const Anchor& a : data.anchors) in->anchorNames.push_back(a.name);
  for (const std::string& name : in->attachments.setAnchors(std::move(data.anchors))) {
    in->warnings.push_back({WarningCode::AnchorMissing, "anchor " + name + " is not on this model"});
  }
  sync(in);
  Extent target = in->attachments.extent(in->frame, in->controller.behaviorSlots());
  in->extent = in->extentFrom = in->extentTo = target;
  in->extentT = kExtentEase;
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_restore(Instance* in) {
  in->renderer.forget();
  in->gpu.clear();
  for (GpuAsset& a : in->assets) a.gpu.clear();
  in->attachments.resetDynamics();
  if (!in->renderer.init()) return kGpuFailed;
  ModelData data;
  in->warnings.clear();
  int status = loadInto(in, in->glb, in->bindings, in->anchors, in->gpu, data);
  in->warnings.clear();
  if (status != kOk) return status;
  for (GpuAsset& a : in->assets) {
    if (!uploadAsset(in, a)) return kGpuFailed;
  }
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_asset_load(Instance* in, uint8_t* bytes, size_t size, const char* key, const char* anchor,
                                        int follow, const float* t, const char* measurement, int held) {
  in->message.clear();
  if (size > kMaxAssetBytes) {
    free(bytes);
    in->message = "accessory is larger than 64 MB";
    return -kUnsupportedModel;
  }
  ModelData data;
  LoadResult r = loadModel(bytes, size, {}, data);
  if (r.status != LoadStatus::Ok) {
    free(bytes);
    in->message = r.message;
    return -statusOf(r.status);
  }
  AssetDefaults defaults{anchor, placement(t), FollowMode(follow), key};
  if (t[10] != 0.0f) defaults.fit = Fit{measurement, t[11], t[12], t[13], t[14]};
  int handle = in->attachments.addAsset(std::move(defaults), data.frame.lo, data.frame.hi, held != 0);
  if (!handle) {
    free(bytes);
    in->message = "more than 32 assets are alive";
    return -kLimitExceeded;
  }
  GpuAsset a{handle, {bytes, size}, {}, false, data.materials};
  a.uploaded = in->renderer.upload(data, a.gpu);
  in->assets.push_back(std::move(a));
  return handle;
}

EMSCRIPTEN_KEEPALIVE float ace_compatibility(Instance* in, int handle, int* status) {
  CompatibilityResult r = in->attachments.compatibility(handle);
  *status = int(r.status);
  return r.scale;
}

EMSCRIPTEN_KEEPALIVE int ace_has_measurement(Instance* in, const char* name) {
  for (const auto& [key, value] : in->fit.measurements) {
    if (key == name) return 1;
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE int ace_asset_material_count(Instance* in, int handle) {
  GpuAsset* a = gpuAsset(in, handle);
  return a ? int(a->materials.size()) : 0;
}

EMSCRIPTEN_KEEPALIVE const char* ace_asset_material_name(Instance* in, int handle, int i) {
  return gpuAsset(in, handle)->materials[size_t(i)].c_str();
}

EMSCRIPTEN_KEEPALIVE int ace_asset_uploaded(Instance* in, int handle) {
  GpuAsset* a = gpuAsset(in, handle);
  return a && a->uploaded;
}

EMSCRIPTEN_KEEPALIVE void ace_asset_hold(Instance* in, int handle, int held) {
  in->attachments.setHeld(handle, held != 0);
  sync(in);
}

EMSCRIPTEN_KEEPALIVE void ace_asset_drop_leaving(Instance* in, int handle) {
  in->attachments.dropLeaving(handle);
  sync(in);
}

EMSCRIPTEN_KEEPALIVE int ace_asset_alive(Instance* in, int handle) { return in->attachments.alive(handle); }

EMSCRIPTEN_KEEPALIVE int ace_attach(Instance* in, int id, int asset, const char* anchor, const char* slot, int follow,
                                    int visible, int transition, const float* t) {
  AttachSpec spec{asset, anchor, slot, placement(t), FollowMode(follow), visible != 0, Transition(transition),
                  materialsFrom(t + 21), dynamicsFrom(t + 10)};
  AttachStatus status = in->attachments.attach(id, spec);
  sync(in);
  if (status != AttachStatus::Ok) {
    return status == AttachStatus::UnknownAnchor ? kUnknownAnchor
           : status == AttachStatus::UnknownAsset ? kUnknownAsset
                                                  : kLimitExceeded;
  }
  retarget(in);
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_detach(Instance* in, int id) {
  bool ok = in->attachments.detach(id);
  sync(in);
  if (ok) retarget(in);
  return ok;
}

EMSCRIPTEN_KEEPALIVE int ace_set_materials(Instance* in, int id, const float* t) {
  return in->attachments.setMaterials(id, materialsFrom(t));
}

EMSCRIPTEN_KEEPALIVE int ace_set_visible(Instance* in, int id, int visible) {
  bool ok = in->attachments.setVisible(id, visible != 0);
  sync(in);
  return ok;
}

EMSCRIPTEN_KEEPALIVE int ace_set_transform(Instance* in, int id, int mask, const float* t) {
  Placement p = placement(t);
  bool ok = in->attachments.setTransform(id, mask & 1 ? std::optional(p.position) : std::nullopt,
                                         mask & 2 ? std::optional(p.rotation) : std::nullopt,
                                         mask & 4 ? std::optional(p.scale) : std::nullopt);
  if (ok) retarget(in);
  return ok;
}

EMSCRIPTEN_KEEPALIVE int ace_attachment_shown(Instance* in, int id) { return in->attachments.shown(id); }
EMSCRIPTEN_KEEPALIVE int ace_anchor_count(Instance* in) { return int(in->anchorNames.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_anchor_name(Instance* in, int i) { return in->anchorNames[size_t(i)].c_str(); }

EMSCRIPTEN_KEEPALIVE void ace_behavior_slot(Instance* in, const char* slot, int asset, const char* anchor, int follow,
                                           int transition, const float* t) {
  in->stagedSlots.push_back(
      {slot, asset, anchor, placement(t), FollowMode(follow), Transition(transition), materialsFrom(t + 21),
       dynamicsFrom(t + 10)});
}

EMSCRIPTEN_KEEPALIVE int ace_behavior_set(Instance* in, int activity, const float* data, int count) {
  BehaviorDefinition d;
  std::vector<SlotAsset> slots = std::exchange(in->stagedSlots, {});
  bool ok = decodeBehavior(data, size_t(count), d) && slots.size() <= kMaxBehaviorSlots;
  for (const SlotAsset& s : slots) ok = ok && (s.asset == 0 || in->attachments.alive(s.asset));
  if (!ok) return kInvalidConfig;
  d.accessories = std::move(slots);
  in->controller.setBehavior(Activity(activity), std::move(d));
  sync(in);
  retarget(in);
  return kOk;
}

EMSCRIPTEN_KEEPALIVE void ace_behavior_reset(Instance* in, int activity) {
  in->controller.setBehavior(Activity(activity), std::nullopt);
  sync(in);
  retarget(in);
}

EMSCRIPTEN_KEEPALIVE const float* ace_behavior_default(Instance* in, int activity, int* count) {
  in->encoded = encodeBehavior(defaultBehavior(Activity(activity)));
  *count = int(in->encoded.size());
  return in->encoded.data();
}

EMSCRIPTEN_KEEPALIVE const char* ace_message(Instance* in) { return in->message.c_str(); }
EMSCRIPTEN_KEEPALIVE int ace_warning_count(Instance* in) { return int(in->warnings.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_warning(Instance* in, int i) { return in->warnings[size_t(i)].message.c_str(); }
EMSCRIPTEN_KEEPALIVE int ace_warning_code(Instance* in, int i) { return int(in->warnings[size_t(i)].code); }
EMSCRIPTEN_KEEPALIVE void ace_clear_warnings(Instance* in) { in->warnings.clear(); }

EMSCRIPTEN_KEEPALIVE void ace_set_activity(Instance* in, int activity) {
  in->controller.setActivity(Activity(activity));
  sync(in);
}

EMSCRIPTEN_KEEPALIVE int ace_play(Instance* in, int motion, float speed, float intensity) {
  return int(in->controller.play(Motion(motion), speed, intensity));
}

EMSCRIPTEN_KEEPALIVE int ace_set_expression(Instance* in, int face, float weight) {
  std::optional<float> w = std::isnan(weight) ? std::nullopt : std::optional<float>(weight);
  return in->controller.setExpression(face, w);
}

EMSCRIPTEN_KEEPALIVE int ace_motion_channels(int motion) { return motionDef(Motion(motion)).channels; }
EMSCRIPTEN_KEEPALIVE int ace_motion_required(int motion) { return motionDef(Motion(motion)).required; }
EMSCRIPTEN_KEEPALIVE float ace_motion_duration(int motion) { return motionDef(Motion(motion)).duration; }

EMSCRIPTEN_KEEPALIVE void ace_set_profile(Instance* in, float speed, float intensity, float idle, float blink) {
  in->controller.setProfile({speed, intensity, idle, blink});
}

EMSCRIPTEN_KEEPALIVE int ace_interact(Instance* in, const float* data, int count) {
  std::optional<Group> group;
  if (!decodeGroup(data, size_t(count), group)) return -1;
  return in->controller.interact(group) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE void ace_pointer(Instance* in, float yaw, float pitch) { in->controller.setPointer(yaw, pitch); }
EMSCRIPTEN_KEEPALIVE int ace_supports(Instance* in, int motion) { return in->controller.supports(Motion(motion)); }
EMSCRIPTEN_KEEPALIVE int ace_supports_expression(Instance* in, int face) { return in->controller.supportsExpression(face); }
EMSCRIPTEN_KEEPALIVE void ace_stop(Instance* in) {
  in->controller.stop();
  sync(in);
}

EMSCRIPTEN_KEEPALIVE void ace_set_halted(Instance* in, int halted) {
  in->controller.setHalted(halted != 0);
  sync(in);
}

EMSCRIPTEN_KEEPALIVE void ace_set_reduced_motion(Instance* in, int reduced) {
  in->controller.setReducedMotion(reduced != 0);
  sync(in);
}

EMSCRIPTEN_KEEPALIVE void ace_update(Instance* in, float dt) {
  in->controller.update(dt);
  in->attachments.update(dt);
  sync(in);
  in->attachments.simulate(in->controller.pose(), in->frame, dt);
  if (in->extentT < kExtentEase) {
    in->extentT = std::min(kExtentEase, in->extentT + dt);
    float a = smoothstep01(in->extentT / kExtentEase);
    in->extent.radius = in->extentFrom.radius + (in->extentTo.radius - in->extentFrom.radius) * a;
    in->extent.top = in->extentFrom.top + (in->extentTo.top - in->extentFrom.top) * a;
  }
}

EMSCRIPTEN_KEEPALIVE void ace_render(Instance* in, int width, int height) {
  if (width <= 0 || height <= 0) return;
  Pose pose = in->controller.pose();
  Ortho o = framing(in->extent, in->controller.config().jumpHeight, float(width) / float(height));
  glViewport(0, 0, width, height);
  std::vector<Renderer::Item> items{{&in->gpu, rootMatrix(pose, in->frame), pose.face}};
  for (const RenderItem& r : in->attachments.renderItems(pose, in->frame)) {
    GpuAsset* a = gpuAsset(in, r.asset);
    if (a && a->uploaded) items.push_back({&a->gpu, r.matrix, nullptr, r.materials});
  }
  in->renderer.draw(items, glm::ortho(o.left, o.right, o.bottom, o.top, o.near, o.far));
}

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
