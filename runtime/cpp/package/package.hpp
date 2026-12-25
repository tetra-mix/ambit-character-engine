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

/** character.json, with the same rules as src/package.ts and src/config.ts. */
struct CharacterPackage {
  std::string id;
  std::filesystem::path model;
  ModelDescription description;
  Profile profile;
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

std::vector<uint8_t> readFileUpTo(const std::filesystem::path& path, size_t limit);

/** True for what the packages allow as an ID or a slot. */
bool validName(std::string_view name);

/** The packages an app ships with, listed in one JSON file. Everything has to be below the directory of that file. */
class Catalog {
 public:
  explicit Catalog(const std::filesystem::path& file);
  const CharacterPackage* character(std::string_view id) const;
  const AccessoryPackage* accessory(std::string_view id) const;

 private:
  std::vector<CharacterPackage> characters_;
  std::vector<AccessoryPackage> accessories_;
};

}
