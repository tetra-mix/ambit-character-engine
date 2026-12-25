//! Characters, parts and accessories as an app ships them, with the same rules as src/package.ts, src/config.ts,
//! src/customization.ts, src/parts.ts and src/accessories.ts.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use ambit_core::appearance::{Cover, FollowMode, NamedColor, PartDescription, Placement, Transition};
use ambit_core::attachment::{AssetDefaults, AttachSpec, Dynamics, Fit, MAX_BASE_ATTACHMENTS};
use ambit_core::model::{AnchorSpec, Binding, MAX_EXPRESSIONS, Shape};
use ambit_core::motion::FACE_COUNT;
use ambit_core::player::Profile;
use ambit_core::session::ModelDescription;
use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::json::{ANY, Field, Object, quoted};

const MAX_MANIFEST_BYTES: usize = 1 << 20;
const MAX_COLORS: usize = 16;
const FACES: [&str; FACE_COUNT] = ["blinkLeft", "blinkRight", "browLeft", "browRight"];

pub struct Slot {
    pub name: String,
    /** The ID of the part it has by default. */
    pub part: Option<String>,
    pub required: bool,
}

pub struct Morph {
    pub name: String,
    pub target: String,
    pub min: f32,
    pub max: f32,
    pub rest: f32,
    pub measurements: Vec<(String, f32)>,
}

pub struct Material {
    pub name: String,
    /** Its name in the models. */
    pub material: String,
}

/** What can be changed about a character. What only an editor shows is checked and left out. */
pub struct Customization {
    pub family: String,
    pub slots: Vec<Slot>,
    pub morphs: Vec<Morph>,
    pub materials: Vec<Material>,
}

/** character.json. */
#[derive(Default)]
pub struct CharacterPackage {
    pub id: String,
    pub model: PathBuf,
    pub description: ModelDescription,
    pub profile: Profile,
    pub customization: Option<Customization>,
}

/** part.json. */
#[derive(Default)]
pub struct PartPackage {
    pub id: String,
    pub revision: u32,
    pub family: String,
    pub slot: String,
    pub model: PathBuf,
    /** The expressions with names of their own. In `description` the first one has the number `FACE_COUNT`. */
    pub expressions: Vec<String>,
    pub description: PartDescription,
}

/** accessory.json. */
#[derive(Default)]
pub struct AccessoryPackage {
    pub id: String,
    pub model: PathBuf,
    pub defaults: AssetDefaults,
    pub slot: Option<String>,
    pub dynamics: Option<Dynamics>,
}

impl AccessoryPackage {
    /** How it is worn when nobody says anything else. The asset gets its number later. */
    pub fn spec(&self, slot: &str) -> AttachSpec {
        let d = &self.defaults;
        AttachSpec {
            anchor: d.anchor.clone(),
            slot: slot.into(),
            transform: d.transform,
            follow: d.follow,
            transition: Transition::Instant,
            dynamics: self.dynamics,
            ..AttachSpec::default()
        }
    }
}

pub struct WornPart<'a> {
    pub package: &'a PartPackage,
    /** With the numbers the character has for its expressions. */
    pub description: PartDescription,
}

pub struct WornAccessory<'a> {
    pub package: &'a AccessoryPackage,
    /** Without the asset and the materials, which are only known once its model is loaded. */
    pub spec: AttachSpec,
    pub colors: Vec<NamedColor>,
}

/** All that makes a character look different from its model. */
#[derive(Default)]
pub struct Look<'a> {
    pub parts: Vec<WornPart<'a>>,
    pub shape: Shape,
    pub colors: Vec<NamedColor>,
    pub measurements: Vec<(String, f32)>,
    pub accessories: Vec<WornAccessory<'a>>,
}

pub fn read_file(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let failed = |why: &str| Error::invalid(format!("{} {why}", path.display()));
    let size = path.metadata().ok().filter(|m| m.is_file()).ok_or_else(|| failed("could not be opened"))?.len();
    if size > limit as u64 {
        return Err(failed(&format!("is larger than {limit} bytes")));
    }
    std::fs::read(path).map_err(|_| failed("could not be read"))
}

fn read_json(path: &Path) -> Result<Value> {
    let bytes = read_file(path, MAX_MANIFEST_BYTES)?;
    serde_json::from_slice(&bytes).map_err(|_| Error::invalid(format!("{} is not valid JSON", path.display())))
}

/** A file named by a manifest. It must be a relative path that stays below `directory`, also after following links. */
fn reference(field: &Field, directory: &Path) -> Result<PathBuf> {
    let s = field.non_empty()?;
    if s.contains([':', '\\', '?', '#', '%']) {
        return field.fail("must be a plain relative path");
    }
    let directory = if directory.as_os_str().is_empty() { Path::new(".") } else { directory };
    let base = directory.canonicalize().map_err(|_| Error::invalid(format!("{} could not be opened", directory.display())))?;
    let mut full = base.clone();
    for part in Path::new(&s).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => _ = full.pop(),
            Component::Normal(name) => {
                full.push(name);
                // What is not there cannot lead out, and fails when it is read.
                full = full.canonicalize().unwrap_or(full);
            }
            Component::RootDir | Component::Prefix(_) => return field.fail("must be a relative path"),
        }
    }
    if full == base || !full.starts_with(&base) {
        return field.fail("must stay inside the package directory");
    }
    Ok(full)
}

/** What a manifest names instead of holding it. */
fn inline_or_file(field: Field, directory: &Path, name: &str) -> Result<Value> {
    if field.value.is_string() {
        read_json(&reference(&Field::new(field.value, name), directory)?)
    } else {
        Ok(field.value.clone())
    }
}

/** A manifest, with what all kinds have already checked. */
struct Manifest<'a> {
    fields: Object<'a>,
    directory: &'a Path,
    version: u64,
    id: String,
    model: PathBuf,
}

impl<'a> Manifest<'a> {
    fn read(value: &'a Value, path: &'a Path, kind: &str, latest: u64, keys: &[&str]) -> Result<Self> {
        const COMMON: [&str; 8] = ["packageVersion", "kind", "id", "name", "model", "license", "licenseFile", "thumbnail"];
        let at = path.display().to_string();
        let fields = Field::new(value, at).object(&[&COMMON[..], keys].concat())?.in_file();
        let version = version(&fields.need("packageVersion"), latest)?;
        if fields.need("kind").value != kind {
            return fields.need("kind").fail(format!("must be \"{kind}\""));
        }
        for key in ["name", "license"] {
            fields.get(key).map_or(Ok(()), |f| f.label())?;
        }
        let directory = path.parent().unwrap_or(Path::new(""));
        for key in ["licenseFile", "thumbnail"] {
            fields.get(key).map(|f| reference(&f, directory)).transpose()?;
        }
        let id = fields.need("id").name()?;
        let model = reference(&fields.need("model"), directory)?;
        Ok(Self { fields, directory, version, id, model })
    }
}

fn version(field: &Field, latest: u64) -> Result<u64> {
    match field.value.as_f64().filter(|v| v.fract() == 0.0 && (1.0..=latest as f64).contains(v)) {
        Some(v) => Ok(v as u64),
        None if latest == 1 => field.fail("must be 1"),
        None => field.fail(format!("must be 1 to {latest}")),
    }
}

/** What is set in the object, or the default. */
fn or<'a, T>(object: &Object<'a>, key: &str, default: T, read: impl Fn(&Field<'a>) -> Result<T>) -> Result<T> {
    object.get(key).map_or(Ok(default), |f| read(&f))
}

/** Changes only what is set. */
fn placement(field: &Field, rest: Placement, position: f64) -> Result<Placement> {
    let o = field.object(&["position", "rotation", "scale"])?;
    Ok(Placement {
        position: or(&o, "position", rest.position, |f| f.vector(-position..=position))?,
        rotation: or(&o, "rotation", rest.rotation, |f| f.quaternion())?,
        scale: or(&o, "scale", rest.scale, |f| f.scale())?,
    })
}

fn profile(field: &Field) -> Result<Profile> {
    let o = field.object(&["animationSpeed", "animationIntensity", "idleFrequency", "blinkFrequency"])?;
    let d = Profile::default();
    Ok(Profile {
        speed: or(&o, "animationSpeed", d.speed, |f| f.number(0.5..=2.0))?,
        intensity: or(&o, "animationIntensity", d.intensity, |f| f.number(0.0..=1.5))?,
        idle_frequency: or(&o, "idleFrequency", d.idle_frequency, |f| f.number(0.25..=4.0))?,
        blink_frequency: or(&o, "blinkFrequency", d.blink_frequency, |f| f.number(0.25..=4.0))?,
    })
}

/** The names a character or a part adds, and all bindings. The first added name has the number `FACE_COUNT`. */
fn expressions(field: &Field, version: u64) -> Result<(Vec<String>, Vec<Binding>)> {
    let mut own = Vec::new();
    if version >= 5 {
        for key in field.map()?.keys().filter(|k| !FACES.contains(&k.as_str())) {
            own.push(Field::new(&Value::from(key.as_str()), format!("the expression name {}", quoted(key))).name()?);
        }
        if own.len() > MAX_EXPRESSIONS - FACE_COUNT {
            return field.fail("has more than 28 names of its own");
        }
    } else {
        field.object(&FACES[..if version >= 3 { 4 } else { 2 }])?;
    }
    let mut bindings = Vec::new();
    for (face, name) in FACES.into_iter().chain(own.iter().map(String::as_str)).enumerate() {
        let Some(value) = field.value.get(name) else { continue };
        for b in Field::new(value, format!("{}.{name}", field.at)).list(usize::MAX, "")? {
            let b = b.object(&["node", "target"])?;
            bindings.push(Binding { face, node: b.need("node").non_empty()?, target: b.need("target").non_empty()? });
        }
    }
    Ok((own, bindings))
}

fn anchors(field: &Field) -> Result<Vec<AnchorSpec>> {
    let anchor = |(key, a): (&String, Field)| {
        let name = Field::new(&Value::from(key.as_str()), format!("the anchor name {}", quoted(key))).text()?;
        let o = a.object(&["node", "position", "rotation"])?;
        if o.get("node").is_none() && o.get("position").is_none() {
            return a.fail("needs a node or a position");
        }
        Ok(AnchorSpec {
            name,
            node: or(&o, "node", String::new(), |f| f.non_empty())?,
            position: or(&o, "position", Default::default(), |f| f.vector(ANY))?,
            rotation: or(&o, "rotation", Default::default(), |f| f.quaternion())?,
        })
    };
    field.entries(32)?.into_iter().map(anchor).collect()
}

fn config(value: &Value) -> Result<(ModelDescription, Profile)> {
    let c = Field::new(value, "config").object(&[
        "version",
        "expressions",
        "motion",
        "anchors",
        "profile",
        "measurements",
        "accessoryOverrides",
        "overrideBlink",
    ])?;
    let version = version(&c.need("version"), 5)?;
    let since = [("anchors", 2), ("profile", 3), ("measurements", 4), ("accessoryOverrides", 4), ("overrideBlink", 5)];
    for (key, first) in since {
        if version < first && c.get(key).is_some() {
            return c.need(key).fail(format!("needs config.version {first} or later"));
        }
    }
    let mut d = ModelDescription::default();
    (d.expressions, d.bindings) = or(&c, "expressions", Default::default(), |f| expressions(f, version))?;
    if let Some(list) = c.get("overrideBlink") {
        for name in list.list(usize::MAX, "")? {
            let Some(i) = d.expressions.iter().position(|own| name.value == own) else {
                return name.fail("must be one of the character's own names in config.expressions");
            };
            d.override_blink |= 1 << (FACE_COUNT + i);
        }
    }
    if let Some(motion) = c.get("motion") {
        let m = motion.object(&["jumpHeight", "tiltDegrees"])?;
        d.config.jump_height = or(&m, "jumpHeight", d.config.jump_height, |f| f.number(0.0..=0.3))?;
        d.config.tilt_degrees = or(&m, "tiltDegrees", d.config.tilt_degrees, |f| f.number(0.0..=30.0))?;
    }
    d.anchors = or(&c, "anchors", Vec::new(), anchors)?;
    if let Some(all) = c.get("measurements") {
        for (key, value) in all.named(32)? {
            d.fit.measurements.push((key, value.number_above(0.0, 4.0)?));
        }
    }
    if let Some(all) = c.get("accessoryOverrides") {
        for (key, value) in all.entries(64)? {
            let id = Field::new(&Value::from(key.as_str()), format!("the asset ID {} in {}", quoted(key), all.at)).text()?;
            d.fit.overrides.push((id, placement(&value, Placement::default(), 1.0)?));
        }
    }
    Ok((d, or(&c, "profile", Profile::default(), profile)?))
}

fn fit(field: &Field) -> Result<Fit> {
    let f = field.object(&["measurement", "reference", "referenceHeight", "minScale", "maxScale"])?;
    let min_scale = or(&f, "minScale", 0.5, |f| f.number(0.1..=10.0))?;
    let max_scale = or(&f, "maxScale", 2.0, |f| f.number(0.1..=10.0))?;
    if max_scale < min_scale {
        return f.need("minScale").fail("must not be above maxScale");
    }
    Ok(Fit {
        measurement: f.need("measurement").name()?,
        reference: f.need("reference").number_above(0.0, 1e6)?,
        reference_height: f.need("referenceHeight").number_above(0.0, 1e6)?,
        min_scale,
        max_scale,
    })
}

fn dynamics(field: &Field) -> Result<Dynamics> {
    let o = field.object(&["frequency", "dampingRatio", "maxOffset", "maxAngle", "translationAxes", "rotationAxes"])?;
    let d = Dynamics::default();
    Ok(Dynamics {
        frequency: or(&o, "frequency", d.frequency, |f| f.number(0.5..=20.0))?,
        damping_ratio: or(&o, "dampingRatio", d.damping_ratio, |f| f.number(0.1..=2.0))?,
        max_offset: or(&o, "maxOffset", d.max_offset, |f| f.number(0.0..=0.2))?,
        max_angle: or(&o, "maxAngle", d.max_angle, |f| f.number(0.0..=45.0))?,
        translation_axes: or(&o, "translationAxes", d.translation_axes, |f| f.axes())?,
        rotation_axes: or(&o, "rotationAxes", d.rotation_axes, |f| f.axes())?,
    })
}

fn follow(field: &Field) -> Result<FollowMode> {
    field.one_of(&[("rigid", FollowMode::Rigid), ("deform", FollowMode::Deform)])
}

fn named_color(material: String, field: &Field) -> Result<NamedColor> {
    let o = field.object(&["color", "opacity"])?;
    Ok(NamedColor {
        material,
        color: o.get("color").map(|f| f.color()).transpose()?,
        opacity: o.get("opacity").map(|f| f.number(0.0..=1.0)).transpose()?,
    })
}

fn customization(value: &Value) -> Result<Customization> {
    let c = Field::new(value, "customization").object(&["version", "family", "slots", "morphs", "materials", "presets"])?;
    version(&c.need("version"), 1)?;
    let family = c.need("family").name()?;
    let entries = |key: &str, max| c.get(key).map_or(Ok(Vec::new()), |f| f.named(max));
    let label = |o: &Object| or(o, "name", (), |f| f.label());

    let mut slots: Vec<Slot> = Vec::new();
    for (name, field) in entries("slots", 16)? {
        let o = field.object(&["name", "default", "required"])?;
        label(&o)?;
        let required = or(&o, "required", false, |f| f.boolean())?;
        let part = o.get("default").filter(|f| !f.value.is_null()).map(|f| f.name()).transpose()?;
        if required && part.is_none() {
            return field.fail("is required and needs a default");
        }
        slots.push(Slot { name, part, required });
    }
    let home = |o: &Object| match o.get("slot").map(|f| f.name()).transpose()? {
        Some(slot) if !slots.iter().any(|s| s.name == slot) => {
            Err(Error::invalid(format!("{slot} is not in customization.slots")))
        }
        _ => Ok(()),
    };

    let mut morphs: Vec<Morph> = Vec::new();
    for (name, field) in entries("morphs", 64)? {
        let o = field.object(&["name", "slot", "target", "min", "max", "default", "measurements"])?;
        label(&o)?;
        home(&o)?;
        let target = o.need("target").text()?;
        let min = or(&o, "min", -1.0, |f| f.number(-4.0..=4.0))?;
        let max = or(&o, "max", 1.0, |f| f.number(-4.0..=4.0))?;
        if max <= min {
            return o.need("max").fail("must be above min");
        }
        let limits = f64::from(min)..=f64::from(max);
        let rest = or(&o, "default", None, |f| f.number(limits.clone()).map(Some))?.unwrap_or(0.0);
        if !(min..=max).contains(&rest) {
            return o.need("default").fail("is required when min to max leaves out 0");
        }
        let mut measurements = Vec::new();
        for (key, value) in or(&o, "measurements", Vec::new(), |f| f.named(32))? {
            measurements.push((key, value.number(-4.0..=4.0)?));
        }
        if morphs.iter().any(|m| m.target == target) {
            return Err(Error::invalid(format!("customization.morphs names {target} twice")));
        }
        morphs.push(Morph { name, target, min, max, rest, measurements });
    }

    let mut materials: Vec<Material> = Vec::new();
    for (name, field) in entries("materials", 32)? {
        let o = field.object(&["name", "slot", "material", "swatches"])?;
        label(&o)?;
        home(&o)?;
        let material = o.need("material").text()?;
        for swatch in or(&o, "swatches", Vec::new(), |f| f.list(64, "colors"))? {
            swatch.color()?;
        }
        if materials.iter().any(|m| m.material == material) {
            return Err(Error::invalid(format!("customization.materials names {material} twice")));
        }
        materials.push(Material { name, material });
    }

    for (_, field) in entries("presets", 64)? {
        let o = field.object(&["name", "morphs"])?;
        label(&o)?;
        for (key, value) in or(&o, "morphs", Vec::new(), |f| f.named(64))? {
            let Some(m) = morphs.iter().find(|m| m.name == key) else {
                return value.fail("is not in customization.morphs");
            };
            value.number(m.min.into()..=m.max.into())?;
        }
    }
    Ok(Customization { family, slots, morphs, materials })
}

/** These read the manifest, and the config next to it, but not the model. */
impl CharacterPackage {
    pub fn read(path: &Path) -> Result<Self> {
        let value = read_json(path)?;
        let m = Manifest::read(&value, path, "character", 2, &["config", "customization"])?;
        let rest = || {
            let read = |key: &str| m.fields.get(key).map(|f| inline_or_file(f, m.directory, key)).transpose();
            let (description, profile) = read("config")?.map_or(Ok(Default::default()), |c| config(&c))?;
            let custom = read("customization")?;
            if custom.is_some() && m.version == 1 {
                return Err(Error::invalid("customization needs packageVersion 2"));
            }
            Ok((description, profile, custom.map(|c| customization(&c)).transpose()?))
        };
        let (description, profile, customization) = rest().map_err(|e| e.at(path.display()))?;
        Ok(Self { id: m.id, model: m.model, description, profile, customization })
    }
}

impl AccessoryPackage {
    pub fn read(path: &Path) -> Result<Self> {
        let value = read_json(path)?;
        let keys = ["anchor", "slot", "followMode", "transform", "fit", "dynamics", "covers"];
        let m = Manifest::read(&value, path, "accessory", 2, &keys)?;
        let f = &m.fields;
        if m.version == 1
            && let Some(newer) = ["fit", "dynamics", "covers"].iter().find_map(|key| f.get(key))
        {
            return newer.fail("needs packageVersion 2");
        }
        Ok(Self {
            defaults: AssetDefaults {
                anchor: or(f, "anchor", String::new(), |f| f.text())?,
                transform: or(f, "transform", Placement::default(), |f| placement(f, Placement::default(), 1e6))?,
                follow: or(f, "followMode", FollowMode::Rigid, follow)?,
                key: m.id.clone(),
                fit: f.get("fit").map(|f| fit(&f)).transpose()?,
                covers: or(f, "covers", Vec::new(), |f| f.list(8, "names")?.iter().map(|n| n.name()).collect())?,
            },
            slot: f.get("slot").map(|f| f.name()).transpose()?,
            dynamics: f.get("dynamics").map(|f| dynamics(&f)).transpose()?,
            id: m.id,
            model: m.model,
        })
    }
}

impl PartPackage {
    pub fn read(path: &Path) -> Result<Self> {
        let value = read_json(path)?;
        let m = Manifest::read(&value, path, "part", 1, &["revision", "family", "slot", "expressions", "under", "raise"])?;
        let f = &m.fields;
        let revision = or(f, "revision", 1.0, |f| f.number(1.0..=999999.0))?;
        if revision.fract() != 0.0 {
            return f.need("revision").fail("must be a whole number");
        }
        let (expressions, bindings) = or(f, "expressions", Default::default(), |f| expressions(f, 5))?;
        let mut under = Vec::new();
        for (place, field) in or(f, "under", Vec::new(), |f| f.named(16))? {
            let o = field.object(&["hide", "show"])?;
            let nodes = |key| or(&o, key, Vec::new(), |f| f.list(64, "names")?.iter().map(|n| n.text()).collect());
            under.push(Cover { place, hide: nodes("hide")?, show: nodes("show")? });
        }
        let mut raise = Vec::new();
        for (anchor, field) in or(f, "raise", Vec::new(), |f| f.named(16))? {
            raise.push((anchor, field.number(-1e6..=1e6)?));
        }
        Ok(Self {
            revision: revision as u32,
            family: f.need("family").name()?,
            slot: f.need("slot").name()?,
            expressions,
            description: PartDescription { bindings, under, raise },
            id: m.id,
            model: m.model,
        })
    }

    /** The bindings with the numbers of a character. What the character does not declare stays still. */
    fn numbered(&self, own: &[String]) -> PartDescription {
        let number = |face: usize| match face.checked_sub(FACE_COUNT) {
            None => Some(face),
            Some(i) => own.iter().position(|name| *name == self.expressions[i]).map(|at| FACE_COUNT + at),
        };
        let bindings =
            self.description.bindings.iter().filter_map(|b| Some(Binding { face: number(b.face)?, ..b.clone() })).collect();
        PartDescription { bindings, ..self.description.clone() }
    }
}

/** The ID in "hair-bob@2". */
fn part_id(field: &Field) -> Result<String> {
    let s = field.value.as_str().unwrap_or_default();
    let (id, revision) = s.split_once('@').unwrap_or((s, "1"));
    let number = (1..=6).contains(&revision.len()) && revision.bytes().all(|c| c.is_ascii_digit()) && !revision.starts_with('0');
    if !number || !crate::json::valid_name(id) {
        return field.fail("must be the ID of a part or null");
    }
    Ok(id.into())
}

/** The packages an app ships with, listed in one JSON file. Everything has to be below the directory of that file. */
pub struct Catalog {
    characters: Vec<CharacterPackage>,
    accessories: Vec<AccessoryPackage>,
    parts: Vec<PartPackage>,
}

impl Catalog {
    pub fn read(path: &Path) -> Result<Self> {
        let value = read_json(path)?;
        let at = path.display().to_string();
        let c = Field::new(&value, at).object(&["catalogVersion", "characters", "accessories", "parts"])?.in_file();
        version(&c.need("catalogVersion"), 1)?;
        let directory = path.parent().unwrap_or(Path::new(""));
        let mut parts = Vec::new();
        for (id, field) in or(&c, "parts", Vec::new(), |f| f.named(1024))? {
            let part = PartPackage::read(&reference(&field, directory)?)?;
            if part.id != id {
                return Err(Error::invalid(format!("{}: the ID is {}, but the catalog says {id}", field.at, part.id)));
            }
            parts.push(part);
        }
        Ok(Self {
            characters: list(&c, "characters", directory, CharacterPackage::read, |p| &p.id)?,
            accessories: list(&c, "accessories", directory, AccessoryPackage::read, |p| &p.id)?,
            parts,
        })
    }

    pub fn character(&self, id: &str) -> Option<&CharacterPackage> {
        self.characters.iter().find(|p| p.id == id)
    }
    pub fn accessory(&self, id: &str) -> Option<&AccessoryPackage> {
        self.accessories.iter().find(|p| p.id == id)
    }
    pub fn part(&self, id: &str) -> Option<&PartPackage> {
        self.parts.iter().find(|p| p.id == id)
    }

    /** The look a character has without a preset. None when it has no customization. */
    pub fn default_look(&self, character: &CharacterPackage) -> Result<Option<Look<'_>>> {
        let preset = json!({ "version": 2, "characterId": character.id, "accessories": {} });
        character.customization.as_ref().map(|c| self.resolve(character, c, &preset)).transpose()
    }

    /**
     * The look of a preset of version 2. It only names IDs, so all it can show is in this catalog. A part of another
     * revision than the preset asks for is taken as it is.
     */
    pub fn look(&self, character: &CharacterPackage, preset: &[u8]) -> Result<Look<'_>> {
        let preset = serde_json::from_slice(preset).map_err(|_| Error::invalid("the preset is not valid JSON"))?;
        let Some(custom) = &character.customization else {
            return Err(Error::invalid("this character has no customization"));
        };
        self.resolve(character, custom, &preset)
    }

    fn resolve(&self, character: &CharacterPackage, custom: &Customization, preset: &Value) -> Result<Look<'_>> {
        let keys = ["version", "characterId", "parts", "morphs", "materials", "accessories"];
        let p = Field::new(preset, "preset").object(&keys)?;
        if p.need("version").value.as_f64() != Some(2.0) {
            return p.need("version").fail("must be 2");
        }
        let wanted = p.need("characterId").name()?;
        if wanted != character.id {
            return Err(Error::invalid(format!("the preset is for {wanted}, not for {}", character.id)));
        }
        let entries = |key: &str, max| or(&p, key, Vec::new(), |f| f.named(max));
        let no = |what: &str, key: &str| Error::invalid(format!("this character has no {what} {key}"));
        let mut look = Look { measurements: character.description.fit.measurements.clone(), ..Look::default() };

        let mut chosen: BTreeMap<&str, Option<String>> = custom.slots.iter().map(|s| (s.name.as_str(), s.part.clone())).collect();
        for (key, field) in entries("parts", custom.slots.len())? {
            let slot = custom.slots.iter().find(|s| s.name == key).ok_or_else(|| no("slot", &key))?;
            let part = if field.value.is_null() { None } else { Some(part_id(&field)?) };
            if part.is_none() && slot.required {
                return Err(Error::invalid(format!("the slot {key} cannot be empty")));
            }
            chosen.insert(&slot.name, part);
        }
        for slot in &custom.slots {
            let Some(id) = &chosen[slot.name.as_str()] else { continue };
            let package = self.part(id).ok_or_else(|| Error::invalid(format!("the part {id} is not in the catalog")))?;
            if package.family != custom.family || package.slot != slot.name {
                return Err(Error::invalid(format!(
                    "the part {id} is for the slot {} of {}, not for the slot {} of {}",
                    package.slot, package.family, slot.name, custom.family
                )));
            }
            look.parts.push(WornPart { package, description: package.numbered(&character.description.expressions) });
        }

        let mut morphs: BTreeMap<&str, f32> = custom.morphs.iter().map(|m| (m.name.as_str(), m.rest)).collect();
        for (key, field) in entries("morphs", custom.morphs.len())? {
            let m = custom.morphs.iter().find(|m| m.name == key).ok_or_else(|| no("morph", &key))?;
            morphs.insert(&m.name, field.number(m.min.into()..=m.max.into())?);
        }
        for m in &custom.morphs {
            let weight = morphs[m.name.as_str()];
            look.shape.push((m.target.clone(), weight));
            for (name, change) in &m.measurements {
                for (_, value) in look.measurements.iter_mut().filter(|(key, _)| key == name) {
                    *value += change * weight;
                }
            }
        }
        for (_, value) in &mut look.measurements {
            *value = value.max(1e-3);
        }

        for (key, field) in entries("materials", custom.materials.len())? {
            let m = custom.materials.iter().find(|m| m.name == key).ok_or_else(|| no("material", &key))?;
            look.colors.push(named_color(m.material.clone(), &field)?);
        }
        for (slot, field) in p.need("accessories").named(MAX_BASE_ATTACHMENTS)? {
            look.accessories.push(self.worn(&slot, &field)?);
        }
        Ok(look)
    }

    /** An accessory of a preset. What the preset leaves open is as in the package. */
    fn worn(&self, slot: &str, field: &Field) -> Result<WornAccessory<'_>> {
        let keys = ["asset", "anchor", "transform", "followMode", "transition", "visible", "materials", "dynamics"];
        let o = field.object(&keys)?;
        let id = o.need("asset").text()?;
        let package = self.accessory(&id).ok_or_else(|| Error::invalid(format!("the catalog has no accessory {id}")))?;
        let d = package.spec(slot);
        let transitions = [("instant", Transition::Instant), ("pop", Transition::Pop), ("scale", Transition::Scale)];
        let spec = AttachSpec {
            anchor: or(&o, "anchor", d.anchor.clone(), |f| f.text())?,
            transform: or(&o, "transform", d.transform, |f| placement(f, d.transform, 1e6))?,
            follow: or(&o, "followMode", d.follow, follow)?,
            transition: or(&o, "transition", d.transition, |f| f.one_of(&transitions))?,
            visible: or(&o, "visible", true, |f| f.boolean())?,
            dynamics: or(&o, "dynamics", d.dynamics, |f| if f.value.is_null() { Ok(None) } else { dynamics(f).map(Some) })?,
            ..d
        };
        if spec.anchor.is_empty() {
            return o.need("anchor").fail("is required when the asset has no anchor");
        }
        let colors = or(&o, "materials", Vec::new(), |f| {
            f.entries(MAX_COLORS)?.into_iter().map(|(key, f)| named_color(key.clone(), &f)).collect()
        })?;
        Ok(WornAccessory { package, spec, colors })
    }
}

fn list<T>(
    catalog: &Object,
    key: &str,
    directory: &Path,
    read: impl Fn(&Path) -> Result<T>,
    id: impl Fn(&T) -> &String,
) -> Result<Vec<T>> {
    let mut out: Vec<T> = Vec::new();
    for field in or(catalog, key, Vec::new(), |f| f.list(256, "paths"))? {
        let package = read(&reference(&field, directory)?)?;
        if out.iter().any(|other| id(other) == id(&package)) {
            return Err(Error::invalid(format!("{}: the ID {} is already used", field.at, id(&package))));
        }
        out.push(package);
    }
    Ok(out)
}
