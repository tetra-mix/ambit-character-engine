#include <emscripten/emscripten.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <glm/gtc/matrix_transform.hpp>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "render/renderer.hpp"
#include "session/session.hpp"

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

int statusOf(LoadStatus s) {
  switch (s) {
    case LoadStatus::Ok: return kOk;
    case LoadStatus::InvalidModel: return kInvalidModel;
    case LoadStatus::UnsupportedModel: return kUnsupportedModel;
    case LoadStatus::InvalidConfig: return kInvalidConfig;
  }
  return kInvalidModel;
}

/** Takes over what the page has allocated. */
std::shared_ptr<const uint8_t> own(uint8_t* bytes) { return {bytes, free}; }

/** The GPU side of an asset. The file stays for when the WebGL context is lost. */
struct GpuAsset {
  int handle;
  ModelAsset asset;
  GpuModel gpu;
  bool uploaded;
};

constexpr size_t kMaxParts = 32;

/** A part that is loaded. It has meshes once it is worn. */
struct PartAsset {
  int handle;
  ModelAsset asset;
  PartDescription description;
  std::vector<std::string> targets;
  GpuModel gpu;
  bool uploaded = false;
  /** In the shape of the current look. */
  std::optional<Part> info;
};

/** What the host puts together before ace_look_commit. */
struct Look {
  std::vector<int> parts;
  Shape shape;
  std::vector<NamedColor> colors;
  std::vector<std::pair<std::string, float>> measurements;
};

struct Instance {
  explicit Instance(uint32_t seed) : session(seed, [this](int handle) { release(handle); }) {}
  ~Instance() {
    renderer.release(gpu);
    for (GpuAsset& a : assets) renderer.release(a.gpu);
    for (PartAsset& p : parts) renderer.release(p.gpu);
  }

  PartAsset* part(int handle) {
    for (PartAsset& p : parts) {
      if (p.handle == handle) return &p;
    }
    return nullptr;
  }

  /** Lets go of the loaded parts that are not in `handles`. */
  void keepParts(const std::vector<int>& handles) { dropParts(handles, false); }
  void dropParts(const std::vector<int>& handles, bool listed) {
    std::erase_if(parts, [&](PartAsset& p) {
      if ((std::find(handles.begin(), handles.end(), p.handle) != handles.end()) != listed) return false;
      renderer.release(p.gpu);
      return true;
    });
  }

  GpuAsset* asset(int handle) {
    for (GpuAsset& a : assets) {
      if (a.handle == handle) return &a;
    }
    return nullptr;
  }

  void release(int handle) {
    GpuAsset* a = asset(handle);
    if (!a) return;
    renderer.release(a->gpu);
    assets.erase(assets.begin() + (a - assets.data()));
  }

  Session session;
  Renderer renderer;
  GpuModel gpu;
  ModelAsset model;
  std::vector<GpuAsset> assets;
  std::vector<PartAsset> parts;
  std::vector<std::string> targets;
  PartDescription pendingPart;
  int nextPart = 1;
  /** How the page looks at the character. It is not part of the pose. */
  glm::mat4 orbit{1.0f};
  float zoom = 1.0f;
  Look look, stagedLook;

  ModelDescription pending;
  Inspection inspection;
  std::string message;
  std::vector<Warning> warnings;
  std::vector<SlotAsset> stagedSlots;

  std::vector<int32_t> events;
  std::vector<float> scratch;
  std::vector<float> encoded;
};

int uploadModel(Instance* in, const ModelAsset& asset, const ModelDescription& description, const Shape& shape, GpuModel& gpu,
                ModelData& data) {
  LoadResult r = bindModel(asset, description.bindings, description.anchors, shape, data);
  in->message = r.message;
  for (Warning& w : r.warnings) in->warnings.push_back(std::move(w));
  if (r.status != LoadStatus::Ok) return statusOf(r.status);
  if (!in->renderer.upload(data, gpu)) {
    in->message = "the model could not be uploaded to the GPU";
    return kGpuFailed;
  }
  return kOk;
}

/** True when a model with these morph targets looks different in the other shape. */
bool reshapes(const std::vector<std::string>& targets, const Shape& a, const Shape& b) {
  auto weight = [](const Shape& s, const std::string& name) {
    for (const auto& [n, w] : s) {
      if (n == name) return std::optional(w);
    }
    return std::optional<float>();
  };
  return std::any_of(targets.begin(), targets.end(), [&](const std::string& t) { return weight(a, t) != weight(b, t); });
}

/** Works the staged look out completely before anything of the old one is given up. `lost`: the context is, so nothing can be uploaded. */
int commitLook(Instance* in, bool lost) {
  Look next = std::exchange(in->stagedLook, {});
  struct Fresh {
    PartAsset* part;
    GpuModel gpu;
    bool uploaded;
    Part info;
  };
  std::vector<Fresh> fresh;
  std::optional<ModelData> base;
  GpuModel gpu;
  auto giveUp = [&](int status) {
    in->renderer.release(gpu);
    for (Fresh& f : fresh) in->renderer.release(f.gpu);
    return status;
  };
  auto build = [&](const ModelAsset& asset, const std::vector<Binding>& bindings, const std::vector<AnchorSpec>& anchors, ModelData& data,
                   GpuModel& out, bool& uploaded) {
    LoadResult r = bindModel(asset, bindings, anchors, next.shape, data);
    in->message = r.message;
    if (r.status != LoadStatus::Ok) return statusOf(r.status);
    uploaded = in->renderer.upload(data, out);
    if (uploaded || lost) return int(kOk);
    in->message = "the model could not be uploaded to the GPU";
    return int(kGpuFailed);
  };

  if (reshapes(in->targets, in->look.shape, next.shape)) {
    bool uploaded = false;
    const ModelDescription& d = in->session.description();
    if (int status = build(in->model, d.bindings, d.anchors, base.emplace(), gpu, uploaded)) return giveUp(status);
  }
  std::vector<Part> parts;
  for (int handle : next.parts) {
    PartAsset* p = in->part(handle);
    if (!p) return giveUp(kUnknownAsset);
    if (p->info && !reshapes(p->targets, in->look.shape, next.shape)) {
      parts.push_back(*p->info);
      continue;
    }
    fresh.push_back({p, {}, false, {}});
    Fresh& f = fresh.back();
    ModelData data;
    if (int status = build(p->asset, p->description.bindings, {}, data, f.gpu, f.uploaded)) return giveUp(status);
    f.info = makePart(handle, data, p->description, in->session.frame());
    parts.push_back(f.info);
  }

  if (base) {
    std::swap(in->gpu, gpu);
    in->renderer.release(gpu);
    in->session.setShape(*base);
  }
  for (Fresh& f : fresh) {
    in->renderer.release(f.part->gpu);
    f.part->gpu = std::move(f.gpu);
    f.part->uploaded = f.uploaded;
    f.part->info = std::move(f.info);
  }
  if (next.measurements != in->look.measurements) in->session.setMeasurements(next.measurements);
  in->session.setParts(std::move(parts));
  in->session.setColors(next.colors);
  in->keepParts(next.parts);
  in->look = std::move(next);
  return kOk;
}

bool uploadAsset(Instance* in, GpuAsset& a) {
  ModelData data;
  a.uploaded = bindModel(a.asset, {}, {}, {}, data).status == LoadStatus::Ok && in->renderer.upload(data, a.gpu);
  return a.uploaded;
}

const std::vector<std::string>& anchorNames(const Instance* in) {
  return in->session.hasModel() ? in->session.anchorNames() : in->inspection.anchors;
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
  in->inspection = inspectModel(bytes, size, in->pending.bindings, in->pending.anchors);
  free(bytes);
  in->message = in->inspection.result.message;
  in->warnings = std::move(in->inspection.result.warnings);
  return statusOf(in->inspection.result.status);
}

EMSCRIPTEN_KEEPALIVE int ace_inspected_material_count(Instance* in) { return int(in->inspection.materials.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_inspected_material_name(Instance* in, int i) {
  return in->inspection.materials[size_t(i)].c_str();
}
EMSCRIPTEN_KEEPALIVE int ace_inspected_target_count(Instance* in) { return int(in->inspection.targets.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_inspected_target_name(Instance* in, int i) {
  return in->inspection.targets[size_t(i)].c_str();
}
EMSCRIPTEN_KEEPALIVE int ace_inspected_node_count(Instance* in) { return int(in->inspection.nodes.size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_inspected_node_name(Instance* in, int i) { return in->inspection.nodes[size_t(i)].c_str(); }
EMSCRIPTEN_KEEPALIVE float ace_inspected_height(Instance* in) { return in->inspection.height; }

EMSCRIPTEN_KEEPALIVE void ace_destroy(Instance* in) { delete in; }

EMSCRIPTEN_KEEPALIVE float* ace_scratch(Instance* in, int count) {
  in->scratch.assign(size_t(count), 0.0f);
  return in->scratch.data();
}

EMSCRIPTEN_KEEPALIVE void ace_config(Instance* in, float jumpHeight, float tiltDegrees) {
  in->pending = {};
  in->pending.config = {jumpHeight, tiltDegrees};
}

EMSCRIPTEN_KEEPALIVE void ace_measurement(Instance* in, const char* name, float value) {
  in->pending.fit.measurements.push_back({name, value});
}

EMSCRIPTEN_KEEPALIVE void ace_override(Instance* in, const char* key, const float* t) {
  in->pending.fit.overrides.push_back({key, placement(t)});
}

EMSCRIPTEN_KEEPALIVE void ace_bind(Instance* in, int face, const char* node, const char* target) {
  in->pending.bindings.push_back({face, node, target});
}

EMSCRIPTEN_KEEPALIVE void ace_override_blink(Instance* in, int face) { in->pending.overrideBlink |= 1u << face; }

EMSCRIPTEN_KEEPALIVE void ace_anchor(Instance* in, const char* name, const char* node, const float* t) {
  in->pending.anchors.push_back({name, node, {t[0], t[1], t[2]}, glm::quat(t[6], t[3], t[4], t[5])});
}

EMSCRIPTEN_KEEPALIVE int ace_load(Instance* in, uint8_t* bytes, size_t size) {
  in->warnings.clear();
  ModelAsset asset;
  LoadResult parsed = parseModel(own(bytes), size, asset);
  in->message = parsed.message;
  if (parsed.status != LoadStatus::Ok) return statusOf(parsed.status);
  GpuModel gpu;
  ModelData data;
  int status = uploadModel(in, asset, in->pending, {}, gpu, data);
  if (status != kOk) return status;
  in->renderer.release(in->gpu);
  in->gpu = std::move(gpu);
  in->model = std::move(asset);
  // Parts that were loaded for the new model and are not worn yet stay.
  in->dropParts(in->look.parts, true);
  in->look = {};
  in->look.measurements = in->pending.fit.measurements;
  in->targets = data.targets;
  for (Warning& w : in->session.setModel(data, in->pending)) in->warnings.push_back(std::move(w));
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_restore(Instance* in) {
  in->renderer.forget();
  in->gpu = {};
  for (GpuAsset& a : in->assets) a.gpu = {};
  for (PartAsset& p : in->parts) {
    p.gpu = {};
    p.uploaded = false;
  }
  in->session.resetDynamics();
  if (!in->renderer.init()) return kGpuFailed;
  ModelData data;
  in->warnings.clear();
  int status = uploadModel(in, in->model, in->session.description(), in->look.shape, in->gpu, data);
  in->warnings.clear();
  if (status != kOk) return status;
  for (GpuAsset& a : in->assets) {
    if (!uploadAsset(in, a)) return kGpuFailed;
  }
  for (int handle : in->look.parts) {
    PartAsset& p = *in->part(handle);
    ModelData part;
    ModelDescription description;
    description.bindings = p.description.bindings;
    status = uploadModel(in, p.asset, description, in->look.shape, p.gpu, part);
    in->warnings.clear();
    if (status != kOk) return status;
    p.uploaded = true;
  }
  return kOk;
}

EMSCRIPTEN_KEEPALIVE int ace_asset_load(Instance* in, uint8_t* bytes, size_t size, const char* key, const char* anchor,
                                        int follow, const float* t, const char* measurement, int held) {
  in->message.clear();
  ModelAsset asset;
  ModelData data;
  LoadResult r = loadAccessory(own(bytes), size, asset, data);
  if (r.status != LoadStatus::Ok) {
    in->message = r.message;
    return -statusOf(r.status);
  }
  AssetDefaults defaults{anchor, placement(t), FollowMode(follow), key};
  if (t[10] != 0.0f) defaults.fit = Fit{measurement, t[11], t[12], t[13], t[14]};
  int handle = in->session.addAsset(std::move(defaults), data, held != 0);
  if (!handle) {
    in->message = "more than 32 assets are alive";
    return -kLimitExceeded;
  }
  GpuAsset a{handle, std::move(asset), {}, false};
  a.uploaded = in->renderer.upload(data, a.gpu);
  in->assets.push_back(std::move(a));
  return handle;
}

EMSCRIPTEN_KEEPALIVE void ace_asset_cover(Instance* in, int handle, const char* place) { in->session.addCover(handle, place); }

EMSCRIPTEN_KEEPALIVE void ace_part_begin(Instance* in) { in->pendingPart = {}; }

EMSCRIPTEN_KEEPALIVE void ace_part_bind(Instance* in, int face, const char* node, const char* target) {
  in->pendingPart.bindings.push_back({face, node, target});
}

EMSCRIPTEN_KEEPALIVE void ace_part_cover(Instance* in, const char* place, const char* node, int show) {
  std::vector<Cover>& under = in->pendingPart.under;
  if (under.empty() || under.back().place != place) under.push_back({place, {}, {}});
  (show ? under.back().show : under.back().hide).push_back(node);
}

/** Checks a part and keeps its bytes. Returns the handle, or minus the status. The next commit drops it when it is not in it. */
EMSCRIPTEN_KEEPALIVE int ace_part_load(Instance* in, uint8_t* bytes, size_t size) {
  std::shared_ptr<const uint8_t> file = own(bytes);
  ModelAsset asset;
  ModelData data;
  LoadResult r = size > kMaxAssetBytes ? LoadResult{LoadStatus::UnsupportedModel, "part is larger than 64 MB", {}}
                                       : parseModel(std::move(file), size, asset);
  if (r.status == LoadStatus::Ok) r = bindModel(asset, in->pendingPart.bindings, {}, {}, data);
  in->message = r.message;
  for (Warning& w : r.warnings) in->warnings.push_back(std::move(w));
  int status = statusOf(r.status);
  if (status == kOk && in->parts.size() >= kMaxParts) {
    in->message = "more than 32 parts are loaded";
    status = kLimitExceeded;
  }
  if (status != kOk) return -status;
  in->parts.push_back({in->nextPart++, std::move(asset), std::move(in->pendingPart), std::move(data.targets), {}, false, {}});
  in->pendingPart = {};
  return in->parts.back().handle;
}

/** The look is staged part by part and then shown at once by ace_look_commit. What is not staged is not in it. */
EMSCRIPTEN_KEEPALIVE void ace_look_begin(Instance* in) { in->stagedLook = {}; }
EMSCRIPTEN_KEEPALIVE void ace_look_part(Instance* in, int handle) { in->stagedLook.parts.push_back(handle); }
EMSCRIPTEN_KEEPALIVE void ace_look_shape(Instance* in, const char* target, float weight) {
  in->stagedLook.shape.push_back({target, weight});
}
EMSCRIPTEN_KEEPALIVE void ace_look_color(Instance* in, const char* material, const float* t) {
  NamedColor c{material, std::nullopt, std::nullopt};
  if (t[0] >= 0.0f) c.color = glm::vec3(t[0], t[1], t[2]);
  if (t[3] >= 0.0f) c.opacity = t[3];
  in->stagedLook.colors.push_back(std::move(c));
}
EMSCRIPTEN_KEEPALIVE void ace_look_measurement(Instance* in, const char* name, float value) {
  in->stagedLook.measurements.push_back({name, value});
}
EMSCRIPTEN_KEEPALIVE int ace_look_commit(Instance* in, int lost) { return commitLook(in, lost != 0); }

EMSCRIPTEN_KEEPALIVE float ace_compatibility(Instance* in, int handle, int* status) {
  CompatibilityResult r = in->session.compatibility(handle);
  *status = int(r.status);
  return r.scale;
}

EMSCRIPTEN_KEEPALIVE int ace_has_measurement(Instance* in, const char* name) { return in->session.hasMeasurement(name); }

EMSCRIPTEN_KEEPALIVE int ace_asset_material_count(Instance* in, int handle) {
  const std::vector<std::string>* names = in->session.assetMaterials(handle);
  return names ? int(names->size()) : 0;
}

EMSCRIPTEN_KEEPALIVE const char* ace_asset_material_name(Instance* in, int handle, int i) {
  return (*in->session.assetMaterials(handle))[size_t(i)].c_str();
}

EMSCRIPTEN_KEEPALIVE int ace_asset_uploaded(Instance* in, int handle) {
  GpuAsset* a = in->asset(handle);
  return a && a->uploaded;
}

EMSCRIPTEN_KEEPALIVE void ace_asset_hold(Instance* in, int handle, int held) { in->session.holdAsset(handle, held != 0); }

EMSCRIPTEN_KEEPALIVE void ace_asset_drop_leaving(Instance* in, int handle) { in->session.dropLeaving(handle); }

EMSCRIPTEN_KEEPALIVE int ace_asset_alive(Instance* in, int handle) { return in->session.assetAlive(handle); }

EMSCRIPTEN_KEEPALIVE int ace_attach(Instance* in, int id, int asset, const char* anchor, const char* slot, int follow,
                                    int visible, int transition, const float* t) {
  AttachSpec spec{asset, anchor, slot, placement(t), FollowMode(follow), visible != 0, Transition(transition),
                  materialsFrom(t + 21), dynamicsFrom(t + 10)};
  switch (in->session.attach(id, spec)) {
    case AttachStatus::Ok: return kOk;
    case AttachStatus::UnknownAnchor: return kUnknownAnchor;
    case AttachStatus::UnknownAsset: return kUnknownAsset;
    case AttachStatus::LimitExceeded: return kLimitExceeded;
  }
  return kLimitExceeded;
}

EMSCRIPTEN_KEEPALIVE int ace_detach(Instance* in, int id) { return in->session.detach(id); }

EMSCRIPTEN_KEEPALIVE int ace_set_materials(Instance* in, int id, const float* t) {
  return in->session.setMaterials(id, materialsFrom(t));
}

EMSCRIPTEN_KEEPALIVE int ace_set_visible(Instance* in, int id, int visible) { return in->session.setVisible(id, visible != 0); }

EMSCRIPTEN_KEEPALIVE int ace_set_transform(Instance* in, int id, int mask, const float* t) {
  Placement p = placement(t);
  return in->session.setTransform(id, mask & 1 ? std::optional(p.position) : std::nullopt,
                                  mask & 2 ? std::optional(p.rotation) : std::nullopt,
                                  mask & 4 ? std::optional(p.scale) : std::nullopt);
}

EMSCRIPTEN_KEEPALIVE int ace_attachment_shown(Instance* in, int id) { return in->session.shown(id); }
EMSCRIPTEN_KEEPALIVE int ace_anchor_count(Instance* in) { return int(anchorNames(in).size()); }
EMSCRIPTEN_KEEPALIVE const char* ace_anchor_name(Instance* in, int i) { return anchorNames(in)[size_t(i)].c_str(); }

EMSCRIPTEN_KEEPALIVE void ace_behavior_slot(Instance* in, const char* slot, int asset, const char* anchor, int follow,
                                           int transition, const float* t) {
  in->stagedSlots.push_back(
      {slot, asset, anchor, placement(t), FollowMode(follow), Transition(transition), materialsFrom(t + 21),
       dynamicsFrom(t + 10)});
}

EMSCRIPTEN_KEEPALIVE int ace_behavior_set(Instance* in, int activity, const float* data, int count) {
  BehaviorDefinition d;
  std::vector<SlotAsset> slots = std::exchange(in->stagedSlots, {});
  if (!decodeBehavior(data, size_t(count), d)) return kInvalidConfig;
  d.accessories = std::move(slots);
  return in->session.setBehavior(Activity(activity), std::move(d)) ? kOk : kInvalidConfig;
}

EMSCRIPTEN_KEEPALIVE void ace_behavior_reset(Instance* in, int activity) { in->session.resetBehavior(Activity(activity)); }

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

EMSCRIPTEN_KEEPALIVE void ace_set_activity(Instance* in, int activity) { in->session.setActivity(Activity(activity)); }

EMSCRIPTEN_KEEPALIVE int ace_play(Instance* in, int motion, float speed, float intensity) {
  return int(in->session.play(Motion(motion), speed, intensity));
}

EMSCRIPTEN_KEEPALIVE int ace_set_expression(Instance* in, int face, float weight) {
  std::optional<float> w = std::isnan(weight) ? std::nullopt : std::optional<float>(weight);
  return in->session.setExpression(face, w);
}

EMSCRIPTEN_KEEPALIVE int ace_motion_channels(int motion) { return motionDef(Motion(motion)).channels; }
EMSCRIPTEN_KEEPALIVE int ace_motion_required(int motion) { return motionDef(Motion(motion)).required; }
EMSCRIPTEN_KEEPALIVE float ace_motion_duration(int motion) { return motionDef(Motion(motion)).duration; }

EMSCRIPTEN_KEEPALIVE void ace_set_profile(Instance* in, float speed, float intensity, float idle, float blink) {
  in->session.setProfile({speed, intensity, idle, blink});
}

EMSCRIPTEN_KEEPALIVE int ace_interact(Instance* in, const float* data, int count) {
  std::optional<Group> group;
  if (!decodeGroup(data, size_t(count), group)) return -1;
  return in->session.interact(group) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE void ace_pointer(Instance* in, float yaw, float pitch) { in->session.setPointer(yaw, pitch); }
EMSCRIPTEN_KEEPALIVE int ace_supports(Instance* in, int motion) { return in->session.supports(Motion(motion)); }
EMSCRIPTEN_KEEPALIVE int ace_supports_expression(Instance* in, int face) { return in->session.supportsExpression(face); }
EMSCRIPTEN_KEEPALIVE void ace_stop(Instance* in) { in->session.stop(); }

EMSCRIPTEN_KEEPALIVE void ace_set_halted(Instance* in, int halted) { in->session.setHalted(halted != 0); }

EMSCRIPTEN_KEEPALIVE void ace_set_reduced_motion(Instance* in, int reduced) { in->session.setReducedMotion(reduced != 0); }

EMSCRIPTEN_KEEPALIVE void ace_update(Instance* in, float dt) { in->session.tick(dt); }

EMSCRIPTEN_KEEPALIVE void ace_view(Instance* in, float yaw, float pitch, float zoom) {
  in->orbit = glm::rotate(glm::mat4(1.0f), pitch, {1, 0, 0}) * glm::rotate(glm::mat4(1.0f), yaw, {0, 1, 0});
  in->zoom = zoom;
}

EMSCRIPTEN_KEEPALIVE void ace_render(Instance* in, int width, int height) {
  if (width <= 0 || height <= 0) return;
  const RenderSnapshot frame = in->session.snapshot();
  // The character turns and the light stays, so that its back is lit too.
  const glm::mat4 root = in->orbit * frame.root;
  std::vector<const GpuModel*> meshes{&in->gpu};
  std::vector<DrawItem> items{{0, &in->gpu.looks, root, frame.face, &frame.materials}};
  for (const PartItem& r : frame.parts) {
    PartAsset* p = in->part(r.part);
    if (!p || !p->uploaded) continue;
    items.push_back({int(meshes.size()), &p->gpu.looks, root, frame.face, &r.materials, &r.hidden});
    meshes.push_back(&p->gpu);
  }
  for (const RenderItem& r : frame.items) {
    GpuAsset* a = in->asset(r.asset);
    if (!a || !a->uploaded) continue;
    items.push_back({int(meshes.size()), &a->gpu.looks, in->orbit * r.matrix, nullptr, &r.materials});
    meshes.push_back(&a->gpu);
  }
  Ortho o = framing(frame, float(width) / float(height));
  for (float* edge : {&o.left, &o.right, &o.bottom, &o.top}) *edge /= in->zoom;
  in->renderer.draw(meshes, {makeView({0, 0, width, height}, viewProjection(o, ClipDepth::MinusOneToOne), items)}, height);
}

EMSCRIPTEN_KEEPALIVE int32_t* ace_take_events(Instance* in, int* count) {
  in->events.clear();
  for (const Event& e : in->session.takeEvents()) {
    in->events.push_back(int32_t(e.type));
    in->events.push_back(int32_t(e.motion));
    in->events.push_back(int32_t(e.reason));
  }
  *count = int(in->events.size() / 3);
  return in->events.data();
}

}
