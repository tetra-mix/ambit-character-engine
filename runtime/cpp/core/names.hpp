#pragma once

#include <optional>
#include <string_view>

#include "core/types.hpp"

namespace ace {

/** The names of the public API, the same as ACTIVITIES and MOTIONS in src/types.ts. */
std::optional<Activity> activityNamed(std::string_view name);
std::optional<Motion> motionNamed(std::string_view name);

}
