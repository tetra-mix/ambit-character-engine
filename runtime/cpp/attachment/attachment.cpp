#include "attachment.hpp"

#include <algorithm>
#include <cmath>
#include <glm/matrix.hpp>
#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "core/motions.hpp"

namespace ace {
namespace {

constexpr float kPopPeak = 1.15f;
constexpr float kPopRise = 0.2f;
constexpr float kPopDuration = 0.35f;
constexpr float kScaleDuration = 0.25f;
constexpr float kLeaveDuration = 0.2f;
constexpr float kDynamicsStep = 1.0f / 240.0f;
constexpr float kDynamicsReset = 0.25f;

glm::mat3 orthonormal(const glm::mat3& m) {
  glm::vec3 x = glm::normalize(m[0]);
  glm::vec3 z = glm::normalize(glm::cross(x, m[1]));
  return glm::mat3(x, glm::cross(z, x), z);
}

glm::vec3 rotationVector(glm::quat q) {
  if (q.w < 0.0f) q = -q;
  glm::vec3 xyz(q.x, q.y, q.z);
  float s = glm::length(xyz);
  if (s < 1e-7f) return 2.0f * xyz;
  return xyz * (2.0f * std::atan2(s, q.w) / s);
}

glm::quat fromRotationVector(const glm::vec3& r) {
  float angle = glm::length(r);
  if (angle < 1e-7f) return glm::normalize(glm::quat(1.0f, 0.5f * r.x, 0.5f * r.y, 0.5f * r.z));
  return glm::angleAxis(angle, r / angle);
}

float anchorScale(const glm::mat4& anchor) {
  float det = std::abs(glm::determinant(glm::mat3(anchor)));
  return det > 1e-12f ? std::cbrt(det) : 1.0f;
}

void addUnique(std::vector<std::string>& list, const std::string& name) {
  if (std::find(list.begin(), list.end(), name) == list.end()) list.push_back(name);
}

}

glm::mat4 placementMatrix(const Placement& p) {
  return glm::translate(glm::mat4(1.0f), p.position) * glm::mat4_cast(p.rotation) * glm::scale(glm::mat4(1.0f), p.scale);
}

float fitScale(const Fit& fit, float height, std::optional<float> measurement) {
  float base = height / fit.referenceHeight;
  if (!measurement) return base;
  float k = *measurement * fit.referenceHeight / fit.reference;
  return base * std::clamp(k, fit.minScale, fit.maxScale);
}

glm::mat4 attachmentMatrix(const Pose& pose, const Frame& frame, const glm::mat4& anchor, const glm::mat4& local,
                           FollowMode follow) {
  const glm::mat4 root = rootMatrix(pose, frame);
  if (follow == FollowMode::Deform) return root * anchor * local;
  const glm::vec3 point = glm::vec3(root * anchor[3]);
  glm::mat4 orientation = anchor;
  orientation[3] = glm::vec4(0, 0, 0, 1);
  return glm::translate(glm::mat4(1.0f), point) * glm::mat4_cast(pose.rotate) *
         glm::scale(glm::mat4(1.0f), glm::vec3(pose.grow / frame.height)) * orientation * local;
}

int AttachmentManager::addAsset(AssetDefaults defaults, glm::vec3 lo, glm::vec3 hi, bool held,
                                std::vector<std::string> materials) {
  if (assets_.size() >= kMaxAssets) return 0;
  int handle = nextAsset_++;
  assets_.push_back({handle, std::move(defaults), lo, hi, held, std::move(materials)});
  return handle;
}

void AttachmentManager::addCover(int handle, std::string place) {
  for (Asset& a : assets_) {
    if (a.handle == handle) a.defaults.covers.push_back(std::move(place));
  }
}

void AttachmentManager::setHeld(int handle, bool held) {
  for (Asset& a : assets_) {
    if (a.handle == handle) a.held = held;
  }
}

bool AttachmentManager::alive(int handle) const { return asset(handle) != nullptr; }

const std::vector<std::string>* AttachmentManager::materialNames(int handle) const {
  const Asset* a = asset(handle);
  return a ? &a->materials : nullptr;
}

const AttachmentManager::Asset* AttachmentManager::asset(int handle) const {
  for (const Asset& a : assets_) {
    if (a.handle == handle) return &a;
  }
  return nullptr;
}

const glm::mat4* AttachmentManager::anchor(const std::string& name) const {
  for (const Anchor& a : anchors_) {
    if (a.name == name) return &a.matrix;
  }
  return nullptr;
}

AttachmentManager::Attachment* AttachmentManager::find(int id) {
  for (Attachment& a : attachments_) {
    if (a.id == id) return &a;
  }
  return nullptr;
}

const AttachmentManager::Attachment* AttachmentManager::find(int id) const {
  return const_cast<AttachmentManager*>(this)->find(id);
}

AttachStatus AttachmentManager::attach(int id, const AttachSpec& spec) {
  if (!alive(spec.asset)) return AttachStatus::UnknownAsset;
  if (!anchor(spec.anchor)) return AttachStatus::UnknownAnchor;
  auto replaced = spec.slot.empty() ? attachments_.end()
                                    : std::find_if(attachments_.begin(), attachments_.end(),
                                                   [&](const Attachment& a) { return a.spec.slot == spec.slot; });
  if (replaced == attachments_.end() && attachments_.size() >= kMaxBaseAttachments) return AttachStatus::LimitExceeded;
  if (replaced != attachments_.end()) {
    for (Visual& v : visuals_) {
      if (!v.behavior && v.id == replaced->id && !v.leaving) leave(v, spec.transition);
    }
    attachments_.erase(replaced);
  }
  attachments_.push_back({id, spec, spec.transition});
  sync();
  return AttachStatus::Ok;
}

bool AttachmentManager::detach(int id) {
  auto it = std::find_if(attachments_.begin(), attachments_.end(), [&](const Attachment& a) { return a.id == id; });
  if (it == attachments_.end()) return false;
  for (Visual& v : visuals_) {
    if (!v.behavior && v.id == id && !v.leaving) leave(v, it->spec.transition);
  }
  attachments_.erase(it);
  sync();
  return true;
}

void AttachmentManager::dropLeaving(int asset) {
  std::erase_if(visuals_, [&](const Visual& v) { return v.leaving && v.asset == asset; });
}

void AttachmentManager::clear() {
  while (!attachments_.empty()) detach(attachments_.front().id);
}

bool AttachmentManager::setVisible(int id, bool visible) {
  Attachment* a = find(id);
  if (!a) return false;
  if (a->spec.visible != visible) a->pending = a->spec.transition;
  a->spec.visible = visible;
  sync();
  return true;
}

bool AttachmentManager::setTransform(int id, const std::optional<glm::vec3>& position,
                                     const std::optional<glm::quat>& rotation, const std::optional<glm::vec3>& scale) {
  Attachment* a = find(id);
  if (!a) return false;
  if (position) a->spec.transform.position = *position;
  if (rotation) a->spec.transform.rotation = glm::normalize(*rotation);
  if (scale) a->spec.transform.scale = *scale;
  sync();
  return true;
}

bool AttachmentManager::setMaterials(int id, std::vector<MaterialOverride> materials) {
  Attachment* a = find(id);
  if (!a) return false;
  a->spec.materials = std::move(materials);
  sync();
  return true;
}

bool AttachmentManager::shown(int id) const {
  return std::any_of(visuals_.begin(), visuals_.end(),
                     [&](const Visual& v) { return !v.behavior && v.id == id && !v.leaving; });
}

bool AttachmentManager::covers(const std::string& place) const {
  return std::any_of(visuals_.begin(), visuals_.end(), [&](const Visual& v) {
    const Asset* a = asset(v.asset);
    if (!a || !anchor(v.anchor) || scaleOf(v) < 0.5f) return false;
    const std::vector<std::string>& names = a->defaults.covers;
    return std::find(names.begin(), names.end(), place) != names.end();
  });
}

void AttachmentManager::setBehaviorAttachments(const std::vector<SlotAsset>& slots) {
  behavior_ = slots;
  sync();
}

SlotAsset AttachmentManager::resolved(const SlotAsset& s) const {
  const Asset* a = asset(s.asset);
  if (!s.anchor.empty() || !a) return s;
  SlotAsset out = s;
  out.anchor = a->defaults.anchor;
  out.transform = a->defaults.transform;
  out.follow = a->defaults.follow;
  return out;
}

std::vector<std::string> AttachmentManager::setAnchors(std::vector<Anchor> anchors) {
  anchors_ = std::move(anchors);
  resetDynamics();
  std::vector<std::string> missing;
  for (const Attachment& a : attachments_) {
    if (!anchor(a.spec.anchor)) addUnique(missing, a.spec.anchor);
  }
  for (const SlotAsset& s : behavior_) {
    SlotAsset r = resolved(s);
    if (s.asset > 0 && !anchor(r.anchor)) addUnique(missing, r.anchor);
  }
  bool halted = halted_;
  halted_ = true;
  sync();
  halted_ = halted;
  return missing;
}

void AttachmentManager::setCharacter(CharacterFit character) {
  character_ = std::move(character);
  sync();
}

void AttachmentManager::setMeasurements(std::vector<std::pair<std::string, float>> measurements) {
  character_.measurements = std::move(measurements);
  sync();
}

std::optional<float> AttachmentManager::measurement(const std::string& name) const {
  for (const auto& [key, value] : character_.measurements) {
    if (key == name) return value;
  }
  return std::nullopt;
}

glm::mat4 AttachmentManager::localMatrix(const Asset& asset, const glm::mat4& anchor, const Placement& transform) const {
  glm::mat4 local = placementMatrix(transform);
  const Fit* fit = asset.defaults.fit ? &*asset.defaults.fit : nullptr;
  const Placement* override = nullptr;
  if (!asset.defaults.key.empty()) {
    for (const auto& [key, p] : character_.overrides) {
      if (key == asset.defaults.key) override = &p;
    }
  }
  if (!fit && !override) return local;
  float a = anchorScale(anchor);
  if (fit) local = glm::scale(glm::mat4(1.0f), glm::vec3(fitScale(*fit, character_.height, measurement(fit->measurement)) / a)) * local;
  if (override) {
    Placement o = *override;
    o.position *= character_.height / a;
    local = placementMatrix(o) * local;
  }
  return local;
}

CompatibilityResult AttachmentManager::compatibility(int handle) const {
  CompatibilityResult r;
  const Asset* a = asset(handle);
  if (!a) return r;
  if (!anchor(a->defaults.anchor)) {
    r.status = Compatibility::Incompatible;
    return r;
  }
  if (!a->defaults.fit) return r;
  std::optional<float> m = measurement(a->defaults.fit->measurement);
  r.measurementMissing = !m;
  if (!m) r.status = Compatibility::RequiresAdjustment;
  r.scale = fitScale(*a->defaults.fit, character_.height, m);
  return r;
}

std::vector<std::string> AttachmentManager::anchorNames() const {
  std::vector<std::string> out;
  for (const Anchor& a : anchors_) out.push_back(a.name);
  return out;
}

void AttachmentManager::setClock(bool halted, bool reduced) {
  halted_ = halted;
  reduced_ = reduced;
}

bool AttachmentManager::hiddenByBehavior(const std::string& slot) const {
  if (slot.empty()) return false;
  return std::any_of(behavior_.begin(), behavior_.end(), [&](const SlotAsset& s) { return s.slot == slot; });
}

bool AttachmentManager::wanted(const Attachment& a) const {
  return a.spec.visible && anchor(a.spec.anchor) && alive(a.spec.asset) && !hiddenByBehavior(a.spec.slot);
}

void AttachmentManager::enter(Visual& v, Transition kind) {
  v.kind = halted_ || reduced_ ? Transition::Instant : kind;
  v.t = 0.0f;
  v.leaving = false;
}

void AttachmentManager::leave(Visual& v, Transition kind) {
  v.from = scaleOf(v);
  v.kind = halted_ || reduced_ ? Transition::Instant : kind;
  v.t = 0.0f;
  v.leaving = true;
}

void AttachmentManager::sync() {
  for (Visual& v : visuals_) {
    if (v.leaving) continue;
    const Attachment* a = v.behavior ? nullptr : find(v.id);
    bool keep = v.behavior ? std::any_of(behavior_.begin(), behavior_.end(),
                                         [&](const SlotAsset& s) { return s.slot == v.slot && s.asset == v.asset; })
                           : a && wanted(*a);
    if (keep) continue;
    Transition kind = a && a->pending ? *a->pending : Transition::Scale;
    leave(v, anchor(v.anchor) ? kind : Transition::Instant);
  }

  auto visualFor = [&](bool behavior, int id, const std::string& slot, int asset) -> Visual* {
    for (Visual& v : visuals_) {
      bool match = behavior ? v.behavior && v.slot == slot && v.asset == asset : !v.behavior && v.id == id;
      if (match) return &v;
    }
    return nullptr;
  };

  for (Attachment& a : attachments_) {
    if (!wanted(a)) continue;
    Visual* v = visualFor(false, a.id, "", 0);
    if (!v) {
      visuals_.push_back({false, a.id, a.spec.slot, a.spec.asset, "", {}, a.spec.follow, Transition::Instant});
      v = &visuals_.back();
      enter(*v, a.pending.value_or(Transition::Scale));
    } else if (v->leaving) {
      enter(*v, a.pending.value_or(Transition::Scale));
    }
    if (v->anchor != a.spec.anchor || !a.spec.dynamics) v->spring = {};
    v->asset = a.spec.asset;
    v->anchor = a.spec.anchor;
    v->transform = a.spec.transform;
    v->follow = a.spec.follow;
    v->materials = a.spec.materials;
    v->dynamics = a.spec.dynamics;
  }
  for (const SlotAsset& slot : behavior_) {
    SlotAsset s = resolved(slot);
    if (!asset(s.asset) || !anchor(s.anchor)) continue;
    Visual* v = visualFor(true, 0, s.slot, s.asset);
    if (!v) {
      visuals_.push_back({true, 0, s.slot, s.asset, s.anchor, s.transform, s.follow, Transition::Instant});
      v = &visuals_.back();
      enter(*v, s.transition);
    } else if (v->leaving) {
      enter(*v, s.transition);
    }
    if (v->anchor != s.anchor || !s.dynamics) v->spring = {};
    v->anchor = s.anchor;
    v->transform = s.transform;
    v->follow = s.follow;
    v->materials = s.materials;
    v->dynamics = s.dynamics;
  }
  for (Visual& v : visuals_) {
    const Asset* asset = this->asset(v.asset);
    const glm::mat4* m = anchor(v.anchor);
    if (asset && m) v.local = localMatrix(*asset, *m, v.transform);
  }
  for (Attachment& a : attachments_) a.pending.reset();
  update(0.0f);
}

float AttachmentManager::scaleOf(const Visual& v) const {
  if (v.leaving) {
    if (v.kind == Transition::Instant) return 0.0f;
    return v.from * (1.0f - smoothstep01(v.t / kLeaveDuration));
  }
  switch (v.kind) {
    case Transition::Instant: return 1.0f;
    case Transition::Scale: return smoothstep01(v.t / kScaleDuration);
    case Transition::Pop:
      if (v.t < kPopRise) return kPopPeak * smoothstep01(v.t / kPopRise);
      return kPopPeak + (1.0f - kPopPeak) * smoothstep01((v.t - kPopRise) / (kPopDuration - kPopRise));
  }
  return 1.0f;
}

void AttachmentManager::update(float dt) {
  for (Visual& v : visuals_) v.t += dt;
  std::erase_if(visuals_, [&](const Visual& v) {
    return v.leaving && (v.kind == Transition::Instant || v.t >= kLeaveDuration || !anchor(v.anchor));
  });
}

void AttachmentManager::resetDynamics() {
  for (Visual& v : visuals_) v.spring = {};
}

void AttachmentManager::simulate(const Pose& pose, const Frame& frame, float dt) {
  if (halted_) return;
  for (Visual& v : visuals_) {
    const glm::mat4* a = anchor(v.anchor);
    if (!v.dynamics || !a) continue;
    step(v, attachmentMatrix(pose, frame, *a, glm::mat4(1.0f), v.follow), dt);
  }
}

void AttachmentManager::step(Visual& v, const glm::mat4& anchorFrame, float dt) {
  Spring& s = v.spring;
  const Dynamics& d = *v.dynamics;
  glm::vec3 target(anchorFrame[3]);
  glm::mat3 axes = orthonormal(glm::mat3(anchorFrame));
  glm::quat facing = glm::quat_cast(axes);
  if (!s.ready || dt > kDynamicsReset || reduced_) {
    s = {};
    s.ready = true;
    s.position = s.lastPosition = target;
    s.rotation = s.lastRotation = facing;
    return;
  }
  s.pending += dt;
  int steps = int(s.pending / kDynamicsStep);
  s.pending -= float(steps) * kDynamicsStep;
  float omega = 2.0f * glm::pi<float>() * d.frequency;
  float k = omega * omega, c = 2.0f * d.dampingRatio * omega;
  for (int i = 1; i <= steps; i++) {
    float f = float(i) / float(steps);
    glm::vec3 p = glm::mix(s.lastPosition, target, f);
    glm::quat q = glm::slerp(s.lastRotation, facing, f);
    s.velocity += (k * (p - s.position) - c * s.velocity) * kDynamicsStep;
    s.position += s.velocity * kDynamicsStep;
    s.spin += (k * rotationVector(q * glm::inverse(s.rotation)) - c * s.spin) * kDynamicsStep;
    s.rotation = glm::normalize(fromRotationVector(s.spin * kDynamicsStep) * s.rotation);
  }
  if (steps > 0) {
    s.lastPosition = target;
    s.lastRotation = facing;
  }
  glm::mat3 toLocal = glm::transpose(axes);
  glm::vec3 offset = glm::vec3(d.translationAxes) * (toLocal * (s.position - target));
  if (glm::length(offset) > d.maxOffset) offset *= d.maxOffset / glm::length(offset);
  glm::vec3 turn = glm::vec3(d.rotationAxes) * (toLocal * rotationVector(s.rotation * glm::inverse(facing)));
  float angle = glm::radians(d.maxAngle);
  if (glm::length(turn) > angle) turn *= angle / glm::length(turn);
  s.position = target + axes * offset;
  s.rotation = glm::normalize(fromRotationVector(axes * turn) * facing);
  s.offset = offset;
  s.turn = turn;
}

std::vector<RenderItem> AttachmentManager::renderItems(const Pose& pose, const Frame& frame) const {
  std::vector<RenderItem> out;
  for (const Visual& v : visuals_) {
    const glm::mat4* a = anchor(v.anchor);
    float s = scaleOf(v);
    if (!a || s <= 0.0f) continue;
    glm::mat4 m = attachmentMatrix(pose, frame, *a, v.local, v.follow) * glm::scale(glm::mat4(1.0f), glm::vec3(s));
    if (v.dynamics && v.spring.ready) {
      glm::mat4 frameOfAnchor = attachmentMatrix(pose, frame, *a, glm::mat4(1.0f), v.follow);
      glm::vec3 pivot(frameOfAnchor[3]);
      glm::mat3 axes = orthonormal(glm::mat3(frameOfAnchor));
      glm::mat4 sway = glm::translate(glm::mat4(1.0f), pivot + axes * v.spring.offset) *
                       glm::mat4_cast(fromRotationVector(axes * v.spring.turn)) * glm::translate(glm::mat4(1.0f), -pivot);
      m = sway * m;
    }
    out.push_back({v.asset, m, v.materials});
  }
  return out;
}

Extent AttachmentManager::extent(const Frame& frame, const std::vector<SlotAsset>& behaviorSlots) const {
  Extent e = characterExtent(frame);
  const Pose rest;
  auto include = [&](const Asset* asset, const std::string& anchorName, const Placement& offset,
                     const std::optional<Dynamics>& dynamics) {
    const glm::mat4* a = anchor(anchorName);
    if (!asset || !a) return;
    float sway = dynamics ? dynamics->maxOffset : 0.0f;
    glm::mat4 m = attachmentMatrix(rest, frame, *a, localMatrix(*asset, *a, offset), FollowMode::Deform);
    for (int c = 0; c < 8; c++) {
      glm::vec3 corner((c & 1) ? asset->hi.x : asset->lo.x, (c & 2) ? asset->hi.y : asset->lo.y,
                       (c & 4) ? asset->hi.z : asset->lo.z);
      glm::vec3 p = glm::vec3(m * glm::vec4(corner, 1.0f));
      e.radius = std::max(e.radius, glm::length(p) + sway);
      e.top = std::max(e.top, p.y + sway);
    }
  };
  for (const Attachment& a : attachments_) include(asset(a.spec.asset), a.spec.anchor, a.spec.transform, a.spec.dynamics);
  for (const SlotAsset& slot : behaviorSlots) {
    SlotAsset s = resolved(slot);
    include(asset(s.asset), s.anchor, s.transform, s.dynamics);
  }
  return e;
}

std::vector<int> AttachmentManager::collect(const std::vector<SlotAsset>& behaviorSlots) {
  std::vector<int> freed;
  std::erase_if(assets_, [&](const Asset& a) {
    bool used = a.held ||
                std::any_of(behaviorSlots.begin(), behaviorSlots.end(), [&](const SlotAsset& s) { return s.asset == a.handle; }) ||
                std::any_of(attachments_.begin(), attachments_.end(),
                            [&](const Attachment& x) { return x.spec.asset == a.handle; }) ||
                std::any_of(visuals_.begin(), visuals_.end(), [&](const Visual& v) { return v.asset == a.handle; }) ||
                std::any_of(behavior_.begin(), behavior_.end(), [&](const SlotAsset& s) { return s.asset == a.handle; });
    if (!used) freed.push_back(a.handle);
    return !used;
  });
  return freed;
}

}
