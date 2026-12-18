#pragma once

#include <optional>
#include <random>
#include <vector>

#include "motions.hpp"
#include "types.hpp"

namespace ace {

class Controller {
 public:
  explicit Controller(uint64_t seed);

  void setModel(Capabilities caps, MotionConfig config);
  void setActivity(Activity activity);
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
  const MotionConfig& config() const { return config_; }
  std::vector<Event> takeEvents();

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
  };

  struct Blend {
    MotionSample from;
    float remaining[kChannelCount] = {0, 0, 0};
  };

  enum class Timer : uint8_t { Off, WaitingTrack, Counting };

  void clearMotions();
  bool clockRuns() const { return !halted_; }
  bool tryStart(Motion motion, bool autoBlink, Source source, float speed, float intensity, bool mirror);
  void cancelTrack(size_t index, bool snap);
  void cancelWhere(bool (*pred)(const Track&));
  void finishTrack(size_t index);
  void onActivityTrackEnded();
  void startActivityTimer();
  void fireActivityGesture();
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

  Timer activityTimer_ = Timer::Off;
  float activityDue_ = 0.0f;
  std::optional<Motion> lastGesture_;
  bool nextMirror_ = false;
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
