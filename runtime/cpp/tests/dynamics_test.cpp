#include <cmath>
#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "attachment/attachment.hpp"
#include "check.hpp"

using namespace ace;

namespace {

struct Rig {
  AttachmentManager m;
  Frame frame;
  Pose pose;

  explicit Rig(std::optional<Dynamics> dynamics, float height = 2.0f) {
    frame.center = {0, 0, 0};
    frame.minY = -height / 2;
    frame.height = height;
    frame.radius = height / 2;
    m.setAnchors({{"head", glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.6f * height, 0))}});
    int asset = m.addAsset({"head", {}, FollowMode::Rigid, "hat", std::nullopt}, glm::vec3(-0.1f), glm::vec3(0.1f), true);
    AttachSpec s;
    s.asset = asset;
    s.anchor = "head";
    s.dynamics = dynamics;
    m.attach(1, s);
  }

  void run(float seconds, float dt, float (*x)(float) = nullptr) {
    for (float t = 0; t < seconds - 1e-6f; t += dt) {
      if (x) pose.translate.x = x(t + dt);
      m.update(dt);
      m.simulate(pose, frame, dt);
    }
  }

  glm::vec3 drawn() const { return glm::vec3(m.renderItems(pose, frame).at(0).matrix[3]); }
  glm::vec3 lag() const { return drawn() - glm::vec3(pose.translate.x, 0.6f, 0); }
};

float wave(float t) { return 0.05f * std::sin(2.0f * glm::pi<float>() * 1.5f * t); }

}

TEST("dynamics are off unless asked for") {
  Rig r(std::nullopt);
  r.run(0.1f, 1.0f / 60);
  r.pose.translate.x = 0.2f;
  r.run(1.0f / 60, 1.0f / 60);
  CHECK_NEAR(glm::length(r.lag()), 0.0, 1e-6);
}

TEST("a sudden move leaves the attachment behind within maxOffset, then it settles") {
  Rig r(Dynamics{});
  r.run(0.1f, 1.0f / 60);
  r.pose.translate.x = 0.2f;
  r.run(1.0f / 60, 1.0f / 60);
  float lag = -r.lag().x;
  CHECK(lag > 0.01f);
  CHECK(lag <= 0.03f + 1e-5f);
  r.run(2.0f, 1.0f / 60);
  CHECK_NEAR(glm::length(r.lag()), 0.0, 1e-4);
}

TEST("the same motion gives the same sway at 30, 60 and 144 frames per second") {
  float results[3];
  int i = 0;
  for (float fps : {30.0f, 60.0f, 144.0f}) {
    Rig r(Dynamics{});
    r.run(0.1f, 1.0f / fps);
    r.run(1.0f, 1.0f / fps, wave);
    results[i++] = r.lag().x;
  }
  CHECK(std::abs(results[1]) > 0.005f);
  CHECK_NEAR(results[0], results[1], 0.002);
  CHECK_NEAR(results[2], results[1], 0.002);
}

TEST("only the chosen axes sway") {
  Dynamics d;
  d.translationAxes = {false, true, true};
  Rig r(d);
  r.run(0.1f, 1.0f / 60);
  r.pose.translate.x = 0.2f;
  r.run(1.0f / 60, 1.0f / 60);
  CHECK_NEAR(r.lag().x, 0.0, 1e-5);
}

TEST("reduced motion and a long pause put the attachment back on its anchor") {
  Rig r(Dynamics{});
  r.run(0.1f, 1.0f / 60);
  r.pose.translate.x = 0.2f;
  r.m.update(0.3f);
  r.m.simulate(r.pose, r.frame, 0.3f);
  CHECK_NEAR(glm::length(r.lag()), 0.0, 1e-6);
  r.m.setClock(false, true);
  r.pose.translate.x = 0.4f;
  r.run(1.0f / 60, 1.0f / 60);
  CHECK_NEAR(glm::length(r.lag()), 0.0, 1e-6);
}

TEST("the drawing extent leaves room for maxOffset") {
  Rig still(std::nullopt), swaying(Dynamics{});
  Extent a = still.m.extent(still.frame, {});
  Extent b = swaying.m.extent(swaying.frame, {});
  CHECK(a.top > 0.6f);
  CHECK_NEAR(b.top - a.top, 0.03, 1e-5);
}

TEST("a sudden turn lags by at most maxAngle and the hat turns about its anchor") {
  Rig r(Dynamics{});
  r.run(0.1f, 1.0f / 60);
  r.pose.rotate = glm::angleAxis(glm::radians(30.0f), glm::vec3(0, 0, 1));
  r.run(1.0f / 60, 1.0f / 60);
  glm::mat4 m = r.m.renderItems(r.pose, r.frame).at(0).matrix;
  glm::vec3 x = glm::normalize(glm::vec3(m[0]));
  float drawn = glm::degrees(std::atan2(x.y, x.x));
  CHECK(drawn < 30.0f - 0.5f);
  CHECK(drawn >= 30.0f - 8.0f - 1e-3f);
  glm::vec3 anchor = glm::vec3(glm::mat4_cast(r.pose.rotate) * glm::vec4(0, 0.6f, 0, 1));
  CHECK_NEAR(glm::length(glm::vec3(m[3]) - anchor), 0.0, 0.031);
}
