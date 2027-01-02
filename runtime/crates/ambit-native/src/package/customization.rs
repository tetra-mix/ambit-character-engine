//! What can be changed about a character, with the same rules as src/customization.ts.

use std::ops::RangeInclusive;

use serde_json::Value;

use super::{or, version};
use crate::error::{Error, Result};
use crate::json::{Field, Object};

pub struct Slot {
    pub name: String,
    /** The ID of the part it has by default. */
    pub part: Option<String>,
    pub required: bool,
}

pub struct Morph {
    pub name: String,
    pub target: String,
    /** As written, since a limit that is rounded would refuse itself. */
    pub limits: RangeInclusive<f64>,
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

pub(super) fn customization(value: &Value) -> Result<Customization> {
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
        let min = or(&o, "min", -1.0, |f| f.exact(-4.0..=4.0))?;
        let max = or(&o, "max", 1.0, |f| f.exact(-4.0..=4.0))?;
        if max as f32 <= min as f32 {
            return o.need("max").fail("must be above min");
        }
        let limits = min..=max;
        let rest = match o.get("default") {
            Some(f) => f.number(limits.clone())?,
            None if limits.contains(&0.0) => 0.0,
            None => return o.need("default").fail("is required when min to max leaves out 0"),
        };
        let mut measurements = Vec::new();
        for (key, value) in or(&o, "measurements", Vec::new(), |f| f.named(32))? {
            measurements.push((key, value.number(-4.0..=4.0)?));
        }
        if morphs.iter().any(|m| m.target == target) {
            return Err(Error::invalid(format!("customization.morphs names {target} twice")));
        }
        morphs.push(Morph { name, target, limits, rest, measurements });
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
            value.number(m.limits.clone())?;
        }
    }
    Ok(Customization { family, slots, morphs, materials })
}
