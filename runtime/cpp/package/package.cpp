#include "package.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <initializer_list>
#include <map>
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
constexpr size_t kMaxCovers = 8;
constexpr size_t kMaxParts = 1024;
constexpr size_t kMaxPlaces = 16;
constexpr size_t kMaxNodes = 64;
constexpr size_t kMaxColors = 16;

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

struct Expressions {
  /** Those with names of their own. The first one has the number kFaceCount. */
  std::vector<std::string> names;
  std::vector<Binding> bindings;
};

Expressions parseExpressions(const Json& v, int version, const std::string& where) {
  constexpr const char* kFaces[kFaceCount] = {"blinkLeft", "blinkRight", "browLeft", "browRight"};
  Expressions out;
  std::vector<std::string> names(kFaces, kFaces + kFaceCount);
  if (version >= 5) {
    if (!v.is_object()) fail(where + " must be an object");
    for (const auto& [key, list] : v.items()) {
      if (std::find(names.begin(), names.end(), key) != names.end()) continue;
      names.push_back(name(Json(key), "the expression name " + Json(key).dump()));
      out.names.push_back(key);
    }
    if (names.size() > size_t(kMaxExpressions)) fail(where + " has more than 28 names of its own");
  } else if (version >= 3) record(v, where, {kFaces[0], kFaces[1], kFaces[2], kFaces[3]});
  else record(v, where, {kFaces[0], kFaces[1]});
  for (size_t face = 0; face < names.size(); face++) {
    const Json* list = get(v, names[face].c_str());
    if (!list) continue;
    const std::string listAt = where + "." + names[face];
    if (!list->is_array()) fail(listAt + " must be an array");
    for (size_t i = 0; i < list->size(); i++) {
      const std::string at = listAt + "[" + std::to_string(i) + "]";
      const Json& b = record((*list)[i], at, {"node", "target"});
      out.bindings.push_back({int(face), nonEmpty(get(b, "node"), at + ".node"), nonEmpty(get(b, "target"), at + ".target")});
    }
  }
  return out;
}

/** The numbers of the character for the expressions of a part. What the character does not declare stays still. */
std::vector<Binding> renumber(const PartPackage& part, const std::vector<std::string>& own) {
  std::vector<Binding> out;
  for (Binding b : part.description.bindings) {
    if (b.face >= kFaceCount) {
      auto it = std::find(own.begin(), own.end(), part.expressions[size_t(b.face - kFaceCount)]);
      if (it == own.end()) continue;
      b.face = kFaceCount + int(it - own.begin());
    }
    out.push_back(std::move(b));
  }
  return out;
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
  record(c, "config", {"version", "expressions", "motion", "anchors", "profile", "measurements", "accessoryOverrides", "overrideBlink"});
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
  if (const Json* e = get(c, "expressions")) {
    Expressions parsed = parseExpressions(*e, version, "config.expressions");
    d.expressions = std::move(parsed.names);
    d.bindings = std::move(parsed.bindings);
  }
  if (const Json* list = get(c, "overrideBlink")) {
    if (version < 5) fail("config.overrideBlink needs config.version 5 or later");
    if (!list->is_array()) fail("config.overrideBlink must be an array");
    for (size_t i = 0; i < list->size(); i++) {
      auto it = std::find_if(d.expressions.begin(), d.expressions.end(), [&](const std::string& own) { return (*list)[i] == own; });
      if (it == d.expressions.end()) {
        fail("config.overrideBlink[" + std::to_string(i) + "] must be one of the character's own names in config.expressions");
      }
      d.overrideBlink |= 1u << (kFaceCount + int(it - d.expressions.begin()));
    }
  }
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

bool boolean(const Json& v, const std::string& where) {
  if (!v.is_boolean()) fail(where + " must be a boolean");
  return v.get<bool>();
}

/** Calls `fn(key, value, where)` for every entry of an object, which may be missing. The keys are names. */
template <class Fn>
void each(const Json* v, const std::string& where, size_t max, Fn&& fn) {
  if (!v) return;
  if (!v->is_object()) fail(where + " must be an object");
  if (v->size() > max) fail(where + " has more than " + std::to_string(max) + " entries");
  for (const auto& [key, value] : v->items()) {
    fn(name(Json(key), "the key " + Json(key).dump() + " in " + where), value, where + "." + key);
  }
}

template <class T>
const T* named(const std::vector<T>& list, std::string_view name) {
  auto it = std::find_if(list.begin(), list.end(), [&](const T& entry) { return entry.name == name; });
  return it == list.end() ? nullptr : &*it;
}

void label(const Json& v, const std::string& where) {
  const Json* n = get(v, "name");
  if (n && (!n->is_string() || utf16Length(n->get_ref<const std::string&>()) > 256)) {
    fail(where + ".name must be a string of up to 256 characters");
  }
}

/** #RRGGBB or #RGB, in linear light. */
glm::vec3 color(const Json& v, const std::string& where) {
  const std::string s = v.is_string() ? v.get<std::string>() : "";
  const bool hex = (s.size() == 4 || s.size() == 7) && s[0] == '#' && s.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos;
  if (!hex) fail(where + " must be #RRGGBB or #RGB");
  glm::vec3 out;
  for (size_t i = 0; i < 3; i++) {
    const std::string digits = s.size() == 4 ? std::string(2, s[1 + i]) : s.substr(1 + 2 * i, 2);
    const float c = float(std::stoi(digits, nullptr, 16)) / 255.0f;
    out[int(i)] = c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f);
  }
  return out;
}

NamedColor parseColor(std::string material, const Json& v, const std::string& where) {
  record(v, where, {"color", "opacity"});
  NamedColor out{std::move(material), {}, {}};
  if (const Json* c = get(v, "color")) out.color = color(*c, where + ".color");
  if (const Json* o = get(v, "opacity")) out.opacity = number(*o, where + ".opacity", 0, 1);
  return out;
}

FollowMode followMode(const Json& v, const std::string& where) {
  if (v != "rigid" && v != "deform") fail(where + " must be one of rigid, deform");
  return v == "deform" ? FollowMode::Deform : FollowMode::Rigid;
}

Customization parseCustomization(const Json& c) {
  const std::string where = "customization";
  record(c, where, {"version", "family", "slots", "morphs", "materials", "presets"});
  const Json* version = get(c, "version");
  if (!version || *version != 1) fail(where + ".version must be 1");
  Customization out;
  const Json* family = get(c, "family");
  out.family = name(family ? *family : Json(), where + ".family");
  each(get(c, "slots"), where + ".slots", 16, [&](const std::string& key, const Json& v, const std::string& at) {
    record(v, at, {"name", "default", "required"});
    label(v, at);
    Customization::Slot slot{key, "", false};
    if (const Json* r = get(v, "required")) slot.required = boolean(*r, at + ".required");
    if (const Json* d = get(v, "default"); d && !d->is_null()) slot.part = name(*d, at + ".default");
    if (slot.required && slot.part.empty()) fail(at + " is required and needs a default");
    out.slots.push_back(std::move(slot));
  });
  auto home = [&](const Json& v, const std::string& at) {
    const Json* slot = get(v, "slot");
    if (slot && !named(out.slots, name(*slot, at + ".slot"))) fail(slot->get<std::string>() + " is not in customization.slots");
  };
  each(get(c, "morphs"), where + ".morphs", 64, [&](const std::string& key, const Json& v, const std::string& at) {
    record(v, at, {"name", "slot", "target", "min", "max", "default", "measurements"});
    label(v, at);
    home(v, at);
    Customization::Morph m{key, "", -1.0f, 1.0f, 0.0f, {}};
    const Json* target = get(v, "target");
    m.target = text(target ? *target : Json(), at + ".target");
    if (const Json* n = get(v, "min")) m.min = number(*n, at + ".min", -4, 4);
    if (const Json* n = get(v, "max")) m.max = number(*n, at + ".max", m.min, 4, true);
    if (m.max <= m.min) fail(at + ".max must be above min");
    const Json* rest = get(v, "default");
    m.rest = number(rest ? *rest : Json(0), at + ".default", m.min, m.max);
    each(get(v, "measurements"), at + ".measurements", 32, [&](const std::string& k, const Json& n, const std::string& nAt) {
      m.measurements.push_back({k, number(n, nAt, -4, 4)});
    });
    for (const Customization::Morph& other : out.morphs) {
      if (other.target == m.target) fail(where + ".morphs names " + m.target + " twice");
    }
    out.morphs.push_back(std::move(m));
  });
  each(get(c, "materials"), where + ".materials", 32, [&](const std::string& key, const Json& v, const std::string& at) {
    record(v, at, {"name", "slot", "material", "swatches"});
    label(v, at);
    home(v, at);
    const Json *material = get(v, "material"), *swatches = get(v, "swatches");
    Customization::Material m{key, text(material ? *material : Json(), at + ".material")};
    if (swatches) {
      if (!swatches->is_array() || swatches->size() > 64) fail(at + ".swatches must be an array of up to 64 colors");
      for (const Json& s : *swatches) color(s, at + ".swatches");
    }
    for (const Customization::Material& other : out.materials) {
      if (other.material == m.material) fail(where + ".materials names " + m.material + " twice");
    }
    out.materials.push_back(std::move(m));
  });
  each(get(c, "presets"), where + ".presets", 64, [&](const std::string&, const Json& v, const std::string& at) {
    record(v, at, {"name", "morphs"});
    label(v, at);
    each(get(v, "morphs"), at + ".morphs", 64, [&](const std::string& key, const Json& n, const std::string& nAt) {
      const Customization::Morph* m = named(out.morphs, key);
      if (!m) fail(nAt + " is not in customization.morphs");
      number(n, nAt, m->min, m->max);
    });
  });
  return out;
}

/** The ID in "hair-bob@2". */
std::string partId(const Json& v, const std::string& where) {
  const std::string s = v.is_string() ? v.get<std::string>() : "";
  const size_t at = s.find('@');
  const std::string id = s.substr(0, at);
  bool ok = validName(id);
  if (at != std::string::npos) {
    const std::string revision = s.substr(at + 1);
    ok = ok && !revision.empty() && revision.size() <= 6 && revision[0] != '0' &&
         revision.find_first_not_of("0123456789") == std::string::npos;
  }
  if (!ok) fail(where + " must be the ID of a part or null");
  return id;
}

WornAccessory parseWorn(const Catalog& catalog, const std::string& slot, const Json& v, const std::string& where) {
  record(v, where, {"asset", "anchor", "transform", "followMode", "transition", "visible", "materials", "dynamics"});
  const Json* asset = get(v, "asset");
  const std::string id = text(asset ? *asset : Json(), where + ".asset");
  WornAccessory out;
  out.slot = slot;
  out.package = catalog.accessory(id);
  if (!out.package) fail("the catalog has no accessory " + id);
  const AssetDefaults& d = out.package->defaults;
  out.anchor = d.anchor;
  out.transform = d.transform;
  out.follow = d.follow;
  out.dynamics = out.package->dynamics;
  if (const Json* a = get(v, "anchor")) out.anchor = text(*a, where + ".anchor");
  if (out.anchor.empty()) fail(where + ".anchor is required when the asset has no anchor");
  if (const Json* t = get(v, "transform")) {
    const Placement p = transform(*t, where + ".transform", {1e6});
    if (get(*t, "position")) out.transform.position = p.position;
    if (get(*t, "rotation")) out.transform.rotation = p.rotation;
    if (get(*t, "scale")) out.transform.scale = p.scale;
  }
  if (const Json* f = get(v, "followMode")) out.follow = followMode(*f, where + ".followMode");
  if (const Json* t = get(v, "transition")) {
    if (*t == "pop") out.transition = Transition::Pop;
    else if (*t == "scale") out.transition = Transition::Scale;
    else if (*t != "instant") fail(where + ".transition must be one of instant, pop, scale");
  }
  if (const Json* b = get(v, "visible")) out.visible = boolean(*b, where + ".visible");
  if (const Json* n = get(v, "dynamics")) {
    out.dynamics = n->is_null() ? std::nullopt : std::optional(parseDynamics(*n, where + ".dynamics"));
  }
  if (const Json* m = get(v, "materials")) {
    if (!m->is_object() || m->size() > kMaxColors) fail(where + ".materials must be an object of up to 16 materials");
    for (const auto& [key, o] : m->items()) out.colors.push_back(parseColor(key, o, where + ".materials." + key));
  }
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
  record(m, where, {"packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail", "config",
                    "customization"});
  CharacterPackage out;
  out.id = common(m, manifest, "character", 2);
  out.model = reference(get(m, "model"), manifest.parent_path(), where + ": model");
  const Json* config = get(m, "config");
  try {
    if (config && config->is_string()) parseConfig(readJson(reference(config, manifest.parent_path(), "config")), out);
    else if (config) parseConfig(*config, out);
    if (const Json* c = get(m, "customization")) {
      if (m["packageVersion"] == 1) fail("customization needs packageVersion 2");
      out.customization = parseCustomization(c->is_string() ? readJson(reference(c, manifest.parent_path(), "customization")) : *c);
    }
  } catch (const PackageError& e) {
    fail(where + ": " + e.what());
  }
  return out;
}

AccessoryPackage readAccessoryPackage(const fs::path& manifest) {
  const Json m = readJson(manifest);
  const std::string where = utf8(manifest);
  record(m, where, {"packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail", "anchor", "slot",
                    "followMode", "transform", "fit", "dynamics", "covers"});
  AccessoryPackage out;
  out.id = common(m, manifest, "accessory", 2);
  out.model = reference(get(m, "model"), manifest.parent_path(), where + ": model");
  for (const char* key : {"fit", "dynamics", "covers"}) {
    if (get(m, key) && m["packageVersion"] == 1) fail(where + ": " + key + " needs packageVersion 2");
  }
  out.defaults.key = out.id;
  if (const Json* v = get(m, "anchor")) out.defaults.anchor = text(*v, where + ": anchor");
  if (const Json* v = get(m, "slot")) out.slot = name(*v, where + ": slot");
  if (const Json* v = get(m, "transform")) out.defaults.transform = transform(*v, where + ": transform", {1e6});
  if (const Json* v = get(m, "followMode")) {
    out.defaults.follow = followMode(*v, where + ": followMode");
  }
  if (const Json* v = get(m, "fit")) out.defaults.fit = parseFit(*v, where + ": fit");
  if (const Json* v = get(m, "dynamics")) out.dynamics = parseDynamics(*v, where + ": dynamics");
  if (const Json* v = get(m, "covers")) {
    if (!v->is_array() || v->size() > kMaxCovers) fail(where + ": covers must be an array of up to 8 names");
    for (const Json& place : *v) out.defaults.covers.push_back(name(place, where + ": covers"));
  }
  return out;
}

PartPackage readPartPackage(const fs::path& manifest) {
  const Json m = readJson(manifest);
  const std::string where = utf8(manifest);
  record(m, where, {"packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail", "revision", "family",
                    "slot", "expressions", "under"});
  PartPackage out;
  out.id = common(m, manifest, "part", 1);
  out.model = reference(get(m, "model"), manifest.parent_path(), where + ": model");
  if (const Json* r = get(m, "revision")) {
    const float value = number(*r, where + ": revision", 1, 999999);
    if (value != std::floor(value)) fail(where + ": revision must be a whole number");
    out.revision = int(value);
  }
  const Json *family = get(m, "family"), *slot = get(m, "slot");
  out.family = name(family ? *family : Json(), where + ": family");
  out.slot = name(slot ? *slot : Json(), where + ": slot");
  if (const Json* e = get(m, "expressions")) {
    Expressions parsed = parseExpressions(*e, 5, where + ": expressions");
    out.expressions = std::move(parsed.names);
    out.description.bindings = std::move(parsed.bindings);
  }
  each(get(m, "under"), where + ": under", kMaxPlaces, [&](const std::string& place, const Json& v, const std::string& at) {
    record(v, at, {"hide", "show"});
    auto nodes = [&](const char* key) {
      std::vector<std::string> names;
      const Json* list = get(v, key);
      if (!list) return names;
      if (!list->is_array() || list->size() > kMaxNodes) fail(at + "." + key + " must be an array of up to 64 names");
      for (const Json& n : *list) names.push_back(text(n, at + "." + key));
      return names;
    };
    out.description.under.push_back({place, nodes("hide"), nodes("show")});
  });
  return out;
}

Catalog::Catalog(const fs::path& file) {
  const Json c = readJson(file);
  const std::string where = utf8(file);
  record(c, where, {"catalogVersion", "characters", "accessories", "parts"});
  const Json* version = get(c, "catalogVersion");
  if (!version || !version->is_number_integer() || *version != 1) fail(where + ": catalogVersion must be 1");
  auto list = [&](const char* key, auto&& read, auto& out) {
    const Json* paths = get(c, key);
    if (!paths) return;
    if (!paths->is_array()) fail(where + ": " + key + " must be an array");
    if (paths->size() > kMaxCatalogEntries) fail(where + ": " + key + " has more than 256 entries");
    for (size_t i = 0; i < paths->size(); i++) {
      const std::string at = where + ": " + key + "[" + std::to_string(i) + "]";
      auto package = read(reference(&(*paths)[i], file.parent_path(), at));
      for (const auto& other : out) {
        if (other.id == package.id) fail(at + ": the ID " + package.id + " is already used");
      }
      out.push_back(std::move(package));
    }
  };
  list("characters", readCharacterPackage, characters_);
  list("accessories", readAccessoryPackage, accessories_);
  each(get(c, "parts"), where + ": parts", kMaxParts, [&](const std::string& id, const Json& path, const std::string& at) {
    PartPackage part = readPartPackage(reference(&path, file.parent_path(), at));
    if (part.id != id) fail(at + ": the ID is " + part.id + ", but the catalog says " + id);
    parts_.push_back(std::move(part));
  });
}

ResolvedLook Catalog::look(const CharacterPackage& character) const {
  if (!character.customization) return {};
  return look(character, Json{{"version", 2}, {"characterId", character.id}, {"accessories", Json::object()}}.dump());
}

ResolvedLook Catalog::look(const CharacterPackage& character, std::string_view preset) const {
  Json p;
  try {
    p = Json::parse(preset);
  } catch (const Json::exception&) {
    fail("the preset is not valid JSON");
  }
  record(p, "preset", {"version", "characterId", "parts", "morphs", "materials", "accessories"});
  const Json *version = get(p, "version"), *id = get(p, "characterId");
  if (!version || *version != 2) fail("preset.version must be 2");
  const std::string wanted = name(id ? *id : Json(), "preset.characterId");
  if (!character.customization) fail("this character has no customization");
  if (wanted != character.id) fail("the preset is for " + wanted + ", not for " + character.id);
  const Customization& custom = *character.customization;

  std::map<std::string, std::string> chosen;
  for (const Customization::Slot& s : custom.slots) chosen[s.name] = s.part;
  each(get(p, "parts"), "preset.parts", custom.slots.size(), [&](const std::string& key, const Json& v, const std::string& at) {
    const Customization::Slot* slot = named(custom.slots, key);
    if (!slot) fail("this character has no slot " + key);
    if (v.is_null() && slot->required) fail("the slot " + key + " cannot be empty");
    chosen[key] = v.is_null() ? "" : partId(v, at);
  });
  ResolvedLook out;
  for (const Customization::Slot& s : custom.slots) {
    const std::string& name = chosen[s.name];
    if (name.empty()) continue;
    const PartPackage* found = part(name);
    if (!found) fail("the part " + name + " is not in the catalog");
    if (found->family != custom.family || found->slot != s.name) {
      fail("the part " + name + " is for the slot " + found->slot + " of " + found->family + ", not for the slot " + s.name + " of " +
           custom.family);
    }
    out.parts.push_back({found, {renumber(*found, character.description.expressions), found->description.under}});
  }

  std::map<std::string, float> morphs;
  for (const Customization::Morph& m : custom.morphs) morphs[m.name] = m.rest;
  each(get(p, "morphs"), "preset.morphs", custom.morphs.size(), [&](const std::string& key, const Json& v, const std::string& at) {
    const Customization::Morph* m = named(custom.morphs, key);
    if (!m) fail("this character has no morph " + key);
    morphs[key] = number(v, at, m->min, m->max);
  });
  out.measurements = character.description.fit.measurements;
  for (const Customization::Morph& m : custom.morphs) {
    out.shape.push_back({m.target, morphs[m.name]});
    for (const auto& [name, change] : m.measurements) {
      for (auto& [key, value] : out.measurements) {
        if (key == name) value += change * morphs[m.name];
      }
    }
  }
  for (auto& [key, value] : out.measurements) value = std::max(value, 1e-3f);

  each(get(p, "materials"), "preset.materials", custom.materials.size(), [&](const std::string& key, const Json& v, const std::string& at) {
    const Customization::Material* m = named(custom.materials, key);
    if (!m) fail("this character has no material " + key);
    out.colors.push_back(parseColor(m->material, v, at));
  });

  const Json* accessories = get(p, "accessories");
  if (!accessories) fail("preset.accessories must be an object");
  each(accessories, "preset.accessories", kMaxBaseAttachments, [&](const std::string& slot, const Json& v, const std::string& at) {
    out.accessories.push_back(parseWorn(*this, slot, v, at));
  });
  return out;
}

const PartPackage* Catalog::part(std::string_view id) const {
  auto it = std::find_if(parts_.begin(), parts_.end(), [&](const auto& p) { return p.id == id; });
  return it == parts_.end() ? nullptr : &*it;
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
