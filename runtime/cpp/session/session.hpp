#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "appearance/appearance.hpp"
#include "attachment/attachment.hpp"
#include "core/controller.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"
#include "session/render_snapshot.hpp"

namespace ace {

inline constexpr size_t kMaxAssetBytes = 64u << 20;

/** What a host says about a model, next to the bytes of the GLB. */
struct ModelDescription {
  /** The names of the expressions the character adds. The first one has the number kFaceCount. */
  std::vector<std::string> expressions;
  /** A bit for each expression that shapes the eyes. The eyelids open as its weight goes up, since morph targets add up. */
  uint32_t overrideBlink = 0;
  std::vector<Binding> bindings;
  std::vector<AnchorSpec> anchors;
  MotionConfig config;
  /** The height is taken from the model. */
  CharacterFit fit;
};

/** The result of checking a model without showing it. */
struct Inspection {
  LoadResult result;
  std::vector<std::string> anchors;
  std::vector<std::string> materials;
  /** The morph targets a Shape can set. */
  std::vector<std::string> targets;
  /** The names of the nodes with a mesh. */
  std::vector<std::string> nodes;
  float height = 0.0f;
};

Inspection inspectModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings,
                        const std::vector<AnchorSpec>& anchors);

/** Parses the GLB of an accessory. The caller uploads the data and then gives it to Session::addAsset. */
LoadResult loadAccessory(const uint8_t* bytes, size_t size, ModelData& out);
/** The same, for a host that keeps the asset to upload it again later. */
LoadResult loadAccessory(std::shared_ptr<const uint8_t> bytes, size_t size, ModelAsset& asset, ModelData& out);

/**
 * One character without its GPU resources: behavior, pose, attachments, the table of assets and the framing.
 *
 * A host changes the model in two steps, so that a failed upload leaves the old model in place: it parses the bytes with
 * loadModel, uploads the result, and then calls setModel. The session never keeps meshes.
 */
class Session {
 public:
  /** `release` is called with the handle of an asset that nothing uses any more. The host frees its GPU resources. */
  explicit Session(uint64_t seed, std::function<void(int)> release = {});
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;

  /** Shows a parsed model. Returns the warnings about anchors that attachments use and the model lacks. */
  std::vector<Warning> setModel(const ModelData& data, ModelDescription description);
  /** Puts the same model in another shape: `data` is what loadModel gives for it. Nothing that is playing stops. */
  void setShape(const ModelData& data);
  /** Replaces those of the description. */
  void setMeasurements(std::vector<std::pair<std::string, float>> measurements);
  /** Replaces all parts. A new model starts without parts, in its own shape and colors. */
  void setParts(std::vector<Part> parts);
  void setColors(std::vector<NamedColor> colors);
  const Frame& frame() const { return frame_; }

  bool hasModel() const { return generation_ > 0; }
  const ModelDescription& description() const { return description_; }
  const std::vector<std::string>& anchorNames() const { return anchorNames_; }
  bool hasMeasurement(const std::string& name) const;

  /** Returns the handle, or 0 when kMaxAssets are alive. */
  int addAsset(AssetDefaults defaults, const ModelData& data, bool held);
  void addCover(int handle, std::string place);
  void holdAsset(int handle, bool held);
  void dropLeaving(int handle);
  bool assetAlive(int handle) const { return attachments_.alive(handle); }
  /** The names of the materials, or null when the asset is not alive. */
  const std::vector<std::string>* assetMaterials(int handle) const { return attachments_.materialNames(handle); }
  CompatibilityResult compatibility(int handle) const { return attachments_.compatibility(handle); }

  AttachStatus attach(int id, const AttachSpec& spec);
  bool detach(int id);
  bool setVisible(int id, bool visible);
  bool setTransform(int id, const std::optional<glm::vec3>& position, const std::optional<glm::quat>& rotation,
                    const std::optional<glm::vec3>& scale);
  bool setMaterials(int id, std::vector<MaterialOverride> materials);
  bool shown(int id) const { return attachments_.shown(id); }
  /** Puts swaying attachments at rest, for when the host could not draw for a while. */
  void resetDynamics() { attachments_.resetDynamics(); }

  /** False when a slot names an asset that is not alive, or there are too many slots. */
  bool setBehavior(Activity activity, BehaviorDefinition definition);
  void resetBehavior(Activity activity);

  void setActivity(Activity activity);
  PlayResult play(Motion motion, float speed, float intensity) { return controller_.play(motion, speed, intensity); }
  /**
   * Holds an expression at a weight, or lets go of it. A standard one goes back to what the motions do, one of the character's
   * own to 0. False when the model does not have it.
   */
  bool setExpression(int face, std::optional<float> weight);
  void setProfile(const Profile& profile) { controller_.setProfile(profile); }
  bool interact(const std::optional<Group>& group) { return controller_.interact(group); }
  void setPointer(float yaw, float pitch) { controller_.setPointer(yaw, pitch); }
  void setFacing(float yaw, float pitch) { controller_.setFacing(yaw, pitch); }
  void stop();
  void setHalted(bool halted);
  void setReducedMotion(bool reduced);
  bool supports(Motion motion) const { return controller_.supports(motion); }
  bool supportsExpression(int face) const { return face >= 0 && face < kMaxExpressions && (expressions_ & (1u << face)); }

  /** Moves the clock on. The host limits the step. */
  void tick(float dt);
  RenderSnapshot snapshot() const;
  /** Hands over the events since the last call. They pile up until then. */
  std::vector<Event> takeEvents() { return controller_.takeEvents(); }

 private:
  struct WornPart {
    Part part;
    std::vector<MaterialOverride> materials;
  };

  void sync();
  void retarget();
  /** After a change of the look. A model that has not moved yet starts in the right size. */
  void reframe();
  void recolor();
  Extent targetExtent() const;

  std::function<void(int)> release_;
  Controller controller_;
  AttachmentManager attachments_;
  Frame frame_;
  ModelDescription description_;
  std::vector<std::string> anchorNames_;
  Capabilities modelCaps_;
  uint32_t modelExpressions_ = 0;
  std::vector<std::string> modelMaterials_;
  Extent shapeExtent_{0.0f, -0.5f};
  std::vector<WornPart> parts_;
  std::vector<NamedColor> colors_;
  std::vector<MaterialOverride> modelColors_;
  uint32_t expressions_ = 0;
  /** Of the character's own expressions. */
  float weights_[kMaxExpressions] = {};
  uint32_t accessoriesVersion_ = 0;
  Extent extent_, extentFrom_, extentTo_;
  float extentT_;
  uint64_t frameNo_ = 0;
  uint64_t generation_ = 0;
  bool moved_ = false;
};

}
