//! The packages of an app, and the looks that a preset makes of them.

use std::collections::BTreeMap;
use std::path::Path;

use ambit_core::appearance::{NamedColor, PartDescription, Transition};
use ambit_core::attachment::{AttachSpec, MAX_BASE_ATTACHMENTS};
use ambit_core::model::Shape;
use serde_json::{Value, json};

use super::{AccessoryPackage, CharacterPackage, Customization, PartPackage, dynamics, follow, named_color, or, placement};
use super::{read_json, reference, version};
use crate::error::{Error, Result};
use crate::json::{Field, Object, valid_name};

const MAX_COLORS: usize = 16;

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

/** The ID in "hair-bob@2". */
fn part_id(field: &Field) -> Result<String> {
    let s = field.value.as_str().unwrap_or_default();
    let (id, revision) = s.split_once('@').unwrap_or((s, "1"));
    let number = (1..=6).contains(&revision.len()) && revision.bytes().all(|c| c.is_ascii_digit()) && !revision.starts_with('0');
    if !number || !valid_name(id) {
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
            morphs.insert(&m.name, field.number(m.limits.clone())?);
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
