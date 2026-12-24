#include "package/package.hpp"

#include <fstream>

#include "check.hpp"

using namespace ace;
namespace fs = std::filesystem;

namespace {

const fs::path kRoot = ACE_REPO_ROOT;
const fs::path kFixtures = kRoot / "runtime/test/fixtures/packages";

/** A directory with the files of a test, removed at the end. */
struct Directory {
  fs::path path = fs::temp_directory_path() / "ambit-package-test";
  Directory() {
    fs::remove_all(path);
    fs::create_directories(path / "inside");
    write("model.glb", "x");
    write("outside.glb", "x");
  }
  ~Directory() { fs::remove_all(path); }
  void write(const char* name, const std::string& text) const { std::ofstream(path / name, std::ios::binary) << text; }
};

template <class Fn>
std::string refusal(Fn&& fn) {
  try {
    fn();
  } catch (const PackageError& e) {
    return e.what();
  }
  return "";
}

bool has(const std::string& text, const char* part) { return text.find(part) != std::string::npos; }

std::string character(const std::string& more) {
  return R"({"packageVersion": 1, "kind": "character", "id": "a", "model": "./model.glb")" + more + "}";
}
std::string accessory(const std::string& more) {
  return R"({"packageVersion": 2, "kind": "accessory", "id": "a", "model": "./model.glb")" + more + "}";
}

}

TEST("package: Soft Boy is read as the web reads it") {
  const CharacterPackage p = readCharacterPackage(kRoot / "3Dmodels/boy/character.json");
  const ModelDescription& d = p.description;
  CHECK(p.id == "soft-boy" && p.model.filename() == "model.glb");
  CHECK(d.bindings.size() == 4 && d.bindings[0].face == 0 && d.bindings[0].node == "Eye.L" && d.bindings[3].target == "Blink");
  CHECK(d.anchors.size() == 7 && d.config.jumpHeight == 0.15f && d.config.tiltDegrees == 16.0f);
  CHECK(d.fit.measurements.size() == 3 && d.fit.overrides.size() == 2);
  for (const auto& [id, t] : d.fit.overrides) {
    if (id == "hat") CHECK(t.scale == glm::vec3(0.78f) && t.position == glm::vec3(0.0f));
  }
}

TEST("package: an accessory keeps its fit, its slot and its place") {
  const AccessoryPackage p = readAccessoryPackage(kRoot / "3Dmodels/accessories/glasses/accessory.json");
  CHECK(p.id == "glasses" && p.slot == "eyewear" && p.defaults.key == "glasses" && p.defaults.anchor == "face");
  CHECK(p.defaults.transform.position == glm::vec3(0, 0, 10) && p.defaults.follow == FollowMode::Rigid);
  CHECK(p.defaults.fit && p.defaults.fit->reference == 342.0f && p.defaults.fit->maxScale == 2.0f);
}

TEST("package: a config in its own file, and a profile") {
  CHECK(readCharacterPackage(kFixtures / "face/character.json").description.bindings.size() == 4);
  const Profile p = readCharacterPackage(kFixtures / "sphere/character.json").profile;
  CHECK(p.speed == 0.5f && p.idleFrequency == 2.0f && p.blinkFrequency == 1.0f);
}

TEST("package: the bad packages of the web tests are refused here too") {
  // redirect.json is only bad because of its query, which a file does not have, and missing.json names a file that is not there.
  for (const char* name : {"config", "data", "escape", "kind", "remote", "version", "redirect"}) {
    CHECK(refusal([&] { readCharacterPackage(kFixtures / "bad" / (std::string(name) + ".json")); }) != "");
  }
}

TEST("package: what the config and the manifest may hold") {
  Directory dir;
  auto why = [&](const std::string& text, bool worn = false) {
    dir.write("p.json", text);
    return refusal([&] {
      if (worn) readAccessoryPackage(dir.path / "p.json");
      else readCharacterPackage(dir.path / "p.json");
    });
  };
  CHECK(why(character("")) == "");
  CHECK(has(why("{"), "not valid JSON"));
  CHECK(has(why("[]"), "must be an object"));
  CHECK(has(why(character(R"(, "extra": 1)")), "unknown key \"extra\""));
  CHECK(has(why(character(R"(, "config": {"version": 6})")), "config.version"));
  CHECK(why(character(R"(, "config": {"version": 5, "expressions": {"smile": [], "blinkLeft": []}})")) == "");
  CHECK(has(why(character(R"(, "config": {"version": 4, "expressions": {"smile": []}})")), "unknown key"));
  CHECK(has(why(character(R"(, "config": {"version": 5, "expressions": {"big smile": []}})")), "expression name"));
  CHECK(has(why(character(R"(, "config": {"version": 1, "anchors": {}})")), "version 2 or later"));
  CHECK(has(why(character(R"(, "config": {"version": 3, "measurements": {}})")), "version 4"));
  CHECK(has(why(character(R"(, "config": {"version": 2, "expressions": {"browLeft": []}})")), "unknown key"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "motion": {"jumpHeight": 0.31}})")), "jumpHeight"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "anchors": {"a": {}}})")), "needs a node or a position"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "anchors": {"a": {"position": [0, 0]}}})")), "3 numbers"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "anchors": {"a": {"position": [0, 0, 0], "rotation": [0, 0, 0, 0]}}})")),
            "zero length"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "accessoryOverrides": {"hat": {"position": [2, 0, 0]}}})")), "up to 1"));
  CHECK(why(accessory(R"(, "anchor": "head", "dynamics": {"maxAngle": 5, "rotationAxes": [true, false, true]})"), true) == "");
  CHECK(has(why(accessory(R"(, "slot": "a b")"), true), "slot"));
  CHECK(has(why(accessory(R"(, "followMode": "loose")"), true), "followMode"));
  CHECK(has(why(accessory(R"(, "transform": {"scale": [0, 1, 1]})"), true), "above 0"));
  CHECK(has(why(accessory(R"(, "fit": {"measurement": "a", "reference": 1})"), true), "referenceHeight"));
}

TEST("package: expressions with names of their own are numbered after the standard ones") {
  Directory dir;
  dir.write("p.json", character(R"(, "config": {"version": 5, "expressions": {
    "smile": [{"node": "Head", "target": "Smile"}], "browLeft": [{"node": "Head", "target": "Brow"}]}})"));
  const ModelDescription d = readCharacterPackage(dir.path / "p.json").description;
  CHECK(d.expressions == std::vector<std::string>{"smile"});
  CHECK(d.bindings.size() == 2);
  CHECK(d.bindings[0].face == 2 && d.bindings[0].target == "Brow");
  CHECK(d.bindings[1].face == kFaceCount && d.bindings[1].target == "Smile");
}

TEST("package: a file must stay inside the directory of the manifest") {
  Directory dir;
  auto why = [&](const char* model) {
    dir.write("inside/p.json", std::string(R"({"packageVersion": 1, "kind": "character", "id": "a", "model": ")") + model + "\"}");
    return refusal([&] { readCharacterPackage(dir.path / "inside/p.json"); });
  };
  CHECK(has(why("../outside.glb"), "inside the package directory"));
  CHECK(has(why("a/../../outside.glb"), "inside the package directory"));
  CHECK(has(why("."), "inside the package directory"));
  CHECK(why("/etc/hosts") != "" && why("C:/x.glb") != "" && why("file:///x.glb") != "" && why("%2e%2e/x.glb") != "");
  std::error_code error;
  fs::create_symlink(dir.path / "outside.glb", dir.path / "inside/link.glb", error);
  if (!error) CHECK(has(why("link.glb"), "inside the package directory"));
}

TEST("catalog: finds packages by ID and refuses one that comes twice") {
  const Catalog c(kRoot / "3Dmodels/catalog.json");
  CHECK(c.character("soft-boy") && c.character("test-round") && c.accessory("glasses") && c.accessory("hat"));
  CHECK(!c.character("glasses") && !c.accessory("soft-boy") && !c.character(""));
  Directory dir;
  dir.write("p.json", character(""));
  dir.write("c.json", R"({"catalogVersion": 1, "characters": ["p.json", "./p.json"]})");
  CHECK(has(refusal([&] { Catalog(dir.path / "c.json"); }), "already used"));
  dir.write("c.json", R"({"catalogVersion": 2})");
  CHECK(has(refusal([&] { Catalog(dir.path / "c.json"); }), "catalogVersion"));
  CHECK(has(refusal([&] { Catalog(dir.path / "none.json"); }), "could not be opened"));
}
