#include <cmath>
#include <cstring>
#include <limits>

#include "api/ambit.h"
#include "check.hpp"
#include "scenario.hpp"

using namespace ace;

static_assert(AMBIT_ACTIVITY_NONE == int(Activity::None));
static_assert(AMBIT_ACTIVITY_WORKING == int(Activity::Working));
static_assert(AMBIT_ACTIVITY_SEARCHING == int(Activity::Searching));
static_assert(AMBIT_ACTIVITY_CREATING == int(Activity::Creating));
static_assert(AMBIT_ACTIVITY_PAYMENT == int(Activity::Payment));
static_assert(AMBIT_ACTIVITY_THINKING == int(Activity::Thinking));
static_assert(AMBIT_ACTIVITY_NEEDS_INPUT == int(Activity::NeedsInput));
static_assert(AMBIT_ACTIVITY_READY == int(Activity::Ready));
static_assert(AMBIT_ACTIVITY_PAUSED == int(Activity::Paused));
static_assert(AMBIT_ACTIVITY_ERROR == int(Activity::Error));
static_assert(AMBIT_ACTIVITY_THROTTLED == int(Activity::Throttled));
static_assert(AMBIT_MOTION_BREATHE == int(Motion::Breathe));
static_assert(AMBIT_MOTION_FLOAT == int(Motion::Float));
static_assert(AMBIT_MOTION_DOUBLE_BLINK == int(Motion::DoubleBlink));
static_assert(AMBIT_MOTION_EYES_CLOSED == int(Motion::EyesClosed));
static_assert(AMBIT_MOTION_WINK == int(Motion::Wink));
static_assert(AMBIT_MOTION_LOOK_AROUND == int(Motion::LookAround));
static_assert(AMBIT_MOTION_CURIOUS_TILT == int(Motion::CuriousTilt));
static_assert(AMBIT_MOTION_SLOW_NOD == int(Motion::SlowNod));
static_assert(AMBIT_MOTION_LITTLE_HOP == int(Motion::LittleHop));
static_assert(AMBIT_MOTION_SQUISH_AND_STRETCH == int(Motion::SquishAndStretch));
static_assert(AMBIT_MOTION_LITTLE_SHIVER == int(Motion::LittleShiver));
static_assert(AMBIT_MOTION_TURN_TO_PROFILE == int(Motion::TurnToProfile));
static_assert(AMBIT_MOTION_ROCK_TO_REST == int(Motion::RockToRest));
static_assert(AMBIT_MOTION_PEEK == int(Motion::Peek));
static_assert(AMBIT_MOTION_LEAN_CLOSER == int(Motion::LeanCloser));
static_assert(AMBIT_MOTION_COME_CLOSER == int(Motion::ComeCloser));
static_assert(AMBIT_MOTION_WATCH_OVERHEAD == int(Motion::WatchOverhead));
static_assert(AMBIT_MOTION_READ_BELOW == int(Motion::ReadBelow));
static_assert(AMBIT_MOTION_EYE_SMILE == int(Motion::EyeSmile));
static_assert(AMBIT_MOTION_SQUINT == int(Motion::Squint));
static_assert(AMBIT_MOTION_SLOW_TO_OPEN == int(Motion::SlowToOpen));
static_assert(AMBIT_MOTION_ONE_EYE_AT_A_TIME == int(Motion::OneEyeAtATime));
static_assert(AMBIT_MOTION_DOUBLE_TAKE == int(Motion::DoubleTake));
static_assert(AMBIT_MOTION_LOOK_UP_AND_NOD == int(Motion::LookUpAndNod));
static_assert(AMBIT_MOTION_CHIN_DIP == int(Motion::ChinDip));
static_assert(AMBIT_MOTION_TAKE_A_BOW == int(Motion::TakeABow));
static_assert(AMBIT_MOTION_PERK_LITTLE_HOP == int(Motion::PerkLittleHop));
static_assert(AMBIT_MOTION_SHIMMY == int(Motion::Shimmy));
static_assert(AMBIT_MOTION_PIROUETTE == int(Motion::Pirouette));
static_assert(AMBIT_MOTION_DRIFT_UP == int(Motion::DriftUp));
static_assert(AMBIT_MOTION_KEY_PRESS == int(Motion::KeyPress));
static_assert(AMBIT_MOTION_LEAN_IN_TO_READ == int(Motion::LeanInToRead));
static_assert(AMBIT_MOTION_MEETING_LISTEN == int(Motion::MeetingListen));
static_assert(AMBIT_MOTION_THINKING_INSPECTING == int(Motion::ThinkingInspecting));
static_assert(AMBIT_MOTION_THINKING_CONSIDERING_TWO_OPTIONS == int(Motion::ThinkingConsideringTwoOptions));
static_assert(AMBIT_MOTION_THINKING_DISAGREEING == int(Motion::ThinkingDisagreeing));
static_assert(AMBIT_MOTION_RAISE_A_BROW == int(Motion::RaiseABrow));
static_assert(AMBIT_MOTION_WAVE == int(Motion::Wave));
static_assert(AMBIT_MOTION_BACKFLIP == int(Motion::Backflip));
static_assert(AMBIT_MOTION_BARREL_ROLL == int(Motion::BarrelRoll));
static_assert(AMBIT_MOTION_TRACE_A_TRIANGLE == int(Motion::TraceATriangle));
static_assert(AMBIT_MOTION_LOW_SWEEP == int(Motion::LowSweep));
static_assert(AMBIT_MOTION_BANK_AT_THE_EDGE == int(Motion::BankAtTheEdge));
static_assert(AMBIT_MOTION_UNFOLD == int(Motion::Unfold));
static_assert(AMBIT_MOTION_BLOSSIE_LOOK_AROUND == int(Motion::BlossieLookAround));
static_assert(AMBIT_MOTION_STUDY_FIND_THE_MIDDLE == int(Motion::StudyFindTheMiddle));
static_assert(AMBIT_MOTION_STUDY_FACTOR_DOWN == int(Motion::StudyFactorDown));
static_assert(AMBIT_MOTION_STUDY_ODD_ONE_LEFT == int(Motion::StudyOddOneLeft));
static_assert(AMBIT_MOTION_WORK_COUNT_THROUGH == int(Motion::WorkCountThrough));
static_assert(AMBIT_MOTION_WORK_PROOF_TWO_COLUMNS == int(Motion::WorkProofTwoColumns));
static_assert(AMBIT_MOTION_WORK_WORK_THE_ERASER == int(Motion::WorkWorkTheEraser));
static_assert(AMBIT_MOTION_WORK_UNDERLINE == int(Motion::WorkUnderline));
static_assert(AMBIT_MOTION_PULSE_TWO_TICKS_AND_A_HOLD == int(Motion::PulseTwoTicksAndAHold));
static_assert(AMBIT_MOTION_BUSY_TWO_LANE_DASH == int(Motion::BusyTwoLaneDash));
static_assert(AMBIT_MOTION_BUSY_AUGER_WALK == int(Motion::BusyAugerWalk));

namespace {

const scenario::Files& files() {
  static scenario::Files f(ACE_REPO_ROOT);
  return f;
}

ambit_str str(const char* s) { return {s, std::strlen(s)}; }

/** The same boy as scenario::boyDescription, as a host in C would describe it. */
struct Desc {
  std::vector<ambit_binding> bindings{{0, str("Eye.L"), str("Blink")}, {0, str("Glint.L"), str("Blink")},
                                      {1, str("Eye.R"), str("Blink")}, {1, str("Glint.R"), str("Blink")}};
  std::vector<ambit_anchor> anchors{{str("head"), str("Head"), {0, 449.4311f, 9.3837f}, {0, 0, 0, 1}},
                                    {str("face"), str("Head"), {0, -175.9449f, 487.4598f}, {0, 0, 0, 2}}};
  float jump = 0.15f, tilt = 16.0f;

  ambit_model_desc get() const {
    return {sizeof(ambit_model_desc), jump, tilt, bindings.data(), bindings.size(), anchors.data(), anchors.size()};
  }
};

struct Host {
  ambit_instance* in = nullptr;

  explicit Host(uint64_t seed = 1, bool model = true) {
    ambit_options o{sizeof o, AMBIT_ABI_VERSION, seed};
    CHECK(ambit_create(&o, &in) == AMBIT_OK && in);
    if (model) CHECK(load(files().boy, files().boy.size(), Desc()) == AMBIT_OK);
  }
  ~Host() { ambit_destroy(&in); }
  Host(const Host&) = delete;

  ambit_status load(const std::vector<uint8_t>& bytes, size_t size, const Desc& d) {
    const ambit_model_desc desc = d.get();
    return ambit_load_model(in, bytes.data(), size, &desc);
  }
  uint32_t play(uint32_t motion, float speed = 1, float intensity = 1) {
    uint32_t result = 99;
    CHECK(ambit_play(in, motion, speed, intensity, &result) == AMBIT_OK);
    return result;
  }
  ambit_snapshot snapshot() {
    ambit_snapshot s{};
    s.struct_size = sizeof s;
    CHECK(ambit_get_snapshot(in, &s) == AMBIT_OK);
    return s;
  }
  size_t waiting() {
    size_t n = 0;
    CHECK(ambit_read_events(in, nullptr, 0, &n) == AMBIT_OK);
    return n;
  }
  std::vector<ambit_event> read() {
    std::vector<ambit_event> out(waiting());
    size_t n = 0;
    if (!out.empty()) CHECK(ambit_read_events(in, out.data(), out.size(), &n) == AMBIT_OK && n == out.size());
    return out;
  }
  uint64_t dropped() {
    uint64_t n = 0;
    CHECK(ambit_get_event_stats(in, &n) == AMBIT_OK);
    return n;
  }
  std::string error() {
    size_t n = 0;
    CHECK(ambit_get_error(in, nullptr, 0, &n) == AMBIT_OK);
    std::string out(n, '?');
    CHECK(ambit_get_error(in, out.data(), n, &n) == AMBIT_OK && out.back() == 0);
    out.pop_back();
    return out;
  }
};

bool same(const ambit_snapshot& a, const ambit_snapshot& b) {
  return std::equal(std::begin(a.root_column_major), std::end(a.root_column_major), b.root_column_major) &&
         std::equal(std::begin(a.face), std::end(a.face), b.face) && a.extent_top == b.extent_top &&
         a.extent_radius == b.extent_radius && a.jump_height == b.jump_height;
}

const float kNan = std::numeric_limits<float>::quiet_NaN();
const float kInf = std::numeric_limits<float>::infinity();

}

TEST("abi: a character moves exactly as the session does") {
  Host host(5);
  Session session(5);
  ModelDescription d = scenario::boyDescription();
  ModelData data;
  CHECK(loadModel(files().boy.data(), files().boy.size(), d.bindings, data, d.anchors).status == LoadStatus::Ok);
  session.setModel(data, std::move(d));

  int differences = 0;
  size_t events = 0;
  for (int i = 0; i < 3600; i++) {
    if (i % 300 == 0) {
      const uint32_t activity = uint32_t(i / 300 % AMBIT_ACTIVITY_COUNT);
      CHECK(ambit_set_activity(host.in, activity) == AMBIT_OK);
      session.setActivity(Activity(activity));
    }
    if (i % 60 == 30) {
      const uint32_t motion = uint32_t(i / 60 % AMBIT_MOTION_COUNT);
      CHECK(host.play(motion, 1.5f, 0.5f) == uint32_t(session.play(Motion(motion), 1.5f, 0.5f)));
    }
    if (i == 1000 || i == 1100) {
      CHECK(ambit_set_reduced_motion(host.in, i == 1000) == AMBIT_OK);
      session.setReducedMotion(i == 1000);
    }
    CHECK(ambit_tick(host.in, 1.0 / 60.0) == AMBIT_OK);
    session.tick(1.0f / 60.0f);

    const ambit_snapshot got = host.snapshot();
    const RenderSnapshot wanted = session.snapshot();
    for (int k = 0; k < 16; k++) differences += got.root_column_major[k] != wanted.root[k / 4][k % 4];
    for (int f = 0; f < 4; f++) differences += got.face[f] != wanted.face[f];
    differences += got.extent_radius != wanted.extent.radius || got.extent_top != wanted.extent.top ||
                   got.jump_height != wanted.jumpHeight || got.frame_no != uint64_t(i + 1);
    const std::vector<ambit_event> a = host.read();
    const std::vector<Event> b = session.takeEvents();
    differences += a.size() != b.size();
    for (size_t k = 0; k < std::min(a.size(), b.size()); k++) {
      differences += a[k].type != uint32_t(b[k].type) || a[k].motion != uint32_t(b[k].motion);
      if (b[k].type == EventType::End) differences += a[k].reason != uint32_t(b[k].reason);
    }
    events += a.size();
  }
  CHECK(differences == 0);
  CHECK(events > 60);
}

TEST("abi: create checks the version and the size of its options") {
  ambit_instance* in = reinterpret_cast<ambit_instance*>(1);
  CHECK(ambit_create(nullptr, &in) == AMBIT_INVALID_ARGUMENT && !in);
  ambit_options o{sizeof o, AMBIT_ABI_VERSION, 0};
  CHECK(ambit_create(&o, nullptr) == AMBIT_INVALID_ARGUMENT);
  o.abi_version = AMBIT_ABI_VERSION + 1;
  CHECK(ambit_create(&o, &in) == AMBIT_INVALID_ARGUMENT && !in);
  o = {sizeof o - 1, AMBIT_ABI_VERSION, 0};
  CHECK(ambit_create(&o, &in) == AMBIT_INVALID_ARGUMENT && !in);
  o = {0xFFFFFFFFu, AMBIT_ABI_VERSION, 0};
  CHECK(ambit_create(&o, &in) == AMBIT_INVALID_ARGUMENT && !in);
  CHECK(ambit_abi_version() == AMBIT_ABI_VERSION);

  // A newer host may have more fields, as long as it does not use them.
  struct Newer {
    ambit_options old;
    uint64_t extra;
  } newer{{sizeof(Newer), AMBIT_ABI_VERSION, 0}, 0};
  CHECK(ambit_create(&newer.old, &in) == AMBIT_OK && in);
  CHECK(ambit_destroy(&in) == AMBIT_OK && !in);
  newer.extra = 1;
  CHECK(ambit_create(&newer.old, &in) == AMBIT_INVALID_ARGUMENT && !in);

  CHECK(ambit_destroy(&in) == AMBIT_OK);
  CHECK(ambit_destroy(nullptr) == AMBIT_OK);
}

TEST("abi: wrong arguments are refused, explained, and change nothing") {
  Host host;
  CHECK(ambit_tick(host.in, 0.05) == AMBIT_OK);
  const ambit_snapshot before = host.snapshot();
  CHECK(host.error().empty());
  uint32_t result = 7;
  CHECK(ambit_set_activity(host.in, AMBIT_ACTIVITY_COUNT) == AMBIT_INVALID_ARGUMENT);
  CHECK(host.error() == "unknown activity");
  CHECK(ambit_play(host.in, AMBIT_MOTION_COUNT, 1, 1, &result) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_play(host.in, AMBIT_MOTION_WINK, 1, 1, nullptr) == AMBIT_INVALID_ARGUMENT);
  for (float speed : {0.2f, 3.1f, kNan, kInf}) {
    CHECK(ambit_play(host.in, AMBIT_MOTION_WINK, speed, 1, &result) == AMBIT_INVALID_ARGUMENT);
  }
  for (float intensity : {-0.1f, 1.1f, kNan}) {
    CHECK(ambit_play(host.in, AMBIT_MOTION_WINK, 1, intensity, &result) == AMBIT_INVALID_ARGUMENT);
  }
  CHECK(result == 7);
  for (double dt : {-0.1, double(kNan), double(kInf)}) CHECK(ambit_tick(host.in, dt) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_set_halted(host.in, 2) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_set_reduced_motion(host.in, 2) == AMBIT_INVALID_ARGUMENT);
  ambit_snapshot small{};
  small.struct_size = sizeof small - 4;
  CHECK(ambit_get_snapshot(host.in, &small) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_get_snapshot(host.in, nullptr) == AMBIT_INVALID_ARGUMENT);
  size_t n = 0;
  CHECK(ambit_read_events(host.in, nullptr, 3, &n) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_read_events(host.in, nullptr, 0, nullptr) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_get_event_stats(host.in, nullptr) == AMBIT_INVALID_ARGUMENT);

  for (ambit_status s : {ambit_tick(nullptr, 0), ambit_set_activity(nullptr, 0), ambit_get_error(nullptr, nullptr, 0, &n),
                         ambit_get_snapshot(nullptr, &small), ambit_load_model(nullptr, nullptr, 0, nullptr)}) {
    CHECK(s == AMBIT_INVALID_ARGUMENT);
  }
  const ambit_snapshot after = host.snapshot();
  CHECK(same(before, after) && after.frame_no == 1);
}

TEST("abi: asking for the error does not change it, and a short buffer is left alone") {
  Host host;
  CHECK(ambit_set_activity(host.in, 1000) == AMBIT_INVALID_ARGUMENT);
  char out[4] = "abc";
  size_t required = 0;
  CHECK(ambit_get_error(host.in, out, sizeof out, &required) == AMBIT_BUFFER_TOO_SMALL);
  CHECK(required == sizeof "unknown activity" && std::strcmp(out, "abc") == 0);
  CHECK(ambit_get_error(host.in, nullptr, 4, &required) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_get_error(host.in, out, sizeof out, nullptr) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_set_activity(host.in, 1) == AMBIT_OK);
  CHECK(host.error() == "unknown activity");
}

TEST("abi: what needs a model says so, and the rest works without one") {
  Host host(1, false);
  uint32_t result;
  ambit_snapshot s{};
  s.struct_size = sizeof s;
  CHECK(ambit_tick(host.in, 0.01) == AMBIT_INVALID_STATE);
  CHECK(ambit_play(host.in, AMBIT_MOTION_LITTLE_HOP, 1, 1, &result) == AMBIT_INVALID_STATE);
  CHECK(ambit_get_snapshot(host.in, &s) == AMBIT_INVALID_STATE);
  CHECK(host.error() == "no model is loaded");
  CHECK(ambit_set_activity(host.in, AMBIT_ACTIVITY_WORKING) == AMBIT_OK);
  CHECK(ambit_set_halted(host.in, 0) == AMBIT_OK);
  CHECK(host.load(files().boy, files().boy.size(), Desc()) == AMBIT_OK);
  CHECK(host.snapshot().model_generation == 1);
}

TEST("abi: a model that is refused leaves the old one in place") {
  Host host;
  for (int i = 0; i < 20; i++) CHECK(ambit_tick(host.in, 0.05) == AMBIT_OK);
  const ambit_snapshot before = host.snapshot();
  const auto& boy = files().boy;

  CHECK(host.load(boy, boy.size() / 2, Desc()) == AMBIT_INVALID_MODEL);
  CHECK(!host.error().empty());
  CHECK(host.load(boy, 0, Desc()) == AMBIT_INVALID_ARGUMENT);
  CHECK(ambit_load_model(host.in, boy.data(), boy.size(), nullptr) == AMBIT_INVALID_ARGUMENT);

  auto refused = [&](ambit_status status, auto change) {
    Desc d;
    change(d);
    CHECK(host.load(boy, boy.size(), d) == status);
  };
  for (float v : {-0.01f, 0.31f, kNan}) refused(AMBIT_INVALID_CONFIG, [&](Desc& d) { d.jump = v; });
  for (float v : {-1.0f, 31.0f, kNan}) refused(AMBIT_INVALID_CONFIG, [&](Desc& d) { d.tilt = v; });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { d.bindings[0].face = AMBIT_FACE_COUNT; });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { d.bindings[0].node = {nullptr, 0}; });
  refused(AMBIT_INVALID_ARGUMENT, [](Desc& d) { d.bindings[0].node = {nullptr, 5}; });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { d.bindings[0].target = {"a\0b", 3}; });
  const std::string longName(AMBIT_MAX_NAME_BYTES + 1, 'x');
  refused(AMBIT_INVALID_CONFIG, [&](Desc& d) { d.anchors[0].name = {longName.data(), longName.size()}; });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { d.anchors[1].name = str("head"); });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { d.anchors[1].position[2] = kInf; });
  refused(AMBIT_INVALID_CONFIG, [](Desc& d) { std::fill_n(d.anchors[1].rotation_xyzw, 4, 0.0f); });
  refused(AMBIT_LIMIT_EXCEEDED, [](Desc& d) { d.anchors.resize(AMBIT_MAX_ANCHORS + 1, d.anchors[0]); });
  refused(AMBIT_LIMIT_EXCEEDED, [](Desc& d) { d.bindings.resize(AMBIT_MAX_BINDINGS + 1, d.bindings[0]); });

  ambit_model_desc desc = Desc().get();
  desc.bindings = nullptr;
  CHECK(ambit_load_model(host.in, boy.data(), boy.size(), &desc) == AMBIT_INVALID_ARGUMENT);
  desc.struct_size = 8;
  CHECK(ambit_load_model(host.in, boy.data(), boy.size(), &desc) == AMBIT_INVALID_ARGUMENT);

  const ambit_snapshot after = host.snapshot();
  CHECK(same(before, after) && after.model_generation == 1 && after.frame_no == before.frame_no);

  Desc taller;
  taller.jump = 0.3f;
  CHECK(host.load(boy, boy.size(), taller) == AMBIT_OK);
  CHECK(host.snapshot().model_generation == 2);
  CHECK_NEAR(host.snapshot().jump_height, 0.3, 1e-6);
}

TEST("abi: events are read in order, once, and only when all of them fit") {
  Host host;
  CHECK(host.play(AMBIT_MOTION_LITTLE_HOP) == AMBIT_PLAY_STARTED);
  CHECK(host.play(AMBIT_MOTION_TAKE_A_BOW) == AMBIT_PLAY_STARTED);
  CHECK(host.play(AMBIT_MOTION_RAISE_A_BROW) == AMBIT_PLAY_UNSUPPORTED);
  CHECK(host.waiting() == 3);
  ambit_event out[3] = {{9, 9, 9}, {9, 9, 9}, {9, 9, 9}};
  size_t n = 0;
  CHECK(ambit_read_events(host.in, out, 2, &n) == AMBIT_BUFFER_TOO_SMALL && n == 3 && out[0].type == 9);
  CHECK(ambit_read_events(host.in, out, 3, &n) == AMBIT_OK && n == 3);
  CHECK(out[0].type == AMBIT_EVENT_START && out[0].motion == AMBIT_MOTION_LITTLE_HOP && out[0].reason == 0);
  CHECK(out[1].type == AMBIT_EVENT_END && out[1].motion == AMBIT_MOTION_LITTLE_HOP && out[1].reason == AMBIT_END_CANCELLED);
  CHECK(out[2].type == AMBIT_EVENT_START && out[2].motion == AMBIT_MOTION_TAKE_A_BOW);
  CHECK(ambit_read_events(host.in, out, 3, &n) == AMBIT_OK && n == 0);
  for (int i = 0; i < 60; i++) ambit_tick(host.in, 0.1);
  const std::vector<ambit_event> rest = host.read();
  CHECK(rest.size() == 1 && rest[0].type == AMBIT_EVENT_END && rest[0].reason == AMBIT_END_FINISHED);
}

TEST("abi: a host that never reads keeps the newest 1024 events and learns how many were lost") {
  Host host, other;
  // Each play after the first gives an End and a Start.
  for (int i = 0; i < 1000; i++) host.play(i % 2 ? AMBIT_MOTION_LITTLE_HOP : AMBIT_MOTION_TAKE_A_BOW);
  CHECK(host.waiting() == AMBIT_EVENT_CAPACITY);
  CHECK(host.dropped() == 1999 - AMBIT_EVENT_CAPACITY);
  const std::vector<ambit_event> events = host.read();
  CHECK(events.back().type == AMBIT_EVENT_START && events.back().motion == AMBIT_MOTION_LITTLE_HOP);
  int disorder = 0;
  for (size_t i = 1; i < events.size(); i++) disorder += events[i].type == events[i - 1].type;
  CHECK(disorder == 0);
  CHECK(host.waiting() == 0 && host.dropped() == 1999 - AMBIT_EVENT_CAPACITY);
  CHECK(other.waiting() == 0 && other.dropped() == 0);
}

TEST("abi: two instances share nothing") {
  Host a(1), b(1), c(1);
  for (int i = 0; i < 100; i++) {
    if (i == 10) a.play(AMBIT_MOTION_BACKFLIP);
    if (i == 20) ambit_set_halted(a.in, 1);
    for (ambit_instance* in : {a.in, b.in, c.in}) CHECK(ambit_tick(in, 0.03) == AMBIT_OK);
  }
  CHECK(same(b.snapshot(), c.snapshot()));
  CHECK(!same(a.snapshot(), b.snapshot()));
  CHECK(b.waiting() == 0 && b.error().empty());
}

TEST("abi: a halted clock is not caught up with, and a long step is cut to 0.1 s") {
  Host a(3), b(3);
  a.play(AMBIT_MOTION_TAKE_A_BOW);
  b.play(AMBIT_MOTION_TAKE_A_BOW);
  ambit_tick(a.in, 0.1);
  ambit_tick(b.in, 5.0);
  CHECK(same(a.snapshot(), b.snapshot()));
  ambit_set_halted(a.in, 1);
  uint32_t result;
  CHECK(ambit_play(a.in, AMBIT_MOTION_WINK, 1, 1, &result) == AMBIT_OK && result == AMBIT_PLAY_BLOCKED);
  for (int i = 0; i < 100; i++) ambit_tick(a.in, 0.1);
  ambit_set_halted(a.in, 0);
  ambit_tick(a.in, 0.05);
  ambit_tick(b.in, 0.05);
  CHECK(same(a.snapshot(), b.snapshot()));
}

TEST("abi: a thousand characters come and go") {
  const auto& ball = files().ball;
  ambit_binding blink{AMBIT_FACE_BLINK_LEFT, str("Ball"), str("Blink.L")};
  const ambit_model_desc desc{sizeof desc, 0.15f, 16.0f, &blink, 1, nullptr, 0};
  int failures = 0;
  for (int i = 0; i < 1000; i++) {
    ambit_options o{sizeof o, AMBIT_ABI_VERSION, uint64_t(i)};
    ambit_instance* in = nullptr;
    failures += ambit_create(&o, &in) != AMBIT_OK;
    failures += ambit_load_model(in, ball.data(), ball.size(), &desc) != AMBIT_OK;
    failures += ambit_tick(in, 0.016) != AMBIT_OK;
    failures += ambit_destroy(&in) != AMBIT_OK || in;
  }
  CHECK(failures == 0);
}
