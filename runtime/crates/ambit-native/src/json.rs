//! Checks JSON one value at a time, with the same limits as src/check.ts.

use std::ops::RangeInclusive;

use ambit_core::glam::{BVec3, Quat, Vec3};
use serde_json::{Map, Value};

use crate::error::{Error, Result};

/** A value, and its place for messages. What is missing is null. */
#[derive(Clone)]
pub struct Field<'a> {
    pub value: &'a Value,
    pub at: String,
}

pub struct Object<'a> {
    map: &'a Map<String, Value>,
    at: String,
    separator: &'static str,
}

/** True for what the packages allow as an ID or a slot. */
pub fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

/** With the quotes. */
pub fn quoted(s: &str) -> String {
    Value::from(s).to_string()
}

/** As JavaScript counts. */
fn length(s: &str) -> usize {
    s.encode_utf16().count()
}

pub const ANY: RangeInclusive<f64> = -1e6..=1e6;

impl<'a> Field<'a> {
    pub fn new(value: &'a Value, at: impl Into<String>) -> Self {
        Self { value, at: at.into() }
    }

    pub fn fail<T>(&self, why: impl std::fmt::Display) -> Result<T> {
        Err(Error::invalid(format!("{} {why}", self.at)))
    }

    /** An object with no other keys than these. */
    pub fn object(&self, allowed: &[&str]) -> Result<Object<'a>> {
        let map = self.map()?;
        if let Some(key) = map.keys().find(|k| !allowed.contains(&k.as_str())) {
            return Err(Error::invalid(format!("unknown key \"{key}\" in {}", self.at)));
        }
        Ok(Object { map, at: self.at.clone(), separator: "." })
    }

    pub fn map(&self) -> Result<&'a Map<String, Value>> {
        self.value.as_object().map_or_else(|| self.fail("must be an object"), Ok)
    }

    /** The entries of an object whose keys are the host's own names. */
    pub fn entries(&self, max: usize) -> Result<Vec<(&'a String, Field<'a>)>> {
        let map = self.map()?;
        if map.len() > max {
            return self.fail(format!("has more than {max} entries"));
        }
        Ok(map.iter().map(|(key, value)| (key, Field::new(value, format!("{}.{key}", self.at)))).collect())
    }

    /** The same, when the keys have to be names. */
    pub fn named(&self, max: usize) -> Result<Vec<(String, Field<'a>)>> {
        let entry = |(key, field): (&String, Field<'a>)| {
            Field::new(&Value::from(key.as_str()), format!("the key {} in {}", quoted(key), self.at)).name().map(|k| (k, field))
        };
        self.entries(max)?.into_iter().map(entry).collect()
    }

    pub fn list(&self, max: usize, what: &str) -> Result<Vec<Field<'a>>> {
        let Some(list) = self.value.as_array().filter(|l| l.len() <= max) else {
            return self.fail(if max == usize::MAX {
                "must be an array".into()
            } else {
                format!("must be an array of up to {max} {what}")
            });
        };
        Ok(list.iter().enumerate().map(|(i, value)| Field::new(value, format!("{}[{i}]", self.at))).collect())
    }

    pub fn number(&self, range: RangeInclusive<f64>) -> Result<f32> {
        self.exact(range).map(|n| n as f32)
    }
    pub fn exact(&self, range: RangeInclusive<f64>) -> Result<f64> {
        match self.value.as_f64().filter(|n| range.contains(n)) {
            Some(n) => Ok(n),
            None => self.fail(format!("must be a number from {:?} up to {:?}", range.start(), range.end())),
        }
    }
    /** The lower limit itself is not allowed, also when only rounding leads to it. */
    pub fn number_above(&self, min: f64, max: f64) -> Result<f32> {
        match self.value.as_f64().filter(|&n| n as f32 > min as f32 && n <= max) {
            Some(n) => Ok(n as f32),
            None => self.fail(format!("must be a number above {min:?} up to {max:?}")),
        }
    }

    pub fn text(&self) -> Result<String> {
        match self.value.as_str().filter(|s| (1..=64).contains(&length(s))) {
            Some(s) => Ok(s.into()),
            None => self.fail("must be a string of 1 to 64 characters"),
        }
    }
    pub fn name(&self) -> Result<String> {
        match self.value.as_str().filter(|s| valid_name(s)) {
            Some(s) => Ok(s.into()),
            None => self.fail("must be made of letters, digits, \"_\", \".\" or \"-\" of 1 to 64 characters"),
        }
    }
    pub fn non_empty(&self) -> Result<String> {
        match self.value.as_str().filter(|s| !s.is_empty()) {
            Some(s) => Ok(s.into()),
            None => self.fail("must be a non-empty string"),
        }
    }
    /** A text that is only for people. */
    pub fn label(&self) -> Result<()> {
        let fine = self.value.as_str().is_some_and(|s| length(s) <= 256);
        if fine { Ok(()) } else { self.fail("must be a string of up to 256 characters") }
    }
    pub fn boolean(&self) -> Result<bool> {
        self.value.as_bool().map_or_else(|| self.fail("must be a boolean"), Ok)
    }
    pub fn one_of<T: Copy>(&self, choices: &[(&str, T)]) -> Result<T> {
        match choices.iter().find(|(name, _)| self.value == name) {
            Some((_, choice)) => Ok(*choice),
            None => self.fail(format!("must be one of {}", choices.iter().map(|c| c.0).collect::<Vec<_>>().join(", "))),
        }
    }

    fn numbers<const N: usize>(&self, what: &str, read: impl Fn(&Field) -> Result<f32>) -> Result<[f32; N]> {
        let Some(list) = self.value.as_array().filter(|l| l.len() == N) else { return self.fail(what) };
        let mut out = [0.0; N];
        for (i, v) in list.iter().enumerate() {
            out[i] = read(&Field::new(v, format!("{}[{i}]", self.at)))?;
        }
        Ok(out)
    }
    pub fn vector(&self, range: RangeInclusive<f64>) -> Result<Vec3> {
        self.numbers("must be an array of 3 numbers", |f| f.number(range.clone())).map(Vec3::from_array)
    }
    pub fn scale(&self) -> Result<Vec3> {
        self.numbers("must be an array of 3 numbers", |f| f.number_above(0.0, 100.0)).map(Vec3::from_array)
    }
    pub fn quaternion(&self) -> Result<Quat> {
        let q: [f32; 4] = self.numbers("must be an array of 4 numbers (x, y, z, w)", |f| f.number(ANY))?;
        let q = Quat::from_array(q);
        if q.length() < 1e-6 { self.fail("must not have zero length") } else { Ok(q.normalize()) }
    }
    pub fn axes(&self) -> Result<BVec3> {
        match self.value.as_array().map(Vec::as_slice) {
            Some([Value::Bool(x), Value::Bool(y), Value::Bool(z)]) => Ok(BVec3::new(*x, *y, *z)),
            _ => self.fail("must be an array of 3 booleans"),
        }
    }
    /** #RRGGBB or #RGB, in linear light. */
    pub fn color(&self) -> Result<Vec3> {
        let s = self.value.as_str().unwrap_or_default();
        let digits = s.strip_prefix('#').filter(|d| d.bytes().all(|c| c.is_ascii_hexdigit())).unwrap_or_default();
        let channel = |i: usize| match digits.len() {
            3 => u8::from_str_radix(&digits[i..=i], 16).ok().map(|d| d * 17),
            6 => u8::from_str_radix(&digits[2 * i..2 * i + 2], 16).ok(),
            _ => None,
        };
        let (Some(r), Some(g), Some(b)) = (channel(0), channel(1), channel(2)) else {
            return self.fail("must be #RRGGBB or #RGB");
        };
        let linear = |c: u8| {
            let c = f32::from(c) / 255.0;
            if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
        };
        Ok(Vec3::new(linear(r), linear(g), linear(b)))
    }
}

static NULL: Value = Value::Null;

impl<'a> Object<'a> {
    /** For a file: `path: key` instead of `path.key`. */
    pub fn in_file(self) -> Self {
        Self { separator: ": ", ..self }
    }
    /** Null when it is missing. */
    pub fn need(&self, key: &str) -> Field<'a> {
        Field::new(self.map.get(key).unwrap_or(&NULL), format!("{}{}{key}", self.at, self.separator))
    }
    pub fn get(&self, key: &str) -> Option<Field<'a>> {
        self.map.contains_key(key).then(|| self.need(key))
    }
}
