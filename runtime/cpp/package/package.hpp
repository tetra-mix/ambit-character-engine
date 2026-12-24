#pragma once

#include <filesystem>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "session/session.hpp"

namespace ace {

/** Why a package, a catalog or a file was refused. */
struct PackageError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/** What can be changed about a character, with the same rules as src/customization.ts. What only an editor shows is left out. */
struct Customization {
  struct Slot {
    std::string name;
    /** The ID of a part, or empty. */
    std::string part;
    bool required = false;
  };
  struct Morph {
    std::string name;
    std::string target;
    float min = -1.0f, max = 1.0f, rest = 0.0f;
    std::vector<std::pair<std::string, float>> measurements;
  };
  struct Material {
    std::string name;
    /** Its name in the models. */
    std::string material;
  };
  std::string family;
  std::vector<Slot> slots;
  std::vector<Morph> morphs;
  std::vector<Material> materials;
};

/** character.json, with the same rules as src/package.ts and src/config.ts. */
struct CharacterPackage {
  std::string id;
  std::filesystem::path model;
  ModelDescription description;
  Profile profile;
  std::optional<Customization> customization;
};

/** part.json, with the same rules as src/package.ts. */
struct PartPackage {
  std::string id;
  int revision = 1;
  std::string family, slot;
  std::filesystem::path model;
  /** The expressions with names of their own. In `description` the first one has the number kFaceCount. */
  std::vector<std::string> expressions;
  PartDescription description;
};

/** accessory.json, with the same rules as src/package.ts and src/accessories.ts. */
struct AccessoryPackage {
  std::string id;
  std::filesystem::path model;
  AssetDefaults defaults;
  /** Empty when the package names none. */
  std::string slot;
  std::optional<Dynamics> dynamics;
};

/** These read the manifest, and the config next to it, but not the model. They throw PackageError. */
CharacterPackage readCharacterPackage(const std::filesystem::path& manifest);
AccessoryPackage readAccessoryPackage(const std::filesystem::path& manifest);
PartPackage readPartPackage(const std::filesystem::path& manifest);

/** An accessory as a preset wears it. What the preset leaves open is as in the package. */
struct WornAccessory {
  std::string slot;
  const AccessoryPackage* package = nullptr;
  std::string anchor;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  Transition transition = Transition::Instant;
  bool visible = true;
  std::optional<Dynamics> dynamics;
  std::vector<NamedColor> colors;
};

/** A preset, worked out for one character. The packages belong to the catalog. */
struct ResolvedLook {
  struct Worn {
    const PartPackage* package;
    /** With the numbers the character has for its expressions. */
    PartDescription description;
  };
  std::vector<Worn> parts;
  Shape shape;
  std::vector<NamedColor> colors;
  std::vector<std::pair<std::string, float>> measurements;
  std::vector<WornAccessory> accessories;
};

std::vector<uint8_t> readFileUpTo(const std::filesystem::path& path, size_t limit);

/** True for what the packages allow as an ID or a slot. */
bool validName(std::string_view name);

/** The packages an app ships with, listed in one JSON file. Everything has to be below the directory of that file. */
class Catalog {
 public:
  explicit Catalog(const std::filesystem::path& file);
  const CharacterPackage* character(std::string_view id) const;
  const AccessoryPackage* accessory(std::string_view id) const;
  const PartPackage* part(std::string_view id) const;

  /** The look a character of this catalog has without a preset. */
  ResolvedLook look(const CharacterPackage& character) const;
  /**
   * The JSON of a preset of version 2, with the same rules as src/parts.ts and src/accessories.ts. It only names IDs, so all it
   * can show is in this catalog. A part of another revision than the preset asks for is taken as it is.
   */
  ResolvedLook look(const CharacterPackage& character, std::string_view preset) const;

 private:
  std::vector<CharacterPackage> characters_;
  std::vector<AccessoryPackage> accessories_;
  std::vector<PartPackage> parts_;
};

}
