#pragma once

#include <optional>
#include <random>
#include <vector>

#include "behavior.hpp"
#include "motions.hpp"
#include "types.hpp"

namespace ace {

class Controller {
 public:
  explicit Controller(uint64_t seed);

  void setModel(Capabilities caps, MotionConfig config);
  /** For when a part with a face is exchanged. What is playing goes on. */
  void setCapabilities(Capabilities caps) { caps_ = caps; }
  void setActivity(Activity activity);
  void setBehavior(Activity activity, std::optional<BehaviorDefinition> definition);
  const BehaviorDefinition& behavior(Activity activity) const;
  const std::vector<SlotAsset>& behaviorAccessories() const { return behavior(activity_).accessories; }
  uint32_t accessoriesVersion() const { return accessoriesVersion_; }
  std::vector<SlotAsset> behaviorSlots() const;
  PlayResult play(Motion motion, float speed, float intensity);
  bool interact(const std::optional<Group>& group);
  void setPointer(float yaw, float pitch);
  /**
   * Where the character stands turned to, in degrees. Unlike the pointer it stays during every motion, under reduced motion and
   * after stop(), and motions play relative to it. A change eases in, or takes effect at once before the first update and
   * under reduced motion.
   */
  void setFacing(float yaw, float pitch);
  bool setExpression(int face, std::optional<float> weight);
  void setProfile(const Profile& profile);
  void stop();
  void setHalted(bool halted);
  void setReducedMotion(bool reduced);
  void update(float dt);

  Pose pose() const;
  bool supports(Motion motion) const;
  bool supportsExpression(int face) const { return caps_.face[face]; }
  Activity activity() const { return activity_; }
  bool halted() const { return halted_; }
  bool reducedMotion() const { return reduced_; }
  const MotionConfig& config() const { return config_; }
  const Profile& profile() const { return profile_; }
  std::vector<Event> takeEvents();
  uint32_t activityStarts() const { return activityStarts_; }
  Motion lastActivityStart() const { return lastActivityStart_; }

 private:
  struct Track {
    Motion motion;
    bool autoBlink;
    Source source;
    ChannelMask channels;
    float t;
    float speed;
    float intensity;
    bool mirror;
    uint32_t run;
  };

  struct Blend {
    MotionSample from;
    float remaining[kChannelCount] = {0, 0, 0, 0, 0};
  };

  struct GroupRun {
    std::optional<Group> group;
    size_t next = 0;
    int live = 0;
    bool started = false;
    bool pending = false;
    uint32_t run = 0;
  };

  enum class Timer : uint8_t { Off, WaitingTrack, Counting };
  enum class Phase : uint8_t { Exit, Enter, Idle };

  void clearMotions();
  bool clockRuns() const { return !halted_; }
  bool tryStart(Motion motion, bool autoBlink, Source source, float speed, float intensity, bool mirror, uint32_t run);
  void cancelTrack(size_t index, bool snap);
  void cancelWhere(bool (*pred)(const Track&));
  void finishTrack(size_t index);
  void trackEnded(const Track& track);
  bool allowed(Motion motion) const;
  void enterActivity(Activity activity, bool playExit);
  void reloadBehavior();
  void applyBehaviorState();
  void beginGroup(Phase phase, const std::optional<Group>& group);
  bool stepGroup(GroupRun& g, Source source);
  void advance();
  void startIdleTimer();
  void fireIdle();
  float nextBlink();
  bool bodyClaimed() const;
  MotionSample channels() const;
  float uniform(float lo, float hi);

  Capabilities caps_;
  MotionConfig config_;
  Profile profile_;
  std::mt19937_64 rng_;
  Activity activity_ = Activity::None;
  bool halted_ = false;
  bool reduced_ = false;

  std::vector<Track> tracks_;
  Blend blend_;
  std::optional<float> lock_[kFaceCount];

  float breathePhase_ = 0.0f;
  float floatPhase_ = 0.0f;
  float amplitude_[2] = {1.0f, 1.0f};
  float tempo_[2] = {1.0f, 1.0f};
  float baseSpeed_[2] = {1.0f, 1.0f};
  float baseIntensity_[2] = {1.0f, 1.0f};

  std::optional<BehaviorDefinition> overrides_[kActivityCount];
  BehaviorDefinition defaults_[kActivityCount];
  uint32_t accessoriesVersion_ = 0;

  Phase phase_ = Phase::Idle;
  GroupRun activityGroup_;
  GroupRun interaction_;
  uint32_t runs_ = 0;
  uint32_t activityStarts_ = 0;
  Motion lastActivityStart_ = Motion::Breathe;

  Timer activityTimer_ = Timer::Off;
  float activityDue_ = 0.0f;
  std::optional<Motion> lastGesture_;
  size_t sequenceIndex_ = 0;
  int alternateCount_ = 0;
  float blinkDue_ = 0.0f;

  struct CurrentMood {
    float eye = 0.0f;
    float pitch = 0.0f;
    float sink = 1.0f;
  };
  CurrentMood mood_;

  float pointerTarget_[2] = {0.0f, 0.0f};
  float pointer_[2] = {0.0f, 0.0f};
  float pointerWeight_ = 1.0f;

  struct Turn {
    float target = 0.0f, angle = 0.0f, speed = 0.0f;
  };
  Turn facing_[2];
  bool updated_ = false;

  std::vector<Event> events_;
};

}
