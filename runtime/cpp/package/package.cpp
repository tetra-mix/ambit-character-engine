#include "package.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <initializer_list>
#include <nlohmann/json.hpp>

namespace ace {
namespace {

namespace fs = std::filesystem;
using Json = nlohmann::json;

constexpr size_t kMaxManifestBytes = 1u << 20;
constexpr size_t kMaxCatalogEntries = 256;
constexpr size_t kMaxAnchors = 32;
constexpr size_t kMaxMeasurements = 32;
constexpr size_t kMaxOverrides = 64;

[[noreturn]] void fail(const std::string& message) { throw PackageError(message); }

std::string utf8(const fs::path& p) {
  const std::u8string s = p.generic_u8string();
  return {s.begin(), s.end()};
}

/** Checks one JSON value at a time, with the same limits as src/check.ts. `where` names the value in messages. */
const Json& record(const Json& v, const std::string& where, std::initializer_list<const char*> allowed) {
  if (!v.is_object()) fail(where + " must be an object");
  for (const auto& [key, _] : v.items()) {
    if (std::find(allowed.begin(), allowed.end(), key) == allowed.end()) fail("unknown key \"" + key + "\" in " + where);
  }
  return v;
}

const Json* get(const Json& object, const char* key) {
  auto it = object.find(key);
  return it == object.end() ? nullptr : &*it;
}

float number(const Json& v, const std::string& where, double min, double max, bool exclusiveMin = false) {
  if (v.is_number()) {
    const double d = v.get<double>();
    if (d <= max && (exclusiveMin ? d > min : d >= min)) return float(d);
  }
  fail(where + " must be a number " + (exclusiveMin ? "above " : "from ") + Json(min).dump() + " up to " + Json(max).dump());
}

/** The length in UTF-16 units, as JavaScript counts. */
size_t utf16Length(const std::string& s) {
  size_t n = 0;
  for (unsigned char c : s) n += (c & 0xC0) != 0x80 ? (c >= 0xF0 ? 2 : 1) : 0;
  return n;
}

std::string text(const Json& v, const std::string& where) {
  if (!v.is_string() || v.get_ref<const std::string&>().empty() || utf16Length(v.get_ref<const std::string&>()) > 64) {
    fail(where + " must be a string of 1 to 64 characters");
  }
  return v.get<std::string>();
}

std::string name(const Json& v, const std::string& where) {
  if (!v.is_string() || !validName(v.get_ref<const std::string&>())) {
    fail(where + " must be made of letters, digits, \"_\", \".\" or \"-\" of 1 to 64 characters");
  }
  return v.get<std::string>();
}

std::string nonEmpty(const Json* v, const std::string& where) {
  if (!v || !v->is_string() || v->get_ref<const std::string&>().empty()) fail(where + " must be a non-empty string");
  return v->get<std::string>();
}

glm::vec3 vector(const Json& v, const std::string& where, double min = -1e6, double max = 1e6, bool exclusiveMin = false) {
  if (!v.is_array() || v.size() != 3) fail(where + " must be an array of 3 numbers");
  glm::vec3 out;
  for (int i = 0; i < 3; i++) out[i] = number(v[size_t(i)], where + "[" + std::to_string(i) + "]", min, max, exclusiveMin);
  return out;
}

glm::bvec3 axes(const Json& v, const std::string& where) {
  if (!v.is_array() || v.size() != 3 || !std::all_of(v.begin(), v.end(), [](const Json& b) { return b.is_boolean(); })) {
    fail(where + " must be an array of 3 booleans");
  }
  return {v[0].get<bool>(), v[1].get<bool>(), v[2].get<bool>()};
}

glm::quat quaternion(const Json& v, const std::string& where) {
  if (!v.is_array() || v.size() != 4) fail(where + " must be an array of 4 numbers (x, y, z, w)");
  float q[4];
  for (size_t i = 0; i < 4; i++) q[i] = number(v[i], where + "[" + std::to_string(i) + "]", -1e6, 1e6);
  const float length = std::hypot(std::hypot(q[0], q[1]), std::hypot(q[2], q[3]));
  if (length < 1e-6f) fail(where + " must not have zero length");
  return glm::quat(q[3] / length, q[0] / length, q[1] / length, q[2] / length);
}

struct TransformLimits {
  double position;
};

Placement transform(const Json& v, const std::string& where, TransformLimits limits) {
  record(v, where, {"position", "rotation", "scale"});
  Placement out;
  if (const Json* p = get(v, "position")) out.position = vector(*p, where + ".position", -limits.position, limits.position);
  if (const Json* r = get(v, "rotation")) out.rotation = quaternion(*r, where + ".rotation");
  if (const Json* s = get(v, "scale")) out.scale = vector(*s, where + ".scale", 0, 100, true);
  return out;
}

Json readJson(const fs::path& path) {
  const std::vector<uint8_t> bytes = readFileUpTo(path, kMaxManifestBytes);
  try {
    return Json::parse(bytes.begin(), bytes.end());
  } catch (const Json::exception&) {
    fail(utf8(path) + " is not valid JSON");
  }
}

/** A file named by a manifest. It must be a relative path that stays below `directory`, also after following links. */
fs::path reference(const Json* v, const fs::path& directory, const std::string& where) {
  const std::string s = nonEmpty(v, where);
  if (s.find_first_of(":\\?#%") != std::string::npos) fail(where + " must be a plain relative path");
  const fs::path relative(std::u8string(s.begin(), s.end()));
  if (relative.is_absolute() || relative.has_root_path()) fail(where + " must be a relative path");
  std::error_code error;
  const fs::path base = fs::weakly_canonical(directory, error);
  if (error) fail(utf8(directory) + " could not be opened");
  const fs::path full = fs::weakly_canonical(base / relative, error);
  if (error) fail(where + " could not be resolved");
  const fs::path inside = full.lexically_relative(base);
  if (inside.empty() || inside == "." || *inside.begin() == "..") fail(where + " must stay inside the package directory");
  return full;
}

/** What both kinds of manifest have. Returns the ID. */
std::string common(const Json& m, const fs::path& manifest, const char* kind, int latest) {
  const std::string where = utf8(manifest);
  const Json* version = get(m, "packageVersion");
  if (!version || !version->is_number_integer() || *version < 1 || *version > latest) {
    fail(where + ": packageVersion must be " + (latest == 1 ? "1" : "1 to " + std::to_string(latest)));
  }
  const Json* k = get(m, "kind");
  if (!k || *k != kind) fail(where + ": kind must be \"" + kind + "\"");
  for (const char* key : {"name", "license"}) {
    const Json* v = get(m, key);
    if (v && (!v->is_string() || utf16Length(v->get_ref<const std::string&>()) > 256)) {
      fail(where + ": " + key + " must be a string of up to 256 characters");
    }
  }
  for (const char* key : {"licenseFile", "thumbnail"}) {
    if (const Json* v = get(m, key)) reference(v, manifest.parent_path(), where + ": " + key);
  }
  const Json* id = get(m, "id");
  return name(id ? *id : Json(), where + ": id");
}

Profile parseProfile(const Json& v) {
  record(v, "config.profile", {"animationSpeed", "animationIntensity", "idleFrequency", "blinkFrequency"});
  Profile out;
  if (const Json* n = get(v, "animationSpeed")) out.speed = number(*n, "config.profile.animationSpeed", 0.5, 2);
  if (const Json* n = get(v, "animationIntensity")) out.intensity = number(*n, "config.profile.animationIntensity", 0, 1.5);
  if (const Json* n = get(v, "idleFrequency")) out.idleFrequency = number(*n, "config.profile.idleFrequency", 0.25, 4);
  if (const Json* n = get(v, "blinkFrequency")) out.blinkFrequency = number(*n, "config.profile.blinkFrequency", 0.25, 4);
  return out;
}

void parseExpressions(const Json& v, int version, ModelDescription& d) {
  constexpr const char* kFaces[kFaceCount] = {"blinkLeft", "blinkRight", "browLeft", "browRight"};
  std::vector<std::string> names(kFaces, kFaces + kFaceCount);
  if (version >= 5) {
    if (!v.is_object()) fail("config.expressions must be an object");
    for (const auto& [key, list] : v.items()) {
      if (std::find(names.begin(), names.end(), key) != names.end()) continue;
      names.push_back(name(Json(key), "the expression name " + Json(key).dump()));
      d.expressions.push_back(key);
    }
    if (names.size() > size_t(kMaxExpressions)) fail("config.expressions has more than 28 names of its own");
  } else if (version >= 3) record(v, "config.expressions", {kFaces[0], kFaces[1], kFaces[2], kFaces[3]});
  else record(v, "config.expressions", {kFaces[0], kFaces[1]});
  for (size_t face = 0; face < names.size(); face++) {
    const Json* list = get(v, names[face].c_str());
    if (!list) continue;
    const std::string where = "config.expressions." + names[face];
    if (!list->is_array()) fail(where + " must be an array");
    for (size_t i = 0; i < list->size(); i++) {
      const std::string at = where + "[" + std::to_string(i) + "]";
      const Json& b = record((*list)[i], at, {"node", "target"});
      d.bindings.push_back({int(face), nonEmpty(get(b, "node"), at + ".node"), nonEmpty(get(b, "target"), at + ".target")});
    }
  }
}

std::vector<AnchorSpec> parseAnchors(const Json& v) {
  if (!v.is_object()) fail("config.anchors must be an object");
  if (v.size() > kMaxAnchors) fail("config.anchors has more than 32 anchors");
  std::vector<AnchorSpec> out;
  for (const auto& [key, value] : v.items()) {
    const std::string where = "config.anchors." + key;
    const Json& a = record(value, where, {"node", "position", "rotation"});
    AnchorSpec spec{text(Json(key), "the anchor name " + Json(key).dump()), {}};
    const Json *node = get(a, "node"), *position = get(a, "position"), *rotation = get(a, "rotation");
    if (!node && !position) fail(where + " needs a node or a position");
    if (node) spec.node = nonEmpty(node, where + ".node");
    if (position) spec.position = vector(*position, where + ".position");
    if (rotation) spec.rotation = quaternion(*rotation, where + ".rotation");
    out.push_back(std::move(spec));
  }
  return out;
}

void parseConfig(const Json& c, CharacterPackage& out) {
  record(c, "config", {"version", "expressions", "motion", "anchors", "profile", "measurements", "accessoryOverrides"});
  const Json* v = get(c, "version");
  if (!v || !v->is_number_integer() || *v < 1 || *v > 5) fail("config.version must be 1, 2, 3, 4 or 5");
  const int version = v->get<int>();
  const Json *anchors = get(c, "anchors"), *profile = get(c, "profile"), *measurements = get(c, "measurements"),
             *overrides = get(c, "accessoryOverrides");
  if (version == 1 && anchors) fail("config.anchors needs config.version 2 or later");
  if (version < 3 && profile) fail("config.profile needs config.version 3 or later");
  if (version < 4 && measurements) fail("config.measurements needs config.version 4 or later");
  if (version < 4 && overrides) fail("config.accessoryOverrides needs config.version 4 or later");

  ModelDescription& d = out.description;
  if (const Json* e = get(c, "expressions")) parseExpressions(*e, version, d);
  if (const Json* m = get(c, "motion")) {
    record(*m, "config.motion", {"jumpHeight", "tiltDegrees"});
    if (const Json* n = get(*m, "jumpHeight")) d.config.jumpHeight = number(*n, "config.motion.jumpHeight", 0, 0.3);
    if (const Json* n = get(*m, "tiltDegrees")) d.config.tiltDegrees = number(*n, "config.motion.tiltDegrees", 0, 30);
  }
  if (anchors) d.anchors = parseAnchors(*anchors);
  if (profile) out.profile = parseProfile(*profile);
  if (measurements) {
    if (!measurements->is_object()) fail("config.measurements must be an object");
    if (measurements->size() > kMaxMeasurements) fail("config.measurements has more than 32 entries");
    for (const auto& [key, value] : measurements->items()) {
      d.fit.measurements.push_back({name(Json(key), "the measurement name " + Json(key).dump()),
                                    number(value, "config.measurements." + key, 0, 4, true)});
    }
  }
  if (overrides) {
    if (!overrides->is_object()) fail("config.accessoryOverrides must be an object");
    if (overrides->size() > kMaxOverrides) fail("config.accessoryOverrides has more than 64 entries");
    for (const auto& [key, value] : overrides->items()) {
      const std::string id = text(Json(key), "the asset ID " + Json(key).dump() + " in config.accessoryOverrides");
      d.fit.overrides.push_back({id, transform(value, "config.accessoryOverrides." + key, {1})});
    }
  }
}

Fit parseFit(const Json& f, const std::string& where) {
  record(f, where, {"measurement", "reference", "referenceHeight", "minScale", "maxScale"});
  auto value = [&](const char* key) {
    const Json* v = get(f, key);
    return v ? *v : Json();
  };
  Fit out;
  out.measurement = name(value("measurement"), where + ".measurement");
  out.reference = number(value("reference"), where + ".reference", 0, 1e6, true);
  out.referenceHeight = number(value("referenceHeight"), where + ".referenceHeight", 0, 1e6, true);
  if (const Json* v = get(f, "minScale")) out.minScale = number(*v, where + ".minScale", 0.1, 10);
  if (const Json* v = get(f, "maxScale")) out.maxScale = number(*v, where + ".maxScale", out.minScale, 10);
  if (out.maxScale < out.minScale) fail(where + ".minScale must not be above maxScale");
  return out;
}

Dynamics parseDynamics(const Json& v, const std::string& where) {
  record(v, where, {"frequency", "dampingRatio", "maxOffset", "maxAngle", "translationAxes", "rotationAxes"});
  Dynamics out;
  if (const Json* n = get(v, "frequency")) out.frequency = number(*n, where + ".frequency", 0.5, 20);
  if (const Json* n = get(v, "dampingRatio")) out.dampingRatio = number(*n, where + ".dampingRatio", 0.1, 2);
  if (const Json* n = get(v, "maxOffset")) out.maxOffset = number(*n, where + ".maxOffset", 0, 0.2);
  if (const Json* n = get(v, "maxAngle")) out.maxAngle = number(*n, where + ".maxAngle", 0, 45);
  if (const Json* a = get(v, "translationAxes")) out.translationAxes = axes(*a, where + ".translationAxes");
  if (const Json* a = get(v, "rotationAxes")) out.rotationAxes = axes(*a, where + ".rotationAxes");
  return out;
}

}

bool validName(std::string_view name) {
  return !name.empty() && name.size() <= 64 && std::all_of(name.begin(), name.end(), [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '-';
  });
}

std::vector<uint8_t> readFileUpTo(const fs::path& path, size_t limit) {
  std::ifstream file(path, std::ios::binary | std::ios::ate);
  if (!file || !fs::is_regular_file(path)) fail(utf8(path) + " could not be opened");
  const std::streamoff size = file.tellg();
  if (size < 0 || uint64_t(size) > limit) fail(utf8(path) + " is larger than " + std::to_string(limit) + " bytes");
  std::vector<uint8_t> bytes(static_cast<size_t>(size));
  file.seekg(0);
  if (size > 0 && !file.read(reinterpret_cast<char*>(bytes.data()), size)) fail(utf8(path) + " could not be read");
  return bytes;
}

CharacterPackage readCharacterPackage(const fs::path& manifest) {
  const Json m = readJson(manifest);
  const std::string where = utf8(manifest);
  record(m, where, {"packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail", "config"});
  CharacterPackage out;
  out.id = common(m, manifest, "character", 1);
  out.model = reference(get(m, "model"), manifest.parent_path(), where + ": model");
  const Json* config = get(m, "config");
  try {
    if (config && config->is_string()) parseConfig(readJson(reference(config, manifest.parent_path(), "config")), out);
    else if (config) parseConfig(*config, out);
  } catch (const PackageError& e) {
    fail(where + ": " + e.what());
  }
  return out;
}

AccessoryPackage readAccessoryPackage(const fs::path& manifest) {
  const Json m = readJson(manifest);
  const std::string where = utf8(manifest);
  record(m, where, {"packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail", "anchor", "slot",
                    "followMode", "transform", "fit", "dynamics"});
  AccessoryPackage out;
  out.id = common(m, manifest, "accessory", 2);
  out.model = reference(get(m, "model"), manifest.parent_path(), where + ": model");
  for (const char* key : {"fit", "dynamics"}) {
    if (get(m, key) && m["packageVersion"] == 1) fail(where + ": " + key + " needs packageVersion 2");
  }
  out.defaults.key = out.id;
  if (const Json* v = get(m, "anchor")) out.defaults.anchor = text(*v, where + ": anchor");
  if (const Json* v = get(m, "slot")) out.slot = name(*v, where + ": slot");
  if (const Json* v = get(m, "transform")) out.defaults.transform = transform(*v, where + ": transform", {1e6});
  if (const Json* v = get(m, "followMode")) {
    if (*v != "rigid" && *v != "deform") fail(where + ": followMode must be one of rigid, deform");
    out.defaults.follow = *v == "deform" ? FollowMode::Deform : FollowMode::Rigid;
  }
  if (const Json* v = get(m, "fit")) out.defaults.fit = parseFit(*v, where + ": fit");
  if (const Json* v = get(m, "dynamics")) out.dynamics = parseDynamics(*v, where + ": dynamics");
  return out;
}

Catalog::Catalog(const fs::path& file) {
  const Json c = readJson(file);
  const std::string where = utf8(file);
  record(c, where, {"catalogVersion", "characters", "accessories"});
  const Json* version = get(c, "catalogVersion");
  if (!version || !version->is_number_integer() || *version != 1) fail(where + ": catalogVersion must be 1");
  auto each = [&](const char* key, auto&& read, auto& out) {
    const Json* list = get(c, key);
    if (!list) return;
    if (!list->is_array()) fail(where + ": " + key + " must be an array");
    if (list->size() > kMaxCatalogEntries) fail(where + ": " + key + " has more than 256 entries");
    for (size_t i = 0; i < list->size(); i++) {
      const std::string at = where + ": " + key + "[" + std::to_string(i) + "]";
      auto package = read(reference(&(*list)[i], file.parent_path(), at));
      for (const auto& other : out) {
        if (other.id == package.id) fail(at + ": the ID " + package.id + " is already used");
      }
      out.push_back(std::move(package));
    }
  };
  each("characters", readCharacterPackage, characters_);
  each("accessories", readAccessoryPackage, accessories_);
}

const CharacterPackage* Catalog::character(std::string_view id) const {
  auto it = std::find_if(characters_.begin(), characters_.end(), [&](const auto& p) { return p.id == id; });
  return it == characters_.end() ? nullptr : &*it;
}

const AccessoryPackage* Catalog::accessory(std::string_view id) const {
  auto it = std::find_if(accessories_.begin(), accessories_.end(), [&](const auto& p) { return p.id == id; });
  return it == accessories_.end() ? nullptr : &*it;
}

}
