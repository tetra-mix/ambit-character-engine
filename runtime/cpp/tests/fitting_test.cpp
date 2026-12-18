#include <glm/gtc/matrix_transform.hpp>

#include "attachment/attachment.hpp"
#include "check.hpp"

using namespace ace;

namespace {

Frame frameOf(float height) {
  Frame f;
  f.center = {0, 0, 0};
  f.minY = -height / 2;
  f.height = height;
  f.radius = height / 2;
  return f;
}

Fit glassesFit(float unit) { return {"eyeDistance", 0.32f * unit, 1.0f * unit, 0.5f, 2.0f}; }

struct Scene {
  AttachmentManager m;
  Frame frame;
  int asset = 0;

  Scene(float height, std::optional<float> eyes, Fit fit, glm::mat4 face = glm::mat4(1.0f)) : frame(frameOf(height)) {
    CharacterFit c{height, {}, {}};
    if (eyes) c.measurements.push_back({"eyeDistance", *eyes});
    m.setCharacter(c);
    m.setAnchors({{"face", glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.1f * height, 0.4f * height)) * face}});
    AssetDefaults d{"face", {}, FollowMode::Rigid, "glasses", fit};
    asset = m.addAsset(d, glm::vec3(-0.2f), glm::vec3(0.2f), true);
    AttachSpec s;
    s.asset = asset;
    s.anchor = "face";
    s.slot = "eyewear";
    m.attach(1, s);
  }

  glm::mat4 drawn() const { return m.renderItems(Pose{}, frame).at(0).matrix; }
  float width() const { return glm::length(glm::vec3(drawn()[0])); }
};

}

TEST("the same glasses come out at each character's eye distance whatever the GLB units") {
  for (float unit : {1.0f, 1000.0f}) {
    Scene round(1.0f, 0.32f, glassesFit(unit));
    Scene wide(240.0f, 0.5f, glassesFit(unit));
    CHECK_NEAR(round.width() * 0.32f * unit, 0.32, 1e-5);
    CHECK_NEAR(wide.width() * 0.32f * unit, 0.5, 1e-5);
    CHECK_NEAR(wide.m.compatibility(wide.asset).scale, 240 * 0.5 / 0.32 / unit, 1e-2);
  }
}

TEST("the fitted scale is limited relative to the reference character") {
  Scene tiny(1.0f, 0.05f, glassesFit(1));
  CHECK_NEAR(tiny.width(), 0.5, 1e-5);
  Scene huge(10.0f, 3.0f, glassesFit(1));
  CHECK_NEAR(huge.width(), 2.0, 1e-5);
}

TEST("a missing measurement keeps the reference proportion and asks for adjustment") {
  Scene s(240.0f, std::nullopt, glassesFit(1));
  CompatibilityResult r = s.m.compatibility(s.asset);
  CHECK(r.status == Compatibility::RequiresAdjustment);
  CHECK(r.measurementMissing);
  CHECK_NEAR(r.scale, 240, 1e-3);
  CHECK_NEAR(s.width(), 1.0, 1e-5);
}

TEST("a missing anchor is incompatible") {
  Scene s(1.0f, 0.32f, glassesFit(1));
  s.m.setAnchors({{"head", glm::mat4(1.0f)}});
  CHECK(s.m.compatibility(s.asset).status == Compatibility::Incompatible);
}

TEST("a scaled anchor node does not change the fitted size") {
  Scene plain(1.0f, 0.4f, glassesFit(1));
  Scene scaled(1.0f, 0.4f, glassesFit(1), glm::scale(glm::mat4(1.0f), glm::vec3(100.0f)));
  CHECK_NEAR(scaled.width(), plain.width(), 1e-5);
}

TEST("a character override moves the accessory in units of the character height") {
  for (float height : {1.0f, 240.0f}) {
    Scene base(height, 0.32f, glassesFit(1));
    Scene moved(height, 0.32f, glassesFit(1));
    Placement o;
    o.position = {0, 0.02f, 0};
    o.scale = glm::vec3(1.1f);
    CharacterFit c{height, {{"eyeDistance", 0.32f}}, {{"glasses", o}}};
    moved.m.setCharacter(c);
    glm::vec3 shift = glm::vec3(moved.drawn()[3]) - glm::vec3(base.drawn()[3]);
    CHECK_NEAR(shift.y, 0.02, 1e-5);
    CHECK_NEAR(moved.width() / base.width(), 1.1, 1e-5);
  }
}

TEST("an accessory without fit or override is placed exactly as before") {
  AttachmentManager m;
  m.setCharacter({240.0f, {{"eyeDistance", 0.5f}}, {}});
  glm::mat4 face = glm::translate(glm::mat4(1.0f), glm::vec3(0, 20, 90));
  m.setAnchors({{"face", face}});
  Placement t;
  t.position = {0, 0, 10};
  int a = m.addAsset({"face", t, FollowMode::Rigid}, glm::vec3(-1), glm::vec3(1), true);
  AttachSpec s;
  s.asset = a;
  s.anchor = "face";
  s.transform = t;
  m.attach(1, s);
  Frame f = frameOf(240.0f);
  glm::mat4 expected = attachmentMatrix(Pose{}, f, face, placementMatrix(t), FollowMode::Rigid);
  glm::mat4 got = m.renderItems(Pose{}, f).at(0).matrix;
  for (int c = 0; c < 4; c++) CHECK_NEAR(glm::length(glm::vec4(got[c] - expected[c])), 0, 1e-6);
}

TEST("a behavior accessory goes through the same placement as a base one") {
  Scene base(240.0f, 0.5f, glassesFit(1));
  Scene behavior(240.0f, 0.5f, glassesFit(1));
  behavior.m.detach(1);
  behavior.m.update(1.0f);
  SlotAsset s{"eyewear", behavior.asset, "face", {}, FollowMode::Rigid, Transition::Instant};
  behavior.m.setBehaviorAttachments({s});
  glm::mat4 a = base.drawn(), b = behavior.drawn();
  for (int c = 0; c < 4; c++) CHECK_NEAR(glm::length(glm::vec4(a[c] - b[c])), 0, 1e-6);

  s.transform.position = {0, 0, 0.1f};
  behavior.m.setBehaviorAttachments({s});
  CHECK_NEAR(behavior.drawn()[3].z - a[3].z, 0.1 * 375 / 240, 1e-5);
}

TEST("two attachments of one asset keep their own material overrides, and a behavior slot carries its own") {
  Scene s(1.0f, 0.32f, glassesFit(1));
  AttachSpec second;
  second.asset = s.asset;
  second.anchor = "face";
  second.materials = {{0, glm::vec3(1, 0, 0), std::nullopt}};
  s.m.attach(2, second);
  s.m.setMaterials(1, {{1, std::nullopt, 0.4f}});
  using Overrides = std::vector<MaterialOverride>;
  const Overrides first{{1, std::nullopt, 0.4f}}, red{{0, glm::vec3(1, 0, 0), std::nullopt}};
  const Overrides blue{{0, glm::vec3(0, 0, 1), 1.0f}};
  std::vector<RenderItem> items = s.m.renderItems(Pose{}, s.frame);
  CHECK(items.size() == 2);
  CHECK(*items[0].materials == first);
  CHECK(*items[1].materials == red);
  s.m.setBehaviorAttachments({{"eyewear", s.asset, "", {}, FollowMode::Rigid, Transition::Instant,
                               blue}});
  items = s.m.renderItems(Pose{}, s.frame);
  bool found = false;
  for (const RenderItem& r : items) found = found || *r.materials == blue;
  CHECK(found);
}
