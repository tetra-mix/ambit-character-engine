#pragma once

#include <glm/gtc/quaternion.hpp>
#include <glm/mat4x4.hpp>
#include <optional>
#include <string>
#include <vector>

#include "core/behavior.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"

namespace ace {

inline constexpr size_t kMaxAssets = 32;
inline constexpr size_t kMaxBaseAttachments = 16;

struct Fit {
  std::string measurement;
  float reference = 1.0f;
  float referenceHeight = 1.0f;
  float minScale = 0.5f;
  float maxScale = 2.0f;
};

struct AssetDefaults {
  std::string anchor;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  std::string key;
  std::optional<Fit> fit;
  /** The places it covers, such as the scalp. The parts of a character say what changes there. */
  std::vector<std::string> covers{};
};

struct CharacterFit {
  float height = 1.0f;
  std::vector<std::pair<std::string, float>> measurements;
  std::vector<std::pair<std::string, Placement>> overrides;
};

enum class Compatibility : uint8_t { Compatible, RequiresAdjustment, Incompatible };

struct CompatibilityResult {
  Compatibility status = Compatibility::Compatible;
  float scale = 1.0f;
  bool measurementMissing = false;
};

struct AttachSpec {
  int asset = 0;
  std::string anchor;
  std::string slot;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  bool visible = true;
  Transition transition = Transition::Instant;
  std::vector<MaterialOverride> materials{};
  std::optional<Dynamics> dynamics{};
};

enum class AttachStatus : uint8_t { Ok, UnknownAnchor, UnknownAsset, LimitExceeded };

struct RenderItem {
  int asset;
  glm::mat4 matrix;
  std::vector<MaterialOverride> materials;
};

glm::mat4 attachmentMatrix(const Pose& pose, const Frame& frame, const glm::mat4& anchor, const glm::mat4& local,
                           FollowMode follow);
glm::mat4 placementMatrix(const Placement& p);
float fitScale(const Fit& fit, float height, std::optional<float> measurement);

class AttachmentManager {
 public:
  /** `materials` are the names of the materials. */
  int addAsset(AssetDefaults defaults, glm::vec3 lo, glm::vec3 hi, bool held, std::vector<std::string> materials = {});
  void addCover(int asset, std::string place);
  void setHeld(int asset, bool held);
  bool alive(int asset) const;
  /** The names of the materials, or null when the asset is not alive. */
  const std::vector<std::string>* materialNames(int asset) const;
  /** Ends the leaving transitions that still show the asset. What is attached stays. */
  void dropLeaving(int asset);
  size_t assetCount() const { return assets_.size(); }

  AttachStatus attach(int id, const AttachSpec& spec);
  bool detach(int id);
  void clear();
  bool setVisible(int id, bool visible);
  bool setTransform(int id, const std::optional<glm::vec3>& position, const std::optional<glm::quat>& rotation,
                    const std::optional<glm::vec3>& scale);
  bool setMaterials(int id, std::vector<MaterialOverride> materials);
  bool shown(int id) const;
  /** True once something that covers the place has at least half its size. */
  bool covers(const std::string& place) const;

  void setBehaviorAttachments(const std::vector<SlotAsset>& slots);
  std::vector<std::string> setAnchors(std::vector<Anchor> anchors);
  bool hasAnchor(const std::string& name) const { return anchor(name) != nullptr; }
  std::vector<std::string> anchorNames() const;
  void setCharacter(CharacterFit character);
  void setMeasurements(std::vector<std::pair<std::string, float>> measurements);
  CompatibilityResult compatibility(int asset) const;

  void setClock(bool halted, bool reduced);
  void update(float dt);
  void simulate(const Pose& pose, const Frame& frame, float dt);
  void resetDynamics();
  std::vector<RenderItem> renderItems(const Pose& pose, const Frame& frame) const;
  Extent extent(const Frame& frame, const std::vector<SlotAsset>& behaviorSlots) const;
  std::vector<int> collect(const std::vector<SlotAsset>& behaviorSlots);

 private:
  struct Asset {
    int handle;
    AssetDefaults defaults;
    glm::vec3 lo, hi;
    bool held;
    std::vector<std::string> materials;
  };

  struct Attachment {
    int id;
    AttachSpec spec;
    std::optional<Transition> pending;
  };

  struct Spring {
    bool ready = false;
    float pending = 0.0f;
    glm::vec3 position{0.0f}, velocity{0.0f}, lastPosition{0.0f};
    glm::quat rotation{1, 0, 0, 0}, lastRotation{1, 0, 0, 0};
    glm::vec3 spin{0.0f};
    glm::vec3 offset{0.0f}, turn{0.0f};
  };

  struct Visual {
    bool behavior;
    int id;
    std::string slot;
    int asset;
    std::string anchor;
    Placement transform;
    FollowMode follow;
    Transition kind;
    float t = 0.0f;
    bool leaving = false;
    float from = 1.0f;
    glm::mat4 local{1.0f};
    std::vector<MaterialOverride> materials{};
    std::optional<Dynamics> dynamics{};
    Spring spring{};
  };

  const Asset* asset(int handle) const;
  const glm::mat4* anchor(const std::string& name) const;
  Attachment* find(int id);
  const Attachment* find(int id) const;
  bool hiddenByBehavior(const std::string& slot) const;
  SlotAsset resolved(const SlotAsset& s) const;
  std::optional<float> measurement(const std::string& name) const;
  glm::mat4 localMatrix(const Asset& asset, const glm::mat4& anchor, const Placement& transform) const;
  bool wanted(const Attachment& a) const;
  void leave(Visual& v, Transition kind);
  void enter(Visual& v, Transition kind);
  void sync();
  float scaleOf(const Visual& v) const;
  void step(Visual& v, const glm::mat4& anchorFrame, float dt);

  std::vector<Asset> assets_;
  std::vector<Attachment> attachments_;
  std::vector<SlotAsset> behavior_;
  std::vector<Anchor> anchors_;
  std::vector<Visual> visuals_;
  CharacterFit character_;
  int nextAsset_ = 1;
  bool halted_ = false;
  bool reduced_ = false;
};

}
