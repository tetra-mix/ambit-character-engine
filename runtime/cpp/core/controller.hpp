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
  void setActivity(Activity activity);
  void setBehavior(Activity activity, std::optional<BehaviorDefinition> definition);
  const BehaviorDefinition& behavior(Activity activity) const;
  const std::vector<SlotAsset>& behaviorAccessories() const { return behavior(activity_).accessories; }
  uint32_t accessoriesVersion() const { return accessoriesVersion_; }
  std::vector<int> behaviorAssets() const;
  PlayResult play(Motion motion, float speed, float intensity);
  bool setExpression(int eye, std::optional<float> weight);
  void stop();
  void setHalted(bool halted);
  void setReducedMotion(bool reduced);
  void update(float dt);

  Pose pose() const;
  bool supports(Motion motion) const;
  bool supportsExpression(int eye) const { return caps_.eye[eye]; }
  Activity activity() const { return activity_; }
  bool halted() const { return halted_; }
  bool reducedMotion() const { return reduced_; }
  const MotionConfig& config() const { return config_; }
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
    float remaining[kChannelCount] = {0, 0, 0};
  };

  enum class Timer : uint8_t { Off, WaitingTrack, Counting };
  enum class Phase : uint8_t { Exit, Enter, Idle };

  void clearMotions();
  bool clockRuns() const { return !halted_; }
  bool tryStart(Motion motion, bool autoBlink, Source source, float speed, float intensity, bool mirror);
  void cancelTrack(size_t index, bool snap);
  void cancelWhere(bool (*pred)(const Track&));
  void finishTrack(size_t index);
  void onActivityTrackEnded(const Track& track);
  bool allowed(Motion motion) const;
  void enterActivity(Activity activity, bool playExit);
  void reloadBehavior();
  void applyBehaviorState();
  void beginGroup(Phase phase, const std::optional<Group>& group);
  void advance();
  void startIdleTimer();
  void fireIdle();
  MotionSample channels() const;
  float uniform(float lo, float hi);

  Capabilities caps_;
  MotionConfig config_;
  std::mt19937_64 rng_;
  Activity activity_ = Activity::None;
  bool halted_ = false;
  bool reduced_ = false;

  std::vector<Track> tracks_;
  Blend blend_;
  std::optional<float> lock_[2];

  float breathePhase_ = 0.0f;
  float floatPhase_ = 0.0f;
  float amplitude_[2] = {1.0f, 1.0f};
  float baseSpeed_[2] = {1.0f, 1.0f};
  float baseIntensity_[2] = {1.0f, 1.0f};

  std::optional<BehaviorDefinition> overrides_[kActivityCount];
  BehaviorDefinition defaults_[kActivityCount];
  uint32_t accessoriesVersion_ = 0;

  Phase phase_ = Phase::Idle;
  std::optional<Group> group_;
  size_t groupNext_ = 0;
  int groupLive_ = 0;
  bool groupStarted_ = false;
  bool pendingAdvance_ = false;
  uint32_t run_ = 0;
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

  std::vector<Event> events_;
};

}
