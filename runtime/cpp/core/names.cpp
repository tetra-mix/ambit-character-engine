#include "names.hpp"

#include <algorithm>
#include <array>

namespace ace {
namespace {

constexpr std::array<std::string_view, kActivityCount> kActivities{{
    "None", "Working", "Searching", "Creating", "Payment", "Thinking", "NeedsInput", "Ready", "Paused", "Error",
    "Throttled",
}};

constexpr std::array<std::string_view, kMotionCount> kMotions{{
    "Breathe", "Float", "DoubleBlink", "EyesClosed", "Wink", "LookAround", "CuriousTilt", "SlowNod", "LittleHop",
    "SquishAndStretch", "LittleShiver", "TurnToProfile", "RockToRest", "Peek", "LeanCloser", "ComeCloser",
    "WatchOverhead", "ReadBelow", "EyeSmile", "Squint", "SlowToOpen", "OneEyeAtATime", "DoubleTake", "LookUpAndNod",
    "ChinDip", "TakeABow", "PerkLittleHop", "Shimmy", "Pirouette", "DriftUp", "KeyPress", "LeanInToRead",
    "MeetingListen", "ThinkingInspecting", "ThinkingConsideringTwoOptions", "ThinkingDisagreeing", "RaiseABrow",
    "Wave", "Backflip", "BarrelRoll", "TraceATriangle", "LowSweep", "BankAtTheEdge", "Unfold", "BlossieLookAround",
    "StudyFindTheMiddle", "StudyFactorDown", "StudyOddOneLeft", "WorkCountThrough", "WorkProofTwoColumns",
    "WorkWorkTheEraser", "WorkUnderline", "PulseTwoTicksAndAHold", "BusyTwoLaneDash", "BusyAugerWalk",
}};

template <class Enum, size_t N>
std::optional<Enum> find(const std::array<std::string_view, N>& names, std::string_view name) {
  auto it = std::find(names.begin(), names.end(), name);
  return it == names.end() ? std::nullopt : std::optional(Enum(it - names.begin()));
}

}

std::optional<Activity> activityNamed(std::string_view name) { return find<Activity>(kActivities, name); }
std::optional<Motion> motionNamed(std::string_view name) { return find<Motion>(kMotions, name); }

}
