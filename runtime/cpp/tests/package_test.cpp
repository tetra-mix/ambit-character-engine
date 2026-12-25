#include "package/package.hpp"

#include <algorithm>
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
  CHECK(why(character(R"(, "config": {"version": 5, "expressions": {"smile": []}, "overrideBlink": ["smile"]})")) == "");
  CHECK(has(why(character(R"(, "config": {"version": 5, "expressions": {"smile": []}, "overrideBlink": ["blinkLeft"]})")), "own names"));
  CHECK(has(why(character(R"(, "config": {"version": 4, "overrideBlink": []})")), "version 5"));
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
  CHECK(why(accessory(R"(, "covers": ["scalp"])"), true) == "");
  CHECK(why(accessory(R"(, "covers": "scalp")"), true) != "");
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

TEST("catalog: a character with a customization has a default look, and a preset changes it") {
  const Catalog c(kRoot / "3Dmodels/catalog.json");
  const CharacterPackage& human = *c.character("human-v1");
  CHECK(human.customization && human.customization->family == "human-v1");
  CHECK(!c.character("soft-boy")->customization && c.look(*c.character("soft-boy")).parts.empty());
  const ResolvedLook plain = c.look(human);
  const auto& slots = human.customization->slots;
  CHECK(int(plain.parts.size()) == std::count_if(slots.begin(), slots.end(), [](const auto& s) { return !s.part.empty(); }) && plain.colors.empty() && plain.accessories.empty());
  CHECK(plain.measurements == human.description.fit.measurements);

  const ResolvedLook look = c.look(human, R"({"version": 2, "characterId": "human-v1", "parts": {"hair": "hair-bob@7", "cheeks": null},
    "morphs": {"faceWidth": 1}, "materials": {"hair": {"color": "#f00", "opacity": 0.5}},
    "accessories": {"headwear": {"asset": "hat", "transform": {"position": [0, 1, 0]}, "materials": {"Hat": {"color": "#00ff00"}}}}})");
  CHECK(look.parts.size() == plain.parts.size() - 1);
  CHECK(std::any_of(look.parts.begin(), look.parts.end(), [](const auto& p) { return p.package->id == "hair-bob"; }));
  CHECK(std::find(look.shape.begin(), look.shape.end(), std::pair<std::string, float>("FaceWidth", 1.0f)) != look.shape.end());
  CHECK(look.colors.size() == 1 && look.colors[0].material == "Hair" && look.colors[0].color == glm::vec3(1, 0, 0) &&
        look.colors[0].opacity == 0.5f);
  for (size_t i = 0; i < look.measurements.size(); i++) {
    if (look.measurements[i].first == "headWidth") CHECK(look.measurements[i].second > plain.measurements[i].second + 0.1f);
  }
  CHECK(look.accessories.size() == 1 && look.accessories[0].anchor == "head" && look.accessories[0].transform.position.y == 1.0f);
  CHECK(look.accessories[0].package->defaults.covers == std::vector<std::string>{"scalp"});
}

TEST("catalog: a preset that does not fit is refused with a reason") {
  const Catalog c(kRoot / "3Dmodels/catalog.json");
  const CharacterPackage& human = *c.character("human-v1");
  auto why = [&](const std::string& more, const std::string& id = "human-v1") {
    return refusal([&] { c.look(human, R"({"version": 2, "characterId": ")" + id + "\"" + more + "}"); });
  };
  const std::string none = R"(, "accessories": {})";
  CHECK(why(none) == "");
  CHECK(has(why(""), "accessories"));
  CHECK(has(why(none, "soft-boy"), "not for human-v1"));
  CHECK(has(why(none + R"(, "parts": {"tail": null})"), "no slot tail"));
  CHECK(has(why(none + R"(, "parts": {"eyes": null})"), "cannot be empty"));
  CHECK(has(why(none + R"(, "parts": {"hair": "hair-none"})"), "not in the catalog"));
  CHECK(has(why(none + R"(, "parts": {"hair": "eyes-big"})"), "slot eyes"));
  CHECK(has(why(none + R"(, "parts": {"hair": "https://example.com/a.glb"})"), "ID of a part"));
  CHECK(has(why(none + R"(, "parts": {"hair": "hair-bob@0"})"), "ID of a part"));
  CHECK(has(why(none + R"(, "morphs": {"faceWidth": 1.5})"), "faceWidth"));
  CHECK(has(why(none + R"(, "materials": {"hair": {"color": "red"}})"), "#RRGGBB"));
  CHECK(has(why(R"(, "accessories": {"headwear": {"asset": "crown"}})"), "crown"));
  CHECK(has(refusal([&] { c.look(human, "{"); }), "not valid JSON"));
  CHECK(has(refusal([&] { c.look(*c.character("soft-boy"), R"({"version": 2, "characterId": "soft-boy", "accessories": {}})"); }), "no customization"));
}

TEST("package: the parts and the customization of the web tests are read, and the ID must be that of the catalog") {
  const PartPackage tall = readPartPackage(kFixtures / "../parts/hair-tall/part.json");
  CHECK(tall.revision == 3 && tall.slot == "hair" && tall.description.under.size() == 1);
  CHECK(tall.description.under[0].place == "scalp" && tall.description.under[0].show == std::vector<std::string>{"HairUnderHat"});
  CHECK(Catalog(kFixtures / "../catalog.json").part("eyes-round")->description.bindings.size() == 2);
  Directory dir;
  auto part = [&](const std::string& more) {
    dir.write("p.json", R"({"packageVersion": 1, "kind": "part", "id": "a", "model": "./model.glb", "family": "f", "slot": "s")" + more + "}");
    return refusal([&] { readPartPackage(dir.path / "p.json"); });
  };
  CHECK(part("") == "" && has(part(R"(, "revision": 1.5)"), "whole") && has(part(R"(, "under": {"scalp": {"fold": []}})"), "fold"));
  part("");
  dir.write("c.json", R"({"catalogVersion": 1, "parts": {"b": "p.json"}})");
  CHECK(has(refusal([&] { Catalog(dir.path / "c.json"); }), "the ID is a"));
  dir.write("p.json", R"({"packageVersion": 1, "kind": "part", "id": "a", "model": "./model.glb", "family": "f", "slot": "s",
    "expressions": {"blinkRight": [{"node": "N", "target": "R"}], "shout": [{"node": "N", "target": "S"}], "wonder": [{"node": "N", "target": "W"}]}})");
  dir.write("c.json", R"({"catalogVersion": 1, "characters": ["a.json"], "parts": {"a": "p.json"}})");
  dir.write("a.json", R"({"packageVersion": 2, "kind": "character", "id": "a", "model": "./model.glb",
    "config": {"version": 5, "expressions": {"wonder": []}},
    "customization": {"version": 1, "family": "f", "slots": {"s": {"default": "a"}}}})");
  const Catalog c(dir.path / "c.json");
  const std::vector<Binding> numbered = c.look(*c.character("a")).parts.at(0).description.bindings;
  CHECK(numbered.size() == 2 && numbered[0].face == 1 && numbered[1].face == kFaceCount && numbered[1].target == "W");
  auto custom = [&](const std::string& c) {
    dir.write("a.json", R"({"packageVersion": 2, "kind": "character", "id": "a", "model": "./model.glb", "customization": {"version": 1, "family": "f")" + c + "}}");
    return refusal([&] { readCharacterPackage(dir.path / "a.json"); });
  };
  CHECK(custom("") == "");
  CHECK(has(custom(R"(, "slots": {"eyes": {"required": true}})"), "default"));
  CHECK(has(custom(R"(, "morphs": {"a": {"target": "T"}, "b": {"target": "T"}})"), "twice"));
  CHECK(has(custom(R"(, "materials": {"a": {"material": "M", "slot": "tail"}})"), "tail"));
  CHECK(has(custom(R"(, "presets": {"a": {"morphs": {"b": 1}}})"), "customization.morphs"));
}
