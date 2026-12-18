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

enum class FollowMode : uint8_t { Rigid, Deform };
enum class Transition : uint8_t { Instant, Pop, Scale };

inline constexpr size_t kMaxAssets = 32;
inline constexpr size_t kMaxBaseAttachments = 16;

struct Placement {
  glm::vec3 position{0.0f};
  glm::quat rotation{1.0f, 0.0f, 0.0f, 0.0f};
  glm::vec3 scale{1.0f};
};

struct AssetDefaults {
  std::string anchor;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
};

struct AttachSpec {
  int asset = 0;
  std::string anchor;
  std::string slot;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  bool visible = true;
  Transition transition = Transition::Instant;
};

enum class AttachStatus : uint8_t { Ok, UnknownAnchor, UnknownAsset, LimitExceeded };

struct RenderItem {
  int asset;
  glm::mat4 matrix;
};

glm::mat4 attachmentMatrix(const Pose& pose, const Frame& frame, const glm::mat4& anchor, const Placement& offset,
                           FollowMode follow);

class AttachmentManager {
 public:
  int addAsset(AssetDefaults defaults, glm::vec3 lo, glm::vec3 hi, bool held);
  void setHeld(int asset, bool held);
  bool alive(int asset) const;
  size_t assetCount() const { return assets_.size(); }

  AttachStatus attach(int id, const AttachSpec& spec);
  bool detach(int id);
  void clear();
  bool setVisible(int id, bool visible);
  bool setTransform(int id, const std::optional<glm::vec3>& position, const std::optional<glm::quat>& rotation,
                    const std::optional<glm::vec3>& scale);
  bool shown(int id) const;

  void setBehaviorAttachments(const std::vector<SlotAsset>& slots);
  std::vector<std::string> setAnchors(std::vector<Anchor> anchors);
  bool hasAnchor(const std::string& name) const { return anchor(name) != nullptr; }
  std::vector<std::string> anchorNames() const;

  void setClock(bool halted, bool reduced);
  void update(float dt);
  std::vector<RenderItem> renderItems(const Pose& pose, const Frame& frame) const;
  Extent extent(const Frame& frame, const std::vector<int>& behaviorAssets) const;
  std::vector<int> collect(const std::vector<int>& behaviorAssets);

 private:
  struct Asset {
    int handle;
    AssetDefaults defaults;
    glm::vec3 lo, hi;
    bool held;
  };

  struct Attachment {
    int id;
    AttachSpec spec;
    std::optional<Transition> pending;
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
  };

  const Asset* asset(int handle) const;
  const glm::mat4* anchor(const std::string& name) const;
  Attachment* find(int id);
  const Attachment* find(int id) const;
  bool hiddenByBehavior(const std::string& slot) const;
  bool wanted(const Attachment& a) const;
  void leave(Visual& v, Transition kind);
  void enter(Visual& v, Transition kind);
  void sync();
  float scaleOf(const Visual& v) const;

  std::vector<Asset> assets_;
  std::vector<Attachment> attachments_;
  std::vector<SlotAsset> behavior_;
  std::vector<Anchor> anchors_;
  std::vector<Visual> visuals_;
  int nextAsset_ = 1;
  bool halted_ = false;
  bool reduced_ = false;
};

}
