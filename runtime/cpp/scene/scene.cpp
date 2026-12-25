#include "scene.hpp"

#include <algorithm>
#include <cstdio>
#include <utility>

namespace ace {
namespace {

using Kind = SceneError::Kind;

/** Different for every actor and generation, so that two of the same model do not move in step. */
uint64_t seedOf(ActorRef ref) {
  uint64_t x = ref.actor * 0x9E3779B97F4A7C15u + ref.generation;
  x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9u;
  x = (x ^ (x >> 27)) * 0x94D049BB133111EBu;
  return x ^ (x >> 31);
}

void check(const LoadResult& r, const std::string& key) {
  if (r.status == LoadStatus::Ok) return;
  throw SceneError(r.status == LoadStatus::UnsupportedModel ? Kind::Unsupported : Kind::Invalid, key + ": " + r.message);
}

/** The name of a mesh in a shape. The weights are written out, so two looks share one only when they are the same. */
std::string shaped(std::string key, const ModelData& data, const Shape& shape) {
  for (const std::string& target : data.targets) {
    for (const auto& [name, weight] : shape) {
      if (name != target || weight == 0.0f) continue;
      char text[32];
      std::snprintf(text, sizeof text, "=%a;", double(weight));
      key += "|" + target + text;
    }
  }
  return key;
}

/** Two characters may have other numbers for the expressions of the same part. */
std::string bound(std::string key, const std::vector<Binding>& bindings) {
  for (const Binding& b : bindings) key += "#" + std::to_string(b.face);
  return key;
}

/** The colors of an accessory. Unlike those of a character, every one has to be there. */
std::vector<MaterialOverride> colorsOf(const WornAsset& item, const std::vector<std::string>& materials) {
  for (const NamedColor& c : item.colors) {
    const auto n = std::count(materials.begin(), materials.end(), c.material);
    if (n != 1) throw SceneError(Kind::Invalid, item.asset.key + (n ? " has more than one material " : " has no material ") + c.material);
  }
  return resolveColors(item.colors, materials);
}

}

Scene::Mesh::Mesh(MeshStore& store, const ModelData& data) : store(store), id(store.upload(data)) {
  if (!id) throw SceneError(Kind::Gpu, "the model could not be uploaded to the GPU");
  for (const Primitive& p : data.primitives) looks.push_back(lookOf(p));
}

Scene::Actor::Actor(ActorRef ref)
    : generation(ref.generation), session(seedOf(ref), [this](int handle) {
        std::erase_if(worn, [&](const Worn& w) { return w.handle == handle; });
      }) {}

Scene::MeshRef Scene::mesh(const std::string& key, const ModelData& data) {
  std::erase_if(meshes_, [](const auto& entry) { return entry.second.expired(); });
  std::weak_ptr<const Mesh>& known = meshes_[key];
  MeshRef mesh = known.lock();
  if (!mesh) known = mesh = std::make_shared<const Mesh>(store_, data);
  return mesh;
}

Scene::FileRef Scene::file(const std::string& key, const ReadBytes& read) {
  std::erase_if(files_, [](const auto& entry) { return entry.second.expired(); });
  if (auto it = files_.find(key); it != files_.end()) return it->second.lock();
  auto bytes = std::make_shared<const std::vector<uint8_t>>(read());
  auto file = std::make_shared<ModelAsset>();
  check(parseModel({bytes, bytes->data()}, bytes->size(), *file), key);
  files_[key] = file;
  return file;
}

Scene::Actor& Scene::current(ActorRef ref) {
  auto it = actors_.find(ref.actor);
  if (it == actors_.end() || it->second->generation != ref.generation) {
    throw SceneError(Kind::Stale, "this generation of the actor is not on show");
  }
  return *it->second;
}

void Scene::load(ActorRef ref, const CharacterAsset& asset, const SceneLook* look) {
  auto it = actors_.find(ref.actor);
  if (it != actors_.end() && it->second->generation >= ref.generation) {
    throw SceneError(Kind::Stale, "the actor already shows this generation or a later one");
  }
  auto actor = std::make_unique<Actor>(ref);
  actor->key = asset.key;
  FileRef model = file("character/" + asset.key, asset.read);
  ModelData data;
  check(bindModel(*model, asset.description.bindings, asset.description.anchors, {}, data), asset.key);
  // With a look its mesh comes in a moment, and in another shape.
  if (!look) actor->mesh = mesh("character/" + asset.key, data);
  actor->session.setModel(data, asset.description);
  actor->session.setProfile(asset.profile);
  if (look) {
    actor->file = std::move(model);
    dress(*actor, *look);
  }
  actors_[ref.actor] = std::move(actor);
}

void Scene::dress(ActorRef ref, const SceneLook& look) {
  Actor& actor = current(ref);
  if (!actor.file) throw SceneError(Kind::Unsupported, "this character has no parts, colors or shapes to change");
  dress(actor, look);
}

void Scene::dress(Actor& actor, const SceneLook& look) {
  // First everything that can fail, next to what is on show.
  Session& session = actor.session;
  const ModelDescription& description = session.description();
  ModelData body;
  check(bindModel(*actor.file, description.bindings, description.anchors, look.shape, body), actor.key);
  MeshRef bodyMesh = mesh(shaped("character/" + actor.key, body, look.shape), body);
  std::vector<PartMesh> meshes;
  std::vector<Part> parts;
  for (const PartAsset& p : look.parts) {
    const std::string key = "part/" + p.key;
    FileRef model = file(key, p.read);
    ModelData data;
    check(bindModel(*model, p.description.bindings, {}, look.shape, data), p.key);
    parts.push_back(makePart(int(parts.size()) + 1, data, p.description, session.frame()));
    meshes.push_back({std::move(model), mesh(shaped(bound(key, p.description.bindings), data, look.shape), data)});
  }
  struct Ready {
    ModelData data;
    MeshRef mesh;
  };
  std::vector<Ready> accessories;
  if (look.accessories.size() > kMaxBaseAttachments) throw SceneError(Kind::Unsupported, "more than 16 accessories are worn");
  for (const WornAsset& item : look.accessories) {
    const std::vector<std::string>& anchors = session.anchorNames();
    if (std::find(anchors.begin(), anchors.end(), item.anchor) == anchors.end()) {
      throw SceneError(Kind::Unsupported, "this model has no anchor " + item.anchor);
    }
    const std::vector<uint8_t> bytes = item.asset.read();
    Ready& ready = accessories.emplace_back();
    check(loadAccessory(bytes.data(), bytes.size(), ready.data), item.asset.key);
    colorsOf(item, ready.data.materials);
    ready.mesh = mesh("accessory/" + item.asset.key, ready.data);
  }

  for (const auto& [slot, id] : std::exchange(actor.slots, {})) session.detach(id);
  if (bodyMesh != actor.mesh) session.setShape(body);
  actor.mesh = std::move(bodyMesh);
  actor.parts = std::move(meshes);
  session.setMeasurements(look.measurements);
  session.setParts(std::move(parts));
  session.setColors(look.colors);
  for (size_t i = 0; i < accessories.size(); i++) wear(actor, look.accessories[i], &accessories[i].data, std::move(accessories[i].mesh));
}

void Scene::unload(ActorRef ref) {
  auto it = actors_.find(ref.actor);
  if (it != actors_.end() && it->second->generation == ref.generation) actors_.erase(it);
}

void Scene::setActivity(ActorRef ref, Activity activity) { current(ref).session.setActivity(activity); }

PlayResult Scene::play(ActorRef ref, Motion motion) { return current(ref).session.play(motion, 1.0f, 1.0f); }

void Scene::setReducedMotion(ActorRef ref, bool reduced) { current(ref).session.setReducedMotion(reduced); }

void Scene::setFacing(ActorRef ref, float yaw, float pitch) { current(ref).session.setFacing(yaw, pitch); }

void Scene::equip(ActorRef ref, const std::string& slot, const AccessoryAsset& asset) {
  Actor& actor = current(ref);
  if (asset.defaults.anchor.empty()) throw SceneError(Kind::Invalid, asset.key + " names no anchor");
  WornAsset item{slot, asset, asset.defaults.anchor, asset.defaults.transform, asset.defaults.follow, Transition::Instant, true,
                 asset.dynamics, {}};
  const bool known = std::any_of(actor.worn.begin(), actor.worn.end(), [&](const Worn& w) { return w.key == asset.key; });
  if (known) return wear(actor, item, nullptr, nullptr);
  const std::vector<uint8_t> bytes = asset.read();
  ModelData data;
  check(loadAccessory(bytes.data(), bytes.size(), data), asset.key);
  MeshRef uploaded = mesh("accessory/" + asset.key, data);
  wear(actor, item, &data, std::move(uploaded));
}

/** `data` and `mesh` are only needed when the actor does not wear the asset yet. */
void Scene::wear(Actor& actor, const WornAsset& item, const ModelData* data, MeshRef mesh) {
  const std::string& key = item.asset.key;
  auto known = std::find_if(actor.worn.begin(), actor.worn.end(), [&](const Worn& w) { return w.key == key; });
  int handle = known == actor.worn.end() ? 0 : known->handle;
  if (!handle) {
    handle = actor.session.addAsset(item.asset.defaults, *data, false);
    if (!handle) throw SceneError(Kind::Unsupported, "more than 32 accessories are alive");
    actor.worn.push_back({handle, key, std::move(mesh)});
  }
  AttachSpec spec;
  spec.asset = handle;
  spec.anchor = item.anchor;
  spec.slot = item.slot;
  spec.transform = item.transform;
  spec.follow = item.follow;
  spec.visible = item.visible;
  spec.transition = item.transition;
  spec.materials = colorsOf(item, *actor.session.assetMaterials(handle));
  spec.dynamics = item.dynamics;
  const int id = actor.nextAttachment++;
  // When this fails, nothing uses a new asset, and the session has already let go of it.
  switch (actor.session.attach(id, spec)) {
    case AttachStatus::Ok: break;
    case AttachStatus::UnknownAnchor: throw SceneError(Kind::Unsupported, "this model has no anchor " + spec.anchor);
    case AttachStatus::UnknownAsset: throw SceneError(Kind::Invalid, "the accessory is no longer loaded");
    case AttachStatus::LimitExceeded: throw SceneError(Kind::Unsupported, "more than 16 accessories are worn");
  }
  actor.slots[item.slot] = id;
}

bool Scene::remove(ActorRef ref, const std::string& slot) {
  Actor& actor = current(ref);
  auto it = actor.slots.find(slot);
  if (it == actor.slots.end()) return false;
  actor.session.detach(it->second);
  actor.slots.erase(it);
  return true;
}

void Scene::tick(const std::vector<ActorPlacement>& placements, float dt) {
  std::vector<Actor*> actors;
  for (const ActorPlacement& p : placements) {
    if (p.rect.w <= 0 || p.rect.h <= 0) throw SceneError(Kind::Invalid, "a placement is empty");
    Actor* actor = &current(p.ref);
    if (std::find(actors.begin(), actors.end(), actor) != actors.end()) {
      throw SceneError(Kind::Invalid, "an actor is placed twice");
    }
    actors.push_back(actor);
  }
  for (Actor* actor : actors) {
    actor->session.tick(dt);
    actor->session.takeEvents();  // Nobody reads them here, and they would pile up.
  }
}

std::vector<View> Scene::views(const std::vector<ActorPlacement>& placements, ClipDepth clip) {
  std::vector<View> out;
  for (size_t i = 0; i < placements.size(); i++) {
    const PixelRect& rect = placements[i].rect;
    const Actor& actor = current(placements[i].ref);
    const RenderSnapshot s = actor.session.snapshot();
    std::vector<DrawItem> items{{actor.mesh->id, &actor.mesh->looks, s.root, s.face, &s.materials}};
    for (const PartItem& p : s.parts) {
      const MeshRef& mesh = actor.parts[size_t(p.part) - 1].mesh;
      items.push_back({mesh->id, &mesh->looks, s.root, s.face, &p.materials, &p.hidden});
    }
    for (const RenderItem& r : s.items) {
      auto worn = std::find_if(actor.worn.begin(), actor.worn.end(), [&](const Worn& w) { return w.handle == r.asset; });
      if (worn != actor.worn.end()) items.push_back({worn->mesh->id, &worn->mesh->looks, r.matrix, nullptr, &r.materials});
    }
    const Ortho o = framing(s, float(rect.w) / float(rect.h));
    out.push_back(makeView(rect, viewProjection(o, clip, int(i), int(placements.size())), items));
  }
  return out;
}

}
