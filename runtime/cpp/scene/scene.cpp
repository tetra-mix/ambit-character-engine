#include "scene.hpp"

#include <algorithm>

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
  std::weak_ptr<const Mesh>& known = meshes_[key];
  MeshRef mesh = known.lock();
  if (!mesh) known = mesh = std::make_shared<const Mesh>(store_, data);
  return mesh;
}

Scene::Actor& Scene::current(ActorRef ref) {
  auto it = actors_.find(ref.actor);
  if (it == actors_.end() || it->second->generation != ref.generation) {
    throw SceneError(Kind::Stale, "this generation of the actor is not on show");
  }
  return *it->second;
}

void Scene::load(ActorRef ref, const CharacterAsset& asset) {
  auto it = actors_.find(ref.actor);
  if (it != actors_.end() && it->second->generation >= ref.generation) {
    throw SceneError(Kind::Stale, "the actor already shows this generation or a later one");
  }
  const std::vector<uint8_t> bytes = asset.read();
  ModelData data;
  check(loadModel(bytes.data(), bytes.size(), asset.description.bindings, data, asset.description.anchors), asset.key);
  auto actor = std::make_unique<Actor>(ref);
  actor->mesh = mesh("character/" + asset.key, data);
  actor->session.setModel(data, asset.description);
  actor->session.setProfile(asset.profile);
  actors_[ref.actor] = std::move(actor);
}

void Scene::unload(ActorRef ref) {
  auto it = actors_.find(ref.actor);
  if (it != actors_.end() && it->second->generation == ref.generation) actors_.erase(it);
}

void Scene::setActivity(ActorRef ref, Activity activity) { current(ref).session.setActivity(activity); }

PlayResult Scene::play(ActorRef ref, Motion motion) { return current(ref).session.play(motion, 1.0f, 1.0f); }

void Scene::setReducedMotion(ActorRef ref, bool reduced) { current(ref).session.setReducedMotion(reduced); }

void Scene::equip(ActorRef ref, const std::string& slot, const AccessoryAsset& asset) {
  Actor& actor = current(ref);
  if (asset.defaults.anchor.empty()) throw SceneError(Kind::Invalid, asset.key + " names no anchor");
  auto known = std::find_if(actor.worn.begin(), actor.worn.end(), [&](const Worn& w) { return w.key == asset.key; });
  int handle = known == actor.worn.end() ? 0 : known->handle;
  if (!handle) {
    const std::vector<uint8_t> bytes = asset.read();
    ModelData data;
    check(loadAccessory(bytes.data(), bytes.size(), data), asset.key);
    MeshRef uploaded = mesh("accessory/" + asset.key, data);
    handle = actor.session.addAsset(asset.defaults, data, false);
    if (!handle) throw SceneError(Kind::Unsupported, "more than 32 accessories are alive");
    actor.worn.push_back({handle, asset.key, std::move(uploaded)});
  }
  AttachSpec spec;
  spec.asset = handle;
  spec.anchor = asset.defaults.anchor;
  spec.slot = slot;
  spec.transform = asset.defaults.transform;
  spec.follow = asset.defaults.follow;
  spec.dynamics = asset.dynamics;
  const int id = actor.nextAttachment++;
  // When this fails, nothing uses a new asset, and the session has already let go of it.
  switch (actor.session.attach(id, spec)) {
    case AttachStatus::Ok: break;
    case AttachStatus::UnknownAnchor: throw SceneError(Kind::Unsupported, "this model has no anchor " + spec.anchor);
    case AttachStatus::UnknownAsset: throw SceneError(Kind::Invalid, "the accessory is no longer loaded");
    case AttachStatus::LimitExceeded: throw SceneError(Kind::Unsupported, "more than 16 accessories are worn");
  }
  actor.slots[slot] = id;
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
    std::vector<DrawItem> items{{actor.mesh->id, &actor.mesh->looks, s.root, s.face}};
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
