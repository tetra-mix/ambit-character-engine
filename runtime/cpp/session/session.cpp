#include "session.hpp"

#include <algorithm>
#include <utility>

namespace ace {
namespace {

constexpr float kExtentEase = 0.3f;

std::vector<std::string> namesOf(const std::vector<Anchor>& anchors) {
  std::vector<std::string> names;
  for (const Anchor& a : anchors) names.push_back(a.name);
  return names;
}

}

Inspection inspectModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings,
                        const std::vector<AnchorSpec>& anchors) {
  ModelData data;
  Inspection out;
  out.result = loadModel(bytes, size, bindings, data, anchors);
  out.anchors = namesOf(data.anchors);
  out.materials = std::move(data.materials);
  out.targets = std::move(data.targets);
  for (const Primitive& p : data.primitives) out.nodes.push_back(p.node);
  out.height = data.frame.height;
  return out;
}

LoadResult loadAccessory(const uint8_t* bytes, size_t size, ModelData& out) {
  ModelAsset asset;
  return loadAccessory(std::shared_ptr<const uint8_t>(bytes, [](const uint8_t*) {}), size, asset, out);
}

LoadResult loadAccessory(std::shared_ptr<const uint8_t> bytes, size_t size, ModelAsset& asset, ModelData& out) {
  if (size > kMaxAssetBytes) return {LoadStatus::UnsupportedModel, "accessory is larger than 64 MB", {}};
  LoadResult parsed = parseModel(std::move(bytes), size, asset);
  return parsed.status == LoadStatus::Ok ? bindModel(asset, {}, {}, {}, out) : parsed;
}

Session::Session(uint64_t seed, std::function<void(int)> release)
    : release_(std::move(release)), controller_(seed), extentT_(kExtentEase) {}

std::vector<Warning> Session::setModel(const ModelData& data, ModelDescription description) {
  frame_ = data.frame;
  description_ = std::move(description);
  description_.fit.height = data.frame.height;
  controller_.setModel(data.caps, description_.config);
  expressions_ = modelExpressions_ = data.expressions;
  std::fill(std::begin(weights_), std::end(weights_), 0.0f);
  attachments_.setCharacter(description_.fit);
  anchorNames_ = namesOf(data.anchors);
  modelCaps_ = data.caps;
  modelMaterials_ = data.materials;
  shapeExtent_ = {0.0f, -0.5f};
  parts_.clear();
  colors_.clear();
  modelColors_.clear();
  std::vector<Warning> warnings;
  for (const std::string& name : attachments_.setAnchors(data.anchors)) {
    warnings.push_back({WarningCode::AnchorMissing, "anchor " + name + " is not on this model"});
  }
  sync();
  extent_ = extentFrom_ = extentTo_ = targetExtent();
  extentT_ = kExtentEase;
  generation_++;
  moved_ = false;
  return warnings;
}

void Session::setMeasurements(std::vector<std::pair<std::string, float>> measurements) {
  description_.fit.measurements = measurements;
  attachments_.setMeasurements(std::move(measurements));
  reframe();
}

void Session::setShape(const ModelData& data) {
  attachments_.setAnchors(data.anchors);
  shapeExtent_ = extentIn(data, frame_);
  sync();
  reframe();
}

void Session::setParts(std::vector<Part> parts) {
  parts_.clear();
  Capabilities caps = modelCaps_;
  expressions_ = modelExpressions_;
  for (Part& p : parts) {
    for (int f = 0; f < kFaceCount; f++) caps.face[f] = caps.face[f] || p.caps.face[f];
    expressions_ |= p.expressions;
    parts_.push_back({std::move(p), {}});
  }
  controller_.setCapabilities(caps);
  recolor();
  reframe();
}

void Session::reframe() {
  retarget();
  if (moved_) return;
  extent_ = extentFrom_ = extentTo_;
  extentT_ = kExtentEase;
}

void Session::setColors(std::vector<NamedColor> colors) {
  colors_ = std::move(colors);
  recolor();
}

void Session::recolor() {
  modelColors_ = resolveColors(colors_, modelMaterials_);
  for (WornPart& w : parts_) w.materials = resolveColors(colors_, w.part.materials);
}

Extent Session::targetExtent() const {
  Extent e = attachments_.extent(frame_, controller_.behaviorSlots());
  auto include = [&e](const Extent& other) {
    e.radius = std::max(e.radius, other.radius);
    e.top = std::max(e.top, other.top);
  };
  include(shapeExtent_);
  for (const WornPart& w : parts_) include(w.part.extent);
  return e;
}

bool Session::hasMeasurement(const std::string& name) const {
  const auto& m = description_.fit.measurements;
  return std::any_of(m.begin(), m.end(), [&](const auto& entry) { return entry.first == name; });
}

int Session::addAsset(AssetDefaults defaults, const ModelData& data, bool held) {
  return attachments_.addAsset(std::move(defaults), data.frame.lo, data.frame.hi, held, data.materials);
}

void Session::addCover(int handle, std::string place) { attachments_.addCover(handle, std::move(place)); }

void Session::holdAsset(int handle, bool held) {
  attachments_.setHeld(handle, held);
  sync();
}

void Session::dropLeaving(int handle) {
  attachments_.dropLeaving(handle);
  sync();
}

AttachStatus Session::attach(int id, const AttachSpec& spec) {
  AttachStatus status = attachments_.attach(id, spec);
  sync();
  if (status == AttachStatus::Ok) retarget();
  return status;
}

bool Session::detach(int id) {
  bool ok = attachments_.detach(id);
  sync();
  if (ok) retarget();
  return ok;
}

bool Session::setVisible(int id, bool visible) {
  bool ok = attachments_.setVisible(id, visible);
  sync();
  return ok;
}

bool Session::setTransform(int id, const std::optional<glm::vec3>& position, const std::optional<glm::quat>& rotation,
                           const std::optional<glm::vec3>& scale) {
  bool ok = attachments_.setTransform(id, position, rotation, scale);
  if (ok) retarget();
  return ok;
}

bool Session::setMaterials(int id, std::vector<MaterialOverride> materials) {
  return attachments_.setMaterials(id, std::move(materials));
}

bool Session::setBehavior(Activity activity, BehaviorDefinition definition) {
  if (definition.accessories.size() > kMaxBehaviorSlots) return false;
  for (const SlotAsset& s : definition.accessories) {
    if (s.asset != 0 && !attachments_.alive(s.asset)) return false;
  }
  controller_.setBehavior(activity, std::move(definition));
  sync();
  retarget();
  return true;
}

void Session::resetBehavior(Activity activity) {
  controller_.setBehavior(activity, std::nullopt);
  sync();
  retarget();
}

bool Session::setExpression(int face, std::optional<float> weight) {
  if (!supportsExpression(face)) return false;
  if (face < kFaceCount) return controller_.setExpression(face, weight);
  weights_[face] = weight.value_or(0.0f);
  return true;
}

void Session::setActivity(Activity activity) {
  controller_.setActivity(activity);
  sync();
}

void Session::stop() {
  controller_.stop();
  sync();
}

void Session::setHalted(bool halted) {
  controller_.setHalted(halted);
  sync();
}

void Session::setReducedMotion(bool reduced) {
  controller_.setReducedMotion(reduced);
  sync();
}

void Session::tick(float dt) {
  moved_ = true;
  controller_.update(dt);
  attachments_.update(dt);
  sync();
  attachments_.simulate(controller_.pose(), frame_, dt);
  if (extentT_ < kExtentEase) {
    extentT_ = std::min(kExtentEase, extentT_ + dt);
    float a = smoothstep01(extentT_ / kExtentEase);
    extent_.radius = extentFrom_.radius + (extentTo_.radius - extentFrom_.radius) * a;
    extent_.top = extentFrom_.top + (extentTo_.top - extentFrom_.top) * a;
  }
  frameNo_++;
}

RenderSnapshot Session::snapshot() const {
  Pose pose = controller_.pose();
  RenderSnapshot s;
  s.frameNo = frameNo_;
  s.modelGeneration = generation_;
  s.root = rootMatrix(pose, frame_);
  std::copy(std::begin(weights_), std::end(weights_), s.face);
  std::copy(std::begin(pose.face), std::end(pose.face), s.face);
  float eyes = 0.0f;
  for (int f = kFaceCount; f < kMaxExpressions; f++) {
    if (description_.overrideBlink & expressions_ & (1u << f)) eyes += weights_[f];
  }
  for (int f = 0; f < 2; f++) s.face[f] *= 1.0f - std::min(eyes, 1.0f);
  s.materials = modelColors_;
  for (const WornPart& w : parts_) {
    s.parts.push_back({w.part.id, w.materials,
                       hiddenPrimitives(w.part, [this](const std::string& place) { return attachments_.covers(place); })});
  }
  s.items = attachments_.renderItems(pose, frame_);
  s.extent = extent_;
  s.jumpHeight = controller_.config().jumpHeight;
  return s;
}

/** Brings the attachments in line with the controller, and lets go of what nothing uses any more. */
void Session::sync() {
  attachments_.setClock(controller_.halted(), controller_.reducedMotion());
  if (controller_.accessoriesVersion() != accessoriesVersion_) {
    accessoriesVersion_ = controller_.accessoriesVersion();
    attachments_.setBehaviorAttachments(controller_.behaviorAccessories());
  }
  for (int handle : attachments_.collect(controller_.behaviorSlots())) {
    if (release_) release_(handle);
  }
}

/** Eases the framing towards what is worn now. */
void Session::retarget() {
  Extent target = targetExtent();
  if (controller_.halted()) {
    extent_ = extentFrom_ = extentTo_ = target;
    extentT_ = kExtentEase;
    return;
  }
  extentFrom_ = extent_;
  extentTo_ = target;
  extentT_ = 0.0f;
}

}
