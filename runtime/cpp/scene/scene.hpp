#pragma once

#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include "render/draw_list.hpp"
#include "session/session.hpp"

namespace ace {

/** Where meshes live. The scene knows nothing else about the GPU. */
class MeshStore {
 public:
  virtual ~MeshStore() = default;
  /** Returns a number for the mesh, or 0 when the GPU refused it. */
  virtual int upload(const ModelData& data) = 0;
  virtual void release(int mesh) = 0;
};

using ReadBytes = std::function<std::vector<uint8_t>()>;

/** `key` names the GLB. Characters with the same key share its GPU data. */
struct CharacterAsset {
  std::string key;
  ModelDescription description;
  Profile profile;
  ReadBytes read;
};

struct AccessoryAsset {
  std::string key;
  AssetDefaults defaults;
  std::optional<Dynamics> dynamics;
  ReadBytes read;
};

struct PartAsset {
  std::string key;
  PartDescription description;
  ReadBytes read;
};

/** An accessory in its slot, with what is different from its defaults. */
struct WornAsset {
  std::string slot;
  AccessoryAsset asset;
  std::string anchor;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  Transition transition = Transition::Instant;
  bool visible = true;
  std::optional<Dynamics> dynamics;
  std::vector<NamedColor> colors;
};

/** All that makes a character look different from its model. */
struct SceneLook {
  std::vector<PartAsset> parts;
  Shape shape;
  std::vector<NamedColor> colors;
  std::vector<std::pair<std::string, float>> measurements;
  std::vector<WornAsset> accessories;
};

struct SceneError : std::runtime_error {
  enum class Kind { Invalid, Stale, Unsupported, Gpu };
  SceneError(Kind kind, const std::string& message) : std::runtime_error(message), kind(kind) {}
  Kind kind;
};

/** One character on show. The generation tells one model of an actor from the next. */
struct ActorRef {
  uint64_t actor;
  uint64_t generation;
};

struct ActorPlacement {
  ActorRef ref;
  PixelRect rect;
};

/**
 * Several characters, each with its own session, and the meshes they share. What a call refuses it refuses with a
 * SceneError, and then nothing has changed.
 */
class Scene {
 public:
  explicit Scene(MeshStore& store) : store_(store) {}
  Scene(const Scene&) = delete;
  Scene& operator=(const Scene&) = delete;

  /** Shows a model as a new generation. The one before stays until this has worked. What it wore is not taken over. */
  void load(ActorRef ref, const CharacterAsset& asset, const SceneLook* look = nullptr);
  /** CharacterAsset::key of what is on show. */
  const std::string& characterKey(ActorRef ref) { return current(ref).key; }
  /** Replaces the whole look, with the accessories. */
  void dress(ActorRef ref, const SceneLook& look);
  /** Does nothing when the generation is not the current one. */
  void unload(ActorRef ref);

  void setActivity(ActorRef ref, Activity activity);
  PlayResult play(ActorRef ref, Motion motion);
  void setReducedMotion(ActorRef ref, bool reduced);
  /** In degrees. See Controller::setFacing. */
  void setFacing(ActorRef ref, float yaw, float pitch);
  /** Replaces what is in the slot. */
  void equip(ActorRef ref, const std::string& slot, const AccessoryAsset& asset);
  /** False when the slot is empty. */
  bool remove(ActorRef ref, const std::string& slot);

  /** Checks the placements and moves the clock of the actors in them. The others stand still. */
  void tick(const std::vector<ActorPlacement>& placements, float dt);
  /** The later placement is in front. */
  std::vector<View> views(const std::vector<ActorPlacement>& placements, ClipDepth clip);

 private:
  struct Mesh {
    MeshStore& store;
    int id;
    std::vector<PrimitiveLook> looks;
    Mesh(MeshStore& store, const ModelData& data);
    ~Mesh() { store.release(id); }
    Mesh(const Mesh&) = delete;
    Mesh& operator=(const Mesh&) = delete;
  };
  using MeshRef = std::shared_ptr<const Mesh>;

  using FileRef = std::shared_ptr<const ModelAsset>;

  /** A part that is worn. Its place in the list, from 1, is Part::id. */
  struct PartMesh {
    FileRef file;
    MeshRef mesh;
  };

  struct Worn {
    int handle;
    std::string key;
    MeshRef mesh;
  };

  struct Actor {
    explicit Actor(ActorRef ref);
    uint64_t generation;
    /** Null when nothing can change the shape of the model. */
    FileRef file;
    std::string key;
    MeshRef mesh;
    std::vector<PartMesh> parts;
    std::vector<Worn> worn;
    std::map<std::string, int> slots;
    int nextAttachment = 1;
    // Last, so that it goes before what it calls back into.
    Session session;
  };

  Actor& current(ActorRef ref);
  MeshRef mesh(const std::string& key, const ModelData& data);
  /** Characters that look the same share these too. */
  FileRef file(const std::string& key, const ReadBytes& read);
  void dress(Actor& actor, const SceneLook& look);
  void wear(Actor& actor, const WornAsset& item, const ModelData* data, MeshRef mesh);

  MeshStore& store_;
  std::map<std::string, std::weak_ptr<const Mesh>> meshes_;
  std::map<std::string, std::weak_ptr<const ModelAsset>> files_;
  std::map<uint64_t, std::unique_ptr<Actor>> actors_;
};

}
