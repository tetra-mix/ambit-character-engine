#include <cmath>
#include <glm/gtc/matrix_transform.hpp>

#include "attachment/attachment.hpp"
#include "check.hpp"

using namespace ace;

namespace {

Frame unitFrame() {
  Frame f;
  f.center = {0, 0, 0};
  f.minY = -0.5f;
  f.height = 1;
  f.radius = 0.5f;
  return f;
}

std::vector<Anchor> headAndFace() {
  return {{"head", glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.5f, 0))},
          {"face", glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.1f, 0.4f))}};
}

AttachmentManager manager() {
  AttachmentManager m;
  m.setAnchors(headAndFace());
  return m;
}

int addAsset(AttachmentManager& m, const std::string& anchor = "face", bool held = true) {
  return m.addAsset({anchor, {}, FollowMode::Rigid}, glm::vec3(-0.1f), glm::vec3(0.1f), held);
}

AttachSpec spec(int asset, const std::string& slot, const std::string& anchor = "face") {
  AttachSpec s;
  s.asset = asset;
  s.slot = slot;
  s.anchor = anchor;
  return s;
}

float columnLength(const glm::mat4& m, int c) { return glm::length(glm::vec3(m[c])); }

}

TEST("rigid follows the squashed anchor without changing its own size") {
  Frame f = unitFrame();
  glm::mat4 head = glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.5f, 0));
  Pose squash;
  squash.scaleY = 0.8f;
  glm::mat4 rigid = attachmentMatrix(squash, f, head, glm::mat4(1.0f), FollowMode::Rigid);
  glm::mat4 deform = attachmentMatrix(squash, f, head, glm::mat4(1.0f), FollowMode::Deform);
  CHECK_NEAR(columnLength(rigid, 0), 1, 1e-5);
  CHECK_NEAR(columnLength(rigid, 1), 1, 1e-5);
  CHECK_NEAR(columnLength(deform, 1), 0.8, 1e-5);
  CHECK_NEAR(columnLength(deform, 0), 1 / std::sqrt(0.8), 1e-5);
  CHECK_NEAR(rigid[3].y, deform[3].y, 1e-6);
  CHECK_NEAR(rigid[3].y, -0.5 + 0.8, 1e-5);

  Pose closer;
  closer.grow = 1.08f;
  CHECK_NEAR(columnLength(attachmentMatrix(closer, f, head, glm::mat4(1.0f), FollowMode::Rigid), 0), 1.08, 1e-5);

  Pose turned;
  turned.rotate = glm::angleAxis(glm::radians(90.0f), glm::vec3(0, 1, 0));
  glm::mat4 r = attachmentMatrix(turned, f, glm::translate(glm::mat4(1.0f), glm::vec3(0, 0, 0.4f)), glm::mat4(1.0f), FollowMode::Rigid);
  CHECK_NEAR(r[3].x, 0.4, 1e-5);
}

TEST("a behavior slot hides the base, keeps changes made meanwhile, and null hides") {
  AttachmentManager m = manager();
  int sunglasses = addAsset(m), round = addAsset(m), black = addAsset(m);
  CHECK(m.attach(1, spec(sunglasses, "eyewear")) == AttachStatus::Ok);
  CHECK(m.shown(1));
  m.setBehaviorAttachments({{"eyewear", round}});
  CHECK(!m.shown(1));
  m.update(1);
  CHECK(m.renderItems({}, unitFrame()).size() == 1);
  CHECK(m.renderItems({}, unitFrame())[0].asset == round);
  CHECK(m.attach(2, spec(black, "eyewear")) == AttachStatus::Ok);
  CHECK(!m.shown(2));
  m.setBehaviorAttachments({});
  m.update(1);
  CHECK(m.shown(2));
  auto items = m.renderItems({}, unitFrame());
  CHECK(items.size() == 1);
  CHECK(items[0].asset == black);
  m.setBehaviorAttachments({{"eyewear", 0}});
  m.update(1);
  CHECK(m.renderItems({}, unitFrame()).empty());
}

TEST("slotless and different-slot attachments stack, and a slot holds one") {
  AttachmentManager m = manager();
  int hat = addAsset(m, "head"), glasses = addAsset(m), badge = addAsset(m);
  CHECK(m.attach(1, spec(hat, "headwear", "head")) == AttachStatus::Ok);
  CHECK(m.attach(2, spec(glasses, "eyewear")) == AttachStatus::Ok);
  CHECK(m.attach(3, spec(badge, "")) == AttachStatus::Ok);
  CHECK(m.attach(4, spec(badge, "")) == AttachStatus::Ok);
  CHECK(m.renderItems({}, unitFrame()).size() == 4);
  CHECK(m.attach(5, spec(glasses, "headwear", "head")) == AttachStatus::Ok);
  m.update(1);
  CHECK(m.renderItems({}, unitFrame()).size() == 4);
  CHECK(!m.detach(1));
  CHECK(m.assetCount() == 3);
}

TEST("an unknown anchor is rejected, and a model swap hides then restores") {
  AttachmentManager m = manager();
  int a = addAsset(m);
  CHECK(m.attach(1, spec(a, "eyewear", "tail")) == AttachStatus::UnknownAnchor);
  CHECK(m.attach(1, spec(a, "eyewear")) == AttachStatus::Ok);
  std::vector<std::string> missing = m.setAnchors({{"head", glm::mat4(1.0f)}});
  CHECK(missing == std::vector<std::string>{"face"});
  CHECK(!m.shown(1));
  CHECK(m.renderItems({}, unitFrame()).empty());
  CHECK(m.setAnchors(headAndFace()).empty());
  CHECK(m.shown(1));
  CHECK(m.renderItems({}, unitFrame()).size() == 1);
}

TEST("pop overshoots, scale grows, and a halted clock makes it instant") {
  AttachmentManager m = manager();
  int a = addAsset(m);
  AttachSpec s = spec(a, "eyewear");
  s.transition = Transition::Pop;
  m.attach(1, s);
  m.update(0.2f);
  CHECK_NEAR(columnLength(m.renderItems({}, unitFrame())[0].matrix, 0), 1.15, 1e-4);
  m.update(0.2f);
  CHECK_NEAR(columnLength(m.renderItems({}, unitFrame())[0].matrix, 0), 1.0, 1e-4);
  m.detach(1);
  m.update(0.1f);
  CHECK_NEAR(columnLength(m.renderItems({}, unitFrame())[0].matrix, 0), 0.5, 1e-4);
  m.update(0.2f);
  CHECK(m.renderItems({}, unitFrame()).empty());

  m.setClock(true, false);
  s.transition = Transition::Scale;
  m.attach(2, s);
  CHECK_NEAR(columnLength(m.renderItems({}, unitFrame())[0].matrix, 0), 1.0, 1e-4);
}

TEST("assets stay alive while anything refers to them") {
  AttachmentManager m = manager();
  int a = addAsset(m, "face", false);
  AttachSpec s = spec(a, "eyewear");
  s.transition = Transition::Scale;
  m.attach(1, s);
  CHECK(m.collect({}).empty());
  m.detach(1);
  CHECK(m.collect({}).empty());
  m.update(0.25f);
  CHECK(m.collect({}) == std::vector<int>{a});
  CHECK(!m.alive(a));

  int b = addAsset(m, "face", false);
  CHECK(m.collect({SlotAsset{"eyewear", b}}).empty());
  CHECK(m.collect({}) == std::vector<int>{b});

  int held = addAsset(m);
  m.attach(2, spec(held, ""));
  m.attach(3, spec(held, ""));
  CHECK(m.assetCount() == 1);
}

TEST("a leaving transition can be ended for one asset, also while the clock is halted") {
  AttachmentManager m = manager();
  int a = addAsset(m), b = addAsset(m, "head"), c = addAsset(m);
  AttachSpec sa = spec(a, "eyewear"), sb = spec(b, "headwear", "head");
  sa.transition = sb.transition = Transition::Pop;
  m.attach(1, sa);
  m.attach(2, sb);
  m.update(1);
  m.detach(1);
  m.detach(2);
  for (int handle : {a, b, c}) m.setHeld(handle, false);
  m.setClock(true, false);
  CHECK(m.collect({}) == std::vector<int>{c});
  m.dropLeaving(a);
  CHECK(m.collect({}) == std::vector<int>{a});
  CHECK(m.alive(b));

  int d = addAsset(m);
  m.attach(3, spec(d, "eyewear"));
  m.setHeld(d, false);
  m.dropLeaving(d);
  CHECK(m.collect({}).empty());
  CHECK(m.shown(3));
}

TEST("base attachments and assets have limits") {
  AttachmentManager m = manager();
  int a = addAsset(m);
  for (int i = 0; i < 16; i++) CHECK(m.attach(i + 1, spec(a, "")) == AttachStatus::Ok);
  CHECK(m.attach(100, spec(a, "")) == AttachStatus::LimitExceeded);
  m.clear();
  for (int i = 1; i < 32; i++) addAsset(m);
  CHECK(m.addAsset({}, glm::vec3(0), glm::vec3(0), true) == 0);
}

TEST("the extent grows to hold a hat and a behavior asset") {
  AttachmentManager m = manager();
  Frame f = unitFrame();
  int hat = m.addAsset({"head", {}, FollowMode::Rigid}, glm::vec3(-0.2f, 0, -0.2f), glm::vec3(0.2f, 0.4f, 0.2f), true);
  CHECK_NEAR(m.extent(f, {}).top, 0.5, 1e-6);
  CHECK_NEAR(m.extent(f, {SlotAsset{"headwear", hat}}).top, 0.9, 1e-5);
  m.attach(1, spec(hat, "headwear", "head"));
  Extent e = m.extent(f, {});
  CHECK_NEAR(e.top, 0.9, 1e-5);
  CHECK(e.radius > 0.9f);
}
