//! include/ambit.h, which says what every function does.

#![allow(clippy::missing_safety_doc)]

use std::collections::VecDeque;
use std::ffi::c_char;
use std::panic::{AssertUnwindSafe, catch_unwind};

use ambit_core::glam::{Quat, Vec3};
use ambit_core::model::{AnchorSpec, Binding, ErrorKind, ModelAsset, ModelError};
use ambit_core::motion::{Activity, FACE_COUNT, Motion, MotionConfig};
use ambit_core::player::{Event, PlayResult};
use ambit_core::session::{ModelDescription, Session};

const ABI_VERSION: u32 = 1;
const EVENT_CAPACITY: usize = 1024;
const MAX_STEP_SECONDS: f64 = 0.1;
const MAX_NAME_BYTES: usize = 256;
const MAX_BINDINGS: usize = 256;
const MAX_ANCHORS: usize = 32;
/** Anything above is not a size but garbage. */
const MAX_STRUCT_SIZE: usize = 4096;

#[derive(Clone, Copy)]
#[repr(i32)]
enum Status {
    Ok = 0,
    InvalidModel = 1,
    UnsupportedModel = 2,
    InvalidConfig = 3,
    LimitExceeded = 5,
    InvalidArgument = 8,
    InvalidState = 9,
    BufferTooSmall = 10,
    InternalError = 11,
}

type Result<T> = std::result::Result<T, (Status, String)>;

fn fail<T>(status: Status, message: impl Into<String>) -> Result<T> {
    Err((status, message.into()))
}
fn require(ok: bool, message: &str) -> Result<()> {
    if ok { Ok(()) } else { fail(Status::InvalidArgument, message) }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitStr {
    pub data: *const c_char,
    pub len: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitOptions {
    pub struct_size: u32,
    pub abi_version: u32,
    pub seed: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitBinding {
    pub face: u32,
    pub node: AmbitStr,
    pub target: AmbitStr,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitAnchor {
    pub name: AmbitStr,
    pub node: AmbitStr,
    pub position: [f32; 3],
    pub rotation_xyzw: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitModelDesc {
    pub struct_size: u32,
    pub jump_height: f32,
    pub tilt_degrees: f32,
    pub bindings: *const AmbitBinding,
    pub binding_count: usize,
    pub anchors: *const AmbitAnchor,
    pub anchor_count: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AmbitSnapshot {
    pub struct_size: u32,
    pub frame_no: u64,
    pub model_generation: u64,
    pub root_column_major: [f32; 16],
    pub face: [f32; 4],
    pub extent_radius: f32,
    pub extent_top: f32,
    pub jump_height: f32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AmbitEvent {
    pub kind: u32,
    pub motion: u32,
    pub reason: u32,
}

impl From<Event> for AmbitEvent {
    fn from(e: Event) -> Self {
        let (kind, motion, reason) = match e {
            Event::Start(m) => (0, m, 0),
            Event::Finished(m) => (1, m, 0),
            Event::Cancelled(m) => (1, m, 1),
        };
        Self { kind, motion: motion as u32, reason }
    }
}

pub struct AmbitInstance {
    session: Session,
    /** The newest events a host has not read yet. */
    events: VecDeque<AmbitEvent>,
    dropped: u64,
    error: String,
}

/** Runs a call that may fail, keeps the reason and the events it caused. Not even a panic gets out. */
unsafe fn guard(instance: *mut AmbitInstance, call: impl FnOnce(&mut AmbitInstance) -> Result<()>) -> i32 {
    // SAFETY: the header asks for NULL or a pointer that this library gave, used by one thread.
    let Some(instance) = (unsafe { instance.as_mut() }) else { return Status::InvalidArgument as i32 };
    let result = catch_unwind(AssertUnwindSafe(|| {
        call(instance)?;
        for e in instance.session.take_events() {
            if instance.events.len() == EVENT_CAPACITY {
                instance.events.pop_front();
                instance.dropped += 1;
            }
            instance.events.push_back(e.into());
        }
        Ok(())
    }));
    let (status, message) = match result {
        Ok(Ok(())) => return Status::Ok as i32,
        Ok(Err(e)) => e,
        Err(_) => (Status::InternalError, "an internal error".into()),
    };
    instance.error = message;
    status as i32
}

/** A place of the host to write to. */
unsafe fn place<'a, T>(pointer: *mut T, message: &str) -> Result<&'a mut T> {
    // SAFETY: the header asks for NULL or a valid pointer.
    unsafe { pointer.as_mut() }.map_or_else(|| fail(Status::InvalidArgument, message), Ok)
}

unsafe fn list<'a, T>(pointer: *const T, count: usize, message: &str) -> Result<&'a [T]> {
    require(!pointer.is_null() || count == 0, message)?;
    // SAFETY: the header asks for `count` values.
    Ok(if count == 0 { &[] } else { unsafe { std::slice::from_raw_parts(pointer, count) } })
}

/**
 * A struct that starts with its size. The size must hold all of version 1. What a newer host has behind it is unknown
 * here, so it must be zero: a host that asks for something this library cannot do is told so.
 */
unsafe fn sized<T: Copy>(pointer: *const T) -> Option<T> {
    if pointer.is_null() {
        return None;
    }
    // SAFETY: the header asks for a struct of the size that it starts with.
    unsafe {
        let size = *pointer.cast::<u32>() as usize;
        if !(size_of::<T>()..=MAX_STRUCT_SIZE).contains(&size) {
            return None;
        }
        let bytes = std::slice::from_raw_parts(pointer.cast::<u8>().add(size_of::<T>()), size - size_of::<T>());
        bytes.iter().all(|&b| b == 0).then(|| *pointer)
    }
}

unsafe fn text(s: &AmbitStr, what: &str) -> Result<String> {
    // SAFETY: the header asks for `len` bytes.
    let bytes = unsafe { list(s.data.cast::<u8>(), s.len, "a string has a length but no data") }?;
    let why = if bytes.is_empty() {
        "is empty"
    } else if bytes.len() > MAX_NAME_BYTES {
        "is longer than 256 bytes"
    } else if bytes.contains(&0) {
        "contains a NUL"
    } else {
        match std::str::from_utf8(bytes) {
            Ok(s) => return Ok(s.into()),
            Err(_) => "is not UTF-8",
        }
    };
    fail(Status::InvalidConfig, format!("{what} {why}"))
}

/** The same limits as src/config.ts. The comparisons are written so that a NaN fails. */
unsafe fn describe(d: &AmbitModelDesc) -> Result<ModelDescription> {
    let config = |ok: bool, message: &str| if ok { Ok(()) } else { fail(Status::InvalidConfig, message) };
    config((0.0..=0.3).contains(&d.jump_height), "jump_height must be from 0 to 0.3")?;
    config((0.0..=30.0).contains(&d.tilt_degrees), "tilt_degrees must be from 0 to 30")?;
    if d.binding_count > MAX_BINDINGS {
        return fail(Status::LimitExceeded, "more than 256 bindings");
    }
    if d.anchor_count > MAX_ANCHORS {
        return fail(Status::LimitExceeded, "more than 32 anchors");
    }
    // SAFETY: the header asks for lists of these lengths.
    let (bindings, anchors) =
        unsafe { (list(d.bindings, d.binding_count, "bindings is NULL")?, list(d.anchors, d.anchor_count, "anchors is NULL")?) };
    let mut out = ModelDescription {
        config: MotionConfig { jump_height: d.jump_height, tilt_degrees: d.tilt_degrees },
        ..ModelDescription::default()
    };
    for b in bindings {
        config((b.face as usize) < FACE_COUNT, "a binding has an unknown face")?;
        // SAFETY: as for `text`.
        let (node, target) = unsafe { (text(&b.node, "the node of a binding")?, text(&b.target, "the target of a binding")?) };
        out.bindings.push(Binding { face: b.face as usize, node, target });
    }
    for a in anchors {
        // SAFETY: as for `text`.
        let name = unsafe { text(&a.name, "the name of an anchor") }?;
        // SAFETY: as for `text`.
        let node = if a.node.len == 0 { String::new() } else { unsafe { text(&a.node, "the node of an anchor") }? };
        config(!out.anchors.iter().any(|other| other.name == name), &format!("two anchors are called {name}"))?;
        config(a.position.iter().all(|p| p.abs() <= 1e6), "an anchor has a position beyond 1e6")?;
        let rotation = Quat::from_array(a.rotation_xyzw);
        config((1e-6..=1e6).contains(&rotation.length()), "an anchor has a rotation without a usable length")?;
        out.anchors.push(AnchorSpec { name, node, position: Vec3::from_array(a.position), rotation: rotation.normalize() });
    }
    Ok(out)
}

fn status_of(e: ModelError) -> (Status, String) {
    let status = match e.kind {
        ErrorKind::Invalid => Status::InvalidModel,
        ErrorKind::Unsupported => Status::UnsupportedModel,
        ErrorKind::Config => Status::InvalidConfig,
    };
    (status, e.message)
}

fn need_model(session: &Session) -> Result<()> {
    if session.has_model() { Ok(()) } else { fail(Status::InvalidState, "no model is loaded") }
}

fn switch(v: u32) -> Result<bool> {
    require(v <= 1, "a switch must be 0 or 1")?;
    Ok(v == 1)
}

#[unsafe(no_mangle)]
pub extern "C" fn ambit_abi_version() -> u32 {
    ABI_VERSION
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_create(options: *const AmbitOptions, out: *mut *mut AmbitInstance) -> i32 {
    // SAFETY: as the header asks.
    let (options, out) = unsafe { (sized(options), out.as_mut()) };
    let Some(out) = out else { return Status::InvalidArgument as i32 };
    *out = std::ptr::null_mut();
    let Some(options) = options.filter(|o| o.abi_version == ABI_VERSION) else {
        return Status::InvalidArgument as i32;
    };
    let session = Session::new(options.seed);
    *out = Box::into_raw(Box::new(AmbitInstance { session, events: VecDeque::new(), dropped: 0, error: String::new() }));
    Status::Ok as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_destroy(instance: *mut *mut AmbitInstance) -> i32 {
    // SAFETY: as the header asks. What it points to was made by `ambit_create`.
    unsafe {
        if let Some(pointer) = instance.as_mut()
            && !pointer.is_null()
        {
            drop(Box::from_raw(std::mem::replace(pointer, std::ptr::null_mut())));
        }
    }
    Status::Ok as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_load_model(
    instance: *mut AmbitInstance,
    glb: *const u8,
    size: usize,
    desc: *const AmbitModelDesc,
) -> i32 {
    let load = |i: &mut AmbitInstance| {
        require(!glb.is_null() && size > 0, "glb is NULL or empty")?;
        // SAFETY: as the header asks.
        let (bytes, desc) = unsafe { (std::slice::from_raw_parts(glb, size), sized(desc)) };
        let Some(desc) = desc else {
            return fail(Status::InvalidArgument, "desc is NULL or has a struct_size this library does not know");
        };
        // SAFETY: as the header asks.
        let d = unsafe { describe(&desc) }?;
        let data = ModelAsset::parse(bytes.to_vec())
            .and_then(|asset| asset.bind(&d.bindings, &d.anchors, &Vec::new(), &mut Vec::new()))
            .map_err(status_of)?;
        i.session.set_model(&data, d);
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, load) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_set_activity(instance: *mut AmbitInstance, activity: u32) -> i32 {
    let set = |i: &mut AmbitInstance| {
        let Some(activity) = Activity::from_index(activity as usize) else {
            return fail(Status::InvalidArgument, "unknown activity");
        };
        i.session.set_activity(activity);
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, set) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_play(
    instance: *mut AmbitInstance,
    motion: u32,
    speed: f32,
    intensity: f32,
    result: *mut u32,
) -> i32 {
    let play = |i: &mut AmbitInstance| {
        // SAFETY: as the header asks.
        let result = unsafe { place(result, "result is NULL") }?;
        let Some(motion) = Motion::from_index(motion as usize) else {
            return fail(Status::InvalidArgument, "unknown motion");
        };
        require((0.25..=3.0).contains(&speed), "speed must be from 0.25 to 3")?;
        require((0.0..=1.0).contains(&intensity), "intensity must be from 0 to 1")?;
        need_model(&i.session)?;
        *result = match i.session.play(motion, speed, intensity) {
            PlayResult::Started => 0,
            PlayResult::Unsupported => 1,
            PlayResult::Blocked => 2,
        };
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, play) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_set_halted(instance: *mut AmbitInstance, halted: u32) -> i32 {
    // SAFETY: as the header asks.
    unsafe { guard(instance, |i| switch(halted).map(|on| i.session.set_halted(on))) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_set_reduced_motion(instance: *mut AmbitInstance, reduced: u32) -> i32 {
    // SAFETY: as the header asks.
    unsafe { guard(instance, |i| switch(reduced).map(|on| i.session.set_reduced_motion(on))) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_set_gestures(instance: *mut AmbitInstance, on: u32) -> i32 {
    // SAFETY: as the header asks.
    unsafe { guard(instance, |i| switch(on).map(|on| i.session.set_gestures(on))) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_tick(instance: *mut AmbitInstance, dt_seconds: f64) -> i32 {
    let tick = |i: &mut AmbitInstance| {
        require(dt_seconds.is_finite() && dt_seconds >= 0.0, "dt_seconds must be finite and not negative")?;
        need_model(&i.session)?;
        i.session.tick(dt_seconds.min(MAX_STEP_SECONDS) as f32);
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, tick) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_get_snapshot(instance: *mut AmbitInstance, out: *mut AmbitSnapshot) -> i32 {
    let get = |i: &mut AmbitInstance| {
        // SAFETY: the header asks for a struct of the size that it starts with, so no more than that is read before.
        let size = unsafe { out.cast::<u32>().as_ref() }.map_or(0, |size| *size as usize);
        let known = size >= size_of::<AmbitSnapshot>();
        require(known, "out is NULL or has a struct_size this library does not know")?;
        need_model(&i.session)?;
        let s = i.session.state();
        let snapshot = AmbitSnapshot {
            struct_size: size as u32,
            frame_no: s.frame_no,
            model_generation: s.model_generation,
            root_column_major: s.root.to_cols_array(),
            face: std::array::from_fn(|f| s.face[f]),
            extent_radius: s.extent.radius,
            extent_top: s.extent.top,
            jump_height: s.jump_height,
        };
        // SAFETY: there is room for it, as checked above.
        unsafe { out.write(snapshot) };
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, get) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_read_events(
    instance: *mut AmbitInstance,
    out: *mut AmbitEvent,
    capacity: usize,
    written: *mut usize,
) -> i32 {
    let read = |i: &mut AmbitInstance| {
        // SAFETY: as the header asks.
        let written = unsafe { place(written, "written is NULL") }?;
        require(!out.is_null() || capacity == 0, "out is NULL")?;
        *written = i.events.len();
        if capacity == 0 {
            return Ok(());
        }
        if capacity < i.events.len() {
            return fail(Status::BufferTooSmall, "the events do not fit");
        }
        for (at, e) in i.events.drain(..).enumerate() {
            // SAFETY: the host says that there is room for `capacity` events.
            unsafe { out.add(at).write(e) };
        }
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, read) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_get_event_stats(instance: *mut AmbitInstance, dropped_total: *mut u64) -> i32 {
    let get = |i: &mut AmbitInstance| {
        // SAFETY: as the header asks.
        *unsafe { place(dropped_total, "dropped_total is NULL") }? = i.dropped;
        Ok(())
    };
    // SAFETY: as the header asks.
    unsafe { guard(instance, get) }
}

/** Not guarded, so that asking for the error does not change it. */
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ambit_get_error(
    instance: *mut AmbitInstance,
    out: *mut c_char,
    capacity: usize,
    required: *mut usize,
) -> i32 {
    // SAFETY: as the header asks.
    let (Some(instance), Some(required)) = (unsafe { (instance.as_ref(), required.as_mut()) }) else {
        return Status::InvalidArgument as i32;
    };
    if out.is_null() && capacity > 0 {
        return Status::InvalidArgument as i32;
    }
    let message = &instance.error;
    *required = message.len() + 1;
    if capacity == 0 {
        return Status::Ok as i32;
    }
    if capacity < *required {
        return Status::BufferTooSmall as i32;
    }
    // SAFETY: there is room for the message and the NUL.
    unsafe {
        out.copy_from_nonoverlapping(message.as_ptr().cast(), message.len());
        *out.add(message.len()) = 0;
    }
    Status::Ok as i32
}
