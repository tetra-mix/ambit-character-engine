//! Several characters, each with its own session, and the meshes they share.

use std::collections::HashMap;
use std::path::Path;
use std::rc::{Rc, Weak};

use ambit_core::appearance::{MaterialOverride, NamedColor, Part, resolve_colors};
use ambit_core::attachment::{AttachError, AttachSpec, MAX_BASE_ATTACHMENTS};
use ambit_core::model::{Binding, MAX_MODEL_BYTES, ModelAsset, ModelData, Shape};
use ambit_core::motion::{Activity, FACE_COUNT, Motion};
use ambit_core::player::{Bend, PlayResult};
use ambit_core::reaction::Reaction;
use ambit_core::session::{MAX_ASSET_BYTES, Session, load_accessory};
use ambit_core::view::{Camera, MeshRef, PixelRect, Shadow, View, character_view};

use crate::error::{Error, Result, Status};
use crate::package::{AccessoryPackage, CharacterPackage, Look, WornAccessory, read_file};

/** The standard expression that closes both eyes. */
const EYELIDS: &str = "eyelids";

/** Where meshes are made. The scene knows nothing else about the GPU. */
pub trait MeshStore {
    type Mesh;
    fn upload(&self, data: &ModelData) -> Result<Self::Mesh>;
}

/** One character on show. The generation tells one model of an actor from the next. */
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ActorRef {
    pub actor: u64,
    pub generation: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ActorPlacement {
    pub actor: ActorRef,
    pub rect: PixelRect,
}

struct Worn<M> {
    handle: i32,
    key: String,
    mesh: Rc<M>,
}

struct Actor<M> {
    generation: u64,
    /** The ID of the package. */
    key: String,
    /** None when nothing can change the shape of the model. */
    file: Option<Rc<ModelAsset>>,
    mesh: Rc<M>,
    /** Those that are on. The place in the list, from 1, is `Part::id`. Their files stay for the next change of shape. */
    parts: Vec<(Rc<ModelAsset>, Rc<M>)>,
    worn: Vec<Worn<M>>,
    slots: HashMap<String, i32>,
    last_attachment: i32,
    shadow: Shadow,
    session: Session,
}

/** What characters that look the same share. It goes with the last one that uses it. */
struct Library<S: MeshStore> {
    store: S,
    meshes: HashMap<String, Weak<S::Mesh>>,
    files: HashMap<String, Weak<ModelAsset>>,
}

/** A look with everything done that can fail. */
struct Ready<'a, M> {
    body: ModelData,
    mesh: Rc<M>,
    parts: Vec<Part>,
    meshes: Vec<(Rc<ModelAsset>, Rc<M>)>,
    accessories: Vec<(ModelData, Rc<M>)>,
    look: &'a Look<'a>,
}

/** What a call refuses it refuses with an error, and then nothing has changed. */
pub struct Scene<S: MeshStore> {
    library: Library<S>,
    actors: HashMap<u64, Actor<S::Mesh>>,
}

/** Different for every actor and generation, so that two of the same model do not move in step. */
fn seed_of(a: ActorRef) -> u64 {
    let mut x = a.actor.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(a.generation);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

/** The name of a mesh in a shape. The weights are in it, so two looks share one only when they are the same. */
fn shaped(mut key: String, data: &ModelData, shape: &Shape) -> String {
    for target in &data.targets {
        for (_, weight) in shape.iter().filter(|(name, _)| name == target) {
            key += &format!("|{target}={:x}", weight.to_bits());
        }
    }
    key
}

/** Two characters may have other numbers for the expressions of the same part, or only some of them. */
fn bound(key: &str, bindings: &[Binding]) -> String {
    bindings.iter().fold(key.to_string(), |key, b| format!("{key}#{}{:?}{:?}", b.face, b.node, b.target))
}

/** The colors of an accessory. Unlike those of a character, every one has to be there. */
fn colors_of(key: &str, colors: &[NamedColor], materials: &[String]) -> Result<Vec<MaterialOverride>> {
    for c in colors {
        let why = match materials.iter().filter(|m| **m == c.material).count() {
            1 => continue,
            0 => "has no material",
            _ => "has more than one material",
        };
        return Err(Error::invalid(format!("{key} {why} {}", c.material)));
    }
    Ok(resolve_colors(colors, materials))
}

fn started(result: PlayResult, what: &str) -> Result<()> {
    match result {
        PlayResult::Started => Ok(()),
        PlayResult::Unsupported => Err(Error::unsupported(format!("this model cannot play {what}"))),
        PlayResult::Blocked => Err(Error::new(Status::Blocked, format!("{what} cannot start now"))),
    }
}

fn accessory_data(package: &AccessoryPackage) -> Result<ModelData> {
    let (_, data) = load_accessory(read_file(&package.model, MAX_ASSET_BYTES)?).map_err(|e| Error::from(e).at(&package.id))?;
    Ok(data)
}

impl<S: MeshStore> Library<S> {
    fn mesh(&mut self, key: String, data: &ModelData) -> Result<Rc<S::Mesh>> {
        if let Some(mesh) = self.meshes.get(&key).and_then(Weak::upgrade) {
            return Ok(mesh);
        }
        self.meshes.retain(|_, mesh| mesh.strong_count() > 0);
        let mesh = Rc::new(self.store.upload(data)?);
        self.meshes.insert(key, Rc::downgrade(&mesh));
        Ok(mesh)
    }

    fn file(&mut self, key: &str, path: &Path, limit: usize) -> Result<Rc<ModelAsset>> {
        if let Some(file) = self.files.get(key).and_then(Weak::upgrade) {
            return Ok(file);
        }
        self.files.retain(|_, file| file.strong_count() > 0);
        let file = Rc::new(ModelAsset::parse(read_file(path, limit)?).map_err(|e| Error::from(e).at(key))?);
        self.files.insert(key.into(), Rc::downgrade(&file));
        Ok(file)
    }

    /** `session` already shows the model without the look. */
    fn prepare<'a>(&mut self, key: &str, file: &ModelAsset, session: &Session, look: &'a Look<'a>) -> Result<Ready<'a, S::Mesh>> {
        let d = session.description();
        let bind = |file: &ModelAsset, bindings: &[Binding], anchors: &[_], key: &str| {
            file.bind(bindings, anchors, &look.shape, &mut Vec::new()).map_err(|e| Error::from(e).at(key))
        };
        let body = bind(file, &d.bindings, &d.anchors, key)?;
        let mesh = self.mesh(shaped(format!("character/{key}"), &body, &look.shape), &body)?;
        let (mut parts, mut meshes) = (Vec::new(), Vec::new());
        for (i, p) in look.parts.iter().enumerate() {
            let key = format!("part/{}", p.package.id);
            let file = self.file(&key, &p.package.model, MAX_ASSET_BYTES)?;
            let data = bind(&file, &p.description.bindings, &[], &p.package.id)?;
            parts.push(Part::new(i as i32 + 1, &data, &p.description, session.frame()));
            let mesh = self.mesh(shaped(bound(&key, &p.description.bindings), &data, &look.shape), &data)?;
            meshes.push((file, mesh));
        }
        if look.accessories.len() > MAX_BASE_ATTACHMENTS {
            return Err(Error::unsupported("more than 16 accessories are worn"));
        }
        let mut accessories = Vec::new();
        for WornAccessory { package, spec, colors } in &look.accessories {
            if !session.anchor_names().contains(&spec.anchor) {
                return Err(Error::unsupported(format!("this model has no anchor {}", spec.anchor)));
            }
            let data = accessory_data(package)?;
            colors_of(&package.id, colors, &data.materials)?;
            let mesh = self.mesh(format!("accessory/{}", package.id), &data)?;
            accessories.push((data, mesh));
        }
        Ok(Ready { body, mesh, parts, meshes, accessories, look })
    }
}

impl<M> Actor<M> {
    fn put_on(&mut self, ready: Ready<M>) -> Result<()> {
        for (_, id) in std::mem::take(&mut self.slots) {
            self.session.detach(id);
        }
        self.forget();
        self.session.set_shape(&ready.body);
        self.mesh = ready.mesh;
        self.parts = ready.meshes;
        self.session.set_measurements(ready.look.measurements.clone());
        self.session.set_parts(ready.parts);
        self.session.set_colors(ready.look.colors.clone());
        for (item, asset) in ready.look.accessories.iter().zip(ready.accessories) {
            self.wear(item.package, item.spec.clone(), &item.colors, Some(asset))?;
        }
        Ok(())
    }

    fn wears(&self, key: &str) -> bool {
        self.worn.iter().any(|w| w.key == key)
    }

    /** `asset` is only needed when the actor does not wear it yet. */
    fn wear(
        &mut self,
        package: &AccessoryPackage,
        spec: AttachSpec,
        colors: &[NamedColor],
        asset: Option<(ModelData, Rc<M>)>,
    ) -> Result<()> {
        let key = &package.id;
        let known = self.worn.iter().find(|w| w.key == *key).map(|w| w.handle);
        let handle = match (known, asset) {
            (Some(handle), _) => handle,
            (None, Some((data, mesh))) => {
                let mut handle = self.session.add_asset(package.defaults.clone(), &data, false);
                if handle.is_none() {
                    // What was taken off leaves with the clock, and that stands still while the actor is not placed.
                    self.worn.iter().for_each(|w| self.session.drop_leaving(w.handle));
                    self.forget();
                    handle = self.session.add_asset(package.defaults.clone(), &data, false);
                }
                let handle = handle.ok_or_else(|| Error::unsupported("more than 32 accessories are alive"))?;
                self.worn.push(Worn { handle, key: key.clone(), mesh });
                handle
            }
            (None, None) => return Err(Error::invalid(format!("{key} is not loaded"))),
        };
        let materials = colors_of(key, colors, self.session.attachments().material_names(handle).unwrap_or_default())?;
        let (anchor, slot) = (spec.anchor.clone(), spec.slot.clone());
        self.last_attachment += 1;
        let result = self.session.attach(self.last_attachment, AttachSpec { asset: handle, materials, ..spec });
        // When that has failed, nothing uses a new asset, and the session has let go of it.
        self.forget();
        result.map_err(|e| match e {
            AttachError::UnknownAnchor => Error::unsupported(format!("this model has no anchor {anchor}")),
            AttachError::UnknownAsset => Error::invalid("the accessory is no longer loaded"),
            AttachError::LimitExceeded => Error::unsupported("more than 16 accessories are worn"),
        })?;
        self.slots.insert(slot, self.last_attachment);
        Ok(())
    }

    /** Lets go of the meshes that the session does not need any more. */
    fn forget(&mut self) {
        let released = self.session.take_released();
        self.worn.retain(|w| !released.contains(&w.handle));
    }
}

impl<S: MeshStore> Scene<S>
where
    for<'a> &'a S::Mesh: MeshRef,
{
    pub fn new(store: S) -> Self {
        Self { library: Library { store, meshes: HashMap::new(), files: HashMap::new() }, actors: HashMap::new() }
    }

    fn actor(&self, a: ActorRef) -> Result<&Actor<S::Mesh>> {
        self.actors
            .get(&a.actor)
            .filter(|actor| actor.generation == a.generation)
            .ok_or_else(|| Error::new(Status::Stale, "this generation of the actor is not on show"))
    }
    fn actor_mut(&mut self, a: ActorRef) -> Result<&mut Actor<S::Mesh>> {
        self.actor(a)?;
        Ok(self.actors.get_mut(&a.actor).expect("found above"))
    }

    /** Shows a model as a new generation. The one before stays until this has worked. What it wore is not taken over. */
    pub fn load(&mut self, a: ActorRef, package: &CharacterPackage, look: Option<&Look>) -> Result<()> {
        if self.actors.get(&a.actor).is_some_and(|actor| actor.generation >= a.generation) {
            return Err(Error::new(Status::Stale, "the actor already shows this generation or a later one"));
        }
        let key = package.id.clone();
        let file = self.library.file(&format!("character/{key}"), &package.model, MAX_MODEL_BYTES)?;
        let d = &package.description;
        let data = file.bind(&d.bindings, &d.anchors, &Vec::new(), &mut Vec::new()).map_err(|e| Error::from(e).at(&key))?;
        let mut session = Session::new(seed_of(a));
        session.set_model(&data, d.clone());
        session.set_profile(package.profile);
        let ready = look.map(|look| self.library.prepare(&key, &file, &session, look)).transpose()?;
        let mesh = match &ready {
            Some(ready) => ready.mesh.clone(),
            None => self.library.mesh(format!("character/{key}"), &data)?,
        };
        let mut actor = Actor {
            generation: a.generation,
            key,
            file: look.is_some().then_some(file),
            mesh,
            parts: Vec::new(),
            worn: Vec::new(),
            slots: HashMap::new(),
            last_attachment: 0,
            shadow: Shadow::default(),
            session,
        };
        if let Some(ready) = ready {
            actor.put_on(ready)?;
        }
        self.actors.insert(a.actor, actor);
        Ok(())
    }

    /** The ID of the package that is on show. */
    pub fn character(&self, a: ActorRef) -> Result<&str> {
        Ok(&self.actor(a)?.key)
    }

    /** Replaces the whole look, with the accessories. */
    pub fn dress(&mut self, a: ActorRef, look: &Look) -> Result<()> {
        self.actor(a)?;
        let actor = self.actors.get_mut(&a.actor).expect("found above");
        let Some(file) = &actor.file else {
            return Err(Error::unsupported("this character has no parts, colors or shapes to change"));
        };
        let ready = self.library.prepare(&actor.key, file, &actor.session, look)?;
        actor.put_on(ready)
    }

    /** Does nothing when the generation is not the current one. */
    pub fn unload(&mut self, a: ActorRef) {
        if self.actor(a).is_ok() {
            self.actors.remove(&a.actor);
        }
    }

    pub fn set_activity(&mut self, a: ActorRef, activity: Activity) -> Result<()> {
        self.actor_mut(a)?.session.set_activity(activity);
        Ok(())
    }
    pub fn play(&mut self, a: ActorRef, motion: Motion) -> Result<()> {
        started(self.actor_mut(a)?.session.play(motion, 1.0, 1.0), motion.name())
    }
    /** See `Controller::react`. */
    pub fn react(&mut self, a: ActorRef, reaction: Reaction, strength: f32) -> Result<()> {
        started(self.actor_mut(a)?.session.react(reaction, strength), &format!("{reaction:?}"))
    }
    pub fn set_reduced_motion(&mut self, a: ActorRef, reduced: bool) -> Result<()> {
        self.actor_mut(a)?.session.set_reduced_motion(reduced);
        Ok(())
    }
    /** See `Controller::set_gestures`. */
    pub fn set_gestures(&mut self, a: ActorRef, on: bool) -> Result<()> {
        self.actor_mut(a)?.session.set_gestures(on);
        Ok(())
    }
    /** In degrees. See `Controller::set_facing`. */
    pub fn set_facing(&mut self, a: ActorRef, yaw: f32, pitch: f32) -> Result<()> {
        self.actor_mut(a)?.session.set_facing(yaw, pitch);
        Ok(())
    }

    /** See `Controller::set_bend`. */
    pub fn set_bend(&mut self, a: ActorRef, bend: Bend) -> Result<()> {
        self.actor_mut(a)?.session.set_bend(bend);
        Ok(())
    }
    /** Stays until the next call. */
    pub fn set_shadow(&mut self, a: ActorRef, shadow: Shadow) -> Result<()> {
        self.actor_mut(a)?.shadow = shadow;
        Ok(())
    }
    /** Holds an expression, or lets go of it. `EYELIDS` is both of them. */
    pub fn set_expression(&mut self, a: ActorRef, name: &str, weight: Option<f32>) -> Result<()> {
        let session = &mut self.actor_mut(a)?.session;
        let own = session.description().expressions.iter().position(|own| own == name).map(|i| FACE_COUNT + i);
        let faces = match own {
            Some(face) => face..face + 1,
            None if name == EYELIDS => 0..2,
            None => return Err(Error::unsupported(format!("this character has no expression {name}"))),
        };
        if !faces.clone().all(|face| session.supports_expression(face)) {
            // One that is held can be let go of also after the part that has it was taken off.
            if weight.is_none() {
                faces.for_each(|face| _ = session.set_expression(face, None));
            }
            return Err(Error::unsupported(format!("this model cannot show {name}")));
        }
        for face in faces {
            session.set_expression(face, weight);
        }
        Ok(())
    }

    /** Replaces what is in the slot. */
    pub fn equip(&mut self, a: ActorRef, slot: &str, package: &AccessoryPackage) -> Result<()> {
        let known = self.actor(a)?.wears(&package.id);
        if package.defaults.anchor.is_empty() {
            return Err(Error::invalid(format!("{} names no anchor", package.id)));
        }
        let asset = if known {
            None
        } else {
            let data = accessory_data(package)?;
            let mesh = self.library.mesh(format!("accessory/{}", package.id), &data)?;
            Some((data, mesh))
        };
        self.actor_mut(a)?.wear(package, package.spec(slot), &[], asset)
    }
    /** False when the slot is empty. */
    pub fn remove(&mut self, a: ActorRef, slot: &str) -> Result<bool> {
        let actor = self.actor_mut(a)?;
        let Some(id) = actor.slots.remove(slot) else { return Ok(false) };
        actor.session.detach(id);
        actor.forget();
        Ok(true)
    }

    /** Checks the placements and moves the clock of the actors in them. The others stand still. */
    pub fn tick(&mut self, placements: &[ActorPlacement], dt: f32) -> Result<()> {
        for (i, p) in placements.iter().enumerate() {
            if p.rect.w <= 0 || p.rect.h <= 0 {
                return Err(Error::invalid("a placement is empty"));
            }
            self.actor(p.actor)?;
            if placements[..i].iter().any(|other| other.actor == p.actor) {
                return Err(Error::invalid("an actor is placed twice"));
            }
        }
        for p in placements {
            let actor = self.actor_mut(p.actor)?;
            actor.session.tick(dt);
            // Nobody reads the events here, and they would pile up.
            actor.session.take_events();
            actor.forget();
        }
        Ok(())
    }

    /** The later placement is in front. */
    pub fn views(&self, placements: &[ActorPlacement]) -> Result<Vec<View<&S::Mesh>>> {
        let view = |(i, p): (usize, &ActorPlacement)| {
            let actor = self.actor(p.actor)?;
            let part = |id: i32| actor.parts.get(id as usize - 1).map(|(_, mesh)| &**mesh);
            let item = |handle: i32| actor.worn.iter().find(|w| w.handle == handle).map(|w| &*w.mesh);
            let place = (i, placements.len());
            let state = actor.session.state();
            let shadow = Shadow { ground: actor.shadow.ground.under(state.lift), ..actor.shadow };
            let view = character_view(&state, p.rect, place, &Camera::default(), &*actor.mesh, part, item);
            Ok(View { shadow, ..view })
        };
        placements.iter().enumerate().map(view).collect()
    }
}
