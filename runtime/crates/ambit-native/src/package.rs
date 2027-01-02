//! Characters, parts and accessories as an app ships them, with the same rules as src/package.ts, src/config.ts,
//! src/customization.ts, src/parts.ts and src/accessories.ts.

use std::path::{Component, Path, PathBuf};

use ambit_core::appearance::{Cover, FollowMode, NamedColor, PartDescription, Placement, Transition};
use ambit_core::attachment::{AssetDefaults, AttachSpec, Dynamics, Fit};
use ambit_core::model::{AnchorSpec, Binding, MAX_EXPRESSIONS};
use ambit_core::motion::FACE_COUNT;
use ambit_core::player::Profile;
use ambit_core::session::ModelDescription;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::json::{ANY, Field, Object, quoted};

mod catalog;
mod customization;

pub use catalog::{Catalog, Look, WornAccessory, WornPart};
use customization::customization;
pub use customization::{Customization, Material, Morph, Slot};

const MAX_MANIFEST_BYTES: usize = 1 << 20;
const FACES: [&str; FACE_COUNT] = ["blinkLeft", "blinkRight", "browLeft", "browRight"];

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
