//! include/ambit_renderer.h, which says what every function does.

#![allow(clippy::missing_safety_doc)]

use std::cell::RefCell;
use std::ffi::{c_char, c_void};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::ptr::NonNull;
use std::rc::Rc;

use ambit_core::motion::{Activity, Motion};
use ambit_core::player::Bend;
use ambit_core::reaction::Reaction;
use ambit_core::view::{Ground, PixelRect, Shadow};

use crate::error::{Error, Result};
use crate::json::valid_name;
use crate::package::Catalog;
use crate::scene::{ActorPlacement, ActorRef, Scene};
use crate::surface::{MAX_SIZE, SharedRenderer, Surface};

const VERSION: u32 = 1;
const OK: i32 = 0;
const INVALID: i32 = 1;
const INTERNAL: i32 = 7;

const ACTIVITY: u32 = 1;
const PLAY: u32 = 2;
const EQUIP: u32 = 3;
const REMOVE: u32 = 4;
const REDUCED_MOTION: u32 = 5;
const GESTURES: u32 = 6;

/** Their numbers in the header begin with 1. */
const REACTIONS: [Reaction; 6] =
    [Reaction::Enjoy, Reaction::Notice, Reaction::Dislike, Reaction::Ask, Reaction::Wonder, Reaction::Relax];

const MAX_PLACEMENTS: usize = 8;
const MAX_FACING_YAW: f64 = 45.0;
const MAX_FACING_PITCH: f64 = 15.0;
const MAX_BEND_ROLL: f64 = 45.0;
const MIN_BEND_STRETCH: f64 = 0.5;
const MAX_BEND_STRETCH: f64 = 1.3;
const MAX_SHADOW_BLUR: f64 = 64.0;
const MAX_STEP_SECONDS: f64 = 0.1;
const MAX_PRESET: usize = 64 * 1024;
const MAX_POSITION: u32 = 1 << 20;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AnrStr {
    pub ptr: *const c_char,
    pub len: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AnrPlacement {
    pub actor: u64,
    pub generation: u64,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AnrShadow {
    pub x: f64,
    pub y: f64,
    pub blur: f64,
    pub opacity: f64,
    pub ground_x: f64,
    pub ground_y: f64,
    pub ground_w: f64,
    pub ground_h: f64,
    pub ground_opacity: f64,
}

pub struct AnrSurface {
    surface: Surface,
    used: bool,
}

pub struct AnrCtx {
    surface: NonNull<AnrSurface>,
    catalog: Catalog,
    renderer: SharedRenderer,
    scene: Scene<SharedRenderer>,
}

thread_local! {
    static LAST_ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

/** Runs a call that may fail, and keeps the reason. Not even a panic gets out. */
fn guard(call: impl FnOnce() -> Result<()>) -> i32 {
    let (status, message) = match catch_unwind(AssertUnwindSafe(call)) {
        Ok(Ok(())) => return OK,
        Ok(Err(e)) => (e.status as i32, e.message),
        Err(panic) => {
            let text = panic.downcast_ref::<String>().cloned();
            let text = text.or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string()));
            (INTERNAL, text.unwrap_or_else(|| "an internal error".into()))
        }
    };
    LAST_ERROR.set(message);
    status
}

fn require(ok: bool, message: &str) -> Result<()> {
    if ok { Ok(()) } else { Err(Error::invalid(message)) }
}

/** What a pointer of the host points to. */
unsafe fn borrow<'a, T>(pointer: *mut T, name: &str) -> Result<&'a mut T> {
    // SAFETY: the header asks for a pointer that this library gave, used by one thread.
    unsafe { pointer.as_mut() }.ok_or_else(|| Error::invalid(format!("{name} is NULL")))
}

unsafe fn bytes<'a>(s: AnrStr, name: &str) -> Result<&'a [u8]> {
    if s.len == 0 {
        return Ok(&[]);
    }
    require(!s.ptr.is_null(), &format!("{name} has a length but no data"))?;
    // SAFETY: the header asks for `len` bytes that stay until the function returns.
    Ok(unsafe { std::slice::from_raw_parts(s.ptr.cast(), s.len) })
}

unsafe fn text<'a>(s: AnrStr, name: &str) -> Result<&'a str> {
    // SAFETY: as for `bytes`.
    let bytes = unsafe { bytes(s, name) }?;
    require(bytes.len() <= 4096 && !bytes.contains(&0), &format!("{name} is too long or contains a NUL"))?;
    std::str::from_utf8(bytes).map_err(|_| Error::invalid(format!("{name} is not UTF-8")))
}

fn size(width: i32, height: i32) -> Result<(u32, u32)> {
    let fine = |n: i32| (1..=MAX_SIZE).contains(&n);
    require(fine(width) && fine(height), "the size must be from 1 to 8192")?;
    Ok((width as u32, height as u32))
}

unsafe fn make_surface(
    width: i32,
    height: i32,
    out: *mut *mut AnrSurface,
    make: impl FnOnce(u32, u32) -> Result<Surface>,
) -> i32 {
    guard(|| {
        // SAFETY: the header asks for NULL or a place to write to.
        let out = unsafe { borrow(out, "out") }?;
        *out = std::ptr::null_mut();
        let (width, height) = size(width, height)?;
        *out = Box::into_raw(Box::new(AnrSurface { surface: make(width, height)?, used: false }));
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn anr_version() -> u32 {
    VERSION
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_get_error(out: *mut c_char, capacity: usize, required: *mut usize) -> i32 {
    // SAFETY: the header asks for NULL or a place to write to.
    let Some(required) = (unsafe { required.as_mut() }) else { return INVALID };
    if out.is_null() && capacity > 0 {
        return INVALID;
    }
    LAST_ERROR.with_borrow(|message| {
        *required = message.len() + 1;
        if capacity == 0 {
            return OK;
        }
        if capacity < *required {
            return INVALID;
        }
        // SAFETY: there is room for the message and the NUL.
        unsafe {
            out.copy_from_nonoverlapping(message.as_ptr().cast(), message.len());
            *out.add(message.len()) = 0;
        }
        OK
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_metal(layer: *mut c_void, width: i32, height: i32, out: *mut *mut AnrSurface) -> i32 {
    let make = |width, height| -> Result<Surface> {
        require(!layer.is_null(), "layer is NULL")?;
        #[cfg(target_os = "macos")]
        // SAFETY: the header asks for a CAMetalLayer, which wgpu keeps alive.
        return unsafe { Surface::window(wgpu::SurfaceTargetUnsafe::CoreAnimationLayer(layer), width, height) };
        #[cfg(not(target_os = "macos"))]
        Err(Error::unsupported(format!("Metal is only available on macOS, so there is no surface of {width} x {height}")))
    };
    // SAFETY: as the header asks.
    unsafe { make_surface(width, height, out, make) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_window(hwnd: *mut c_void, width: i32, height: i32, out: *mut *mut AnrSurface) -> i32 {
    let make = |width, height| -> Result<Surface> {
        require(!hwnd.is_null(), "hwnd is NULL")?;
        #[cfg(windows)]
        {
            use raw_window_handle::{RawDisplayHandle, RawWindowHandle, Win32WindowHandle, WindowsDisplayHandle};
            let hwnd = std::num::NonZeroIsize::new(hwnd as isize).expect("not NULL");
            let target = wgpu::SurfaceTargetUnsafe::RawHandle {
                raw_display_handle: Some(RawDisplayHandle::Windows(WindowsDisplayHandle::new())),
                raw_window_handle: RawWindowHandle::Win32(Win32WindowHandle::new(hwnd)),
            };
            // SAFETY: the header asks for a window that lives longer than the surface.
            unsafe { Surface::window(target, width, height) }
        }
        #[cfg(not(windows))]
        Err(Error::unsupported(format!("this only works on Windows, so there is no surface of {width} x {height}")))
    };
    // SAFETY: as the header asks.
    unsafe { make_surface(width, height, out, make) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_wayland(
    display: *mut c_void,
    surface: *mut c_void,
    width: i32,
    height: i32,
    out: *mut *mut AnrSurface,
) -> i32 {
    let make = |width, height| -> Result<Surface> {
        let display = NonNull::new(display).ok_or_else(|| Error::invalid("display is NULL"))?;
        let surface = NonNull::new(surface).ok_or_else(|| Error::invalid("surface is NULL"))?;
        #[cfg(target_os = "linux")]
        {
            use raw_window_handle::{RawDisplayHandle, RawWindowHandle, WaylandDisplayHandle, WaylandWindowHandle};
            let target = wgpu::SurfaceTargetUnsafe::RawHandle {
                raw_display_handle: Some(RawDisplayHandle::Wayland(WaylandDisplayHandle::new(display))),
                raw_window_handle: RawWindowHandle::Wayland(WaylandWindowHandle::new(surface)),
            };
            // SAFETY: the header asks for both to live longer than the surface.
            unsafe { Surface::window(target, width, height) }
        }
        #[cfg(not(target_os = "linux"))]
        Err(Error::unsupported(format!(
            "Wayland is only available on Linux, so there is no surface of {width} x {height} for {surface:?} on {display:?}"
        )))
    };
    // SAFETY: as the header asks.
    unsafe { make_surface(width, height, out, make) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_offscreen(width: i32, height: i32, out: *mut *mut AnrSurface) -> i32 {
    // SAFETY: as the header asks.
    unsafe { make_surface(width, height, out, Surface::offscreen) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_resize(surface: *mut AnrSurface, width: i32, height: i32) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let s = unsafe { borrow(surface, "surface") }?;
        let (width, height) = size(width, height)?;
        s.surface.resize(width, height);
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_read(surface: *mut AnrSurface, out: *mut u8, size: usize) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let s = unsafe { borrow(surface, "surface") }?;
        require(!out.is_null(), "out is NULL")?;
        let pixels = s.surface.read()?.ok_or_else(|| Error::unsupported("there is no picture to read"))?;
        require(size == pixels.len(), "the buffer must have the size of the last picture")?;
        // SAFETY: the host says that there is room for `size` bytes.
        unsafe { out.copy_from_nonoverlapping(pixels.as_ptr(), size) };
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_surface_destroy(surface: *mut *mut AnrSurface) -> i32 {
    guard(|| {
        // SAFETY: as the header asks. What it points to was made by `make_surface`.
        unsafe {
            let Some(pointer) = surface.as_mut() else { return Ok(()) };
            let Some(s) = pointer.as_ref() else { return Ok(()) };
            require(!s.used, "a context still uses the surface")?;
            drop(Box::from_raw(std::mem::replace(pointer, std::ptr::null_mut())));
        }
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_create(surface: *mut AnrSurface, catalog: AnrStr, out: *mut *mut AnrCtx) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (out, s, path) =
            unsafe { (borrow(out, "out")?, NonNull::from(borrow(surface, "surface")?), text(catalog, "catalog")) };
        *out = std::ptr::null_mut();
        let path = path?;
        require(!path.is_empty(), "catalog is empty")?;
        // SAFETY: as above.
        let used = unsafe { &mut *s.as_ptr() };
        require(!used.used, "the surface already has a context")?;
        let catalog = Catalog::read(Path::new(path))?;
        let renderer = Rc::new(RefCell::new(used.surface.renderer()));
        renderer.borrow().check()?;
        used.used = true;
        *out = Box::into_raw(Box::new(AnrCtx { surface: s, catalog, scene: Scene::new(renderer.clone()), renderer }));
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_load(ctx: *mut AnrCtx, actor: u64, generation: u64, key: AnrStr) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (ctx, id) = unsafe { (borrow(ctx, "ctx")?, text(key, "key")?) };
        let package = ctx.catalog.character(id).ok_or_else(|| Error::invalid(format!("the catalog has no character {id}")))?;
        let look = ctx.catalog.default_look(package)?;
        ctx.scene.load(ActorRef { actor, generation }, package, look.as_ref())
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_dress(ctx: *mut AnrCtx, actor: u64, generation: u64, preset: AnrStr) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (ctx, preset) = unsafe { (borrow(ctx, "ctx")?, bytes(preset, "preset")?) };
        require(!preset.is_empty(), "preset is empty")?;
        require(preset.len() <= MAX_PRESET, "preset is larger than 64 KiB")?;
        let a = ActorRef { actor, generation };
        let package = ctx.catalog.character(ctx.scene.character(a)?).expect("it was loaded from this catalog");
        let look = ctx.catalog.look(package, preset)?;
        ctx.scene.dress(a, &look)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_apply(ctx: *mut AnrCtx, actor: u64, generation: u64, kind: u32, key: AnrStr, slot: AnrStr) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (ctx, key, slot) = unsafe { (borrow(ctx, "ctx")?, text(key, "key")?, text(slot, "slot")?) };
        let a = ActorRef { actor, generation };
        let switch = || {
            require(key == "on" || key == "off", "the key must be on or off")?;
            Ok::<_, Error>(key == "on")
        };
        match kind {
            ACTIVITY => {
                let activity = Activity::from_name(key).ok_or_else(|| Error::invalid(format!("unknown activity {key}")))?;
                ctx.scene.set_activity(a, activity)
            }
            PLAY => {
                let motion = Motion::from_name(key).ok_or_else(|| Error::invalid(format!("unknown motion {key}")))?;
                ctx.scene.play(a, motion)
            }
            EQUIP => {
                let package = ctx.catalog.accessory(key);
                let package = package.ok_or_else(|| Error::invalid(format!("the catalog has no accessory {key}")))?;
                let slot = if slot.is_empty() { package.slot.as_deref().unwrap_or_default() } else { slot };
                require(valid_name(slot), "a slot must be 1 to 64 letters, digits, \"_\", \".\" or \"-\"")?;
                ctx.scene.equip(a, slot, package)
            }
            REMOVE => {
                require(!slot.is_empty(), "slot is empty")?;
                ctx.scene.remove(a, slot).map(|_| ())
            }
            REDUCED_MOTION => ctx.scene.set_reduced_motion(a, switch()?),
            GESTURES => ctx.scene.set_gestures(a, switch()?),
            _ => Err(Error::invalid("unknown kind")),
        }
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_react(ctx: *mut AnrCtx, actor: u64, generation: u64, reaction: u32, strength: f64) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let ctx = unsafe { borrow(ctx, "ctx") }?;
        let known = (reaction as usize).checked_sub(1).and_then(|i| REACTIONS.get(i));
        let reaction = *known.ok_or_else(|| Error::invalid("unknown reaction"))?;
        require((0.0..=1.0).contains(&strength), "the strength is out of range")?;
        ctx.scene.react(ActorRef { actor, generation }, reaction, strength as f32)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_face(ctx: *mut AnrCtx, actor: u64, generation: u64, yaw: f64, pitch: f64) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let ctx = unsafe { borrow(ctx, "ctx") }?;
        // Written so that a NaN fails too.
        let fine = yaw.abs() <= MAX_FACING_YAW && pitch.abs() <= MAX_FACING_PITCH;
        require(fine, "the angles are out of range")?;
        ctx.scene.set_facing(ActorRef { actor, generation }, yaw as f32, pitch as f32)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_bend(ctx: *mut AnrCtx, actor: u64, generation: u64, roll: f64, stretch: f64) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let ctx = unsafe { borrow(ctx, "ctx") }?;
        // Written so that a NaN fails too.
        let fine = roll.abs() <= MAX_BEND_ROLL && (MIN_BEND_STRETCH..=MAX_BEND_STRETCH).contains(&stretch);
        require(fine, "the bend is out of range")?;
        ctx.scene.set_bend(ActorRef { actor, generation }, Bend { roll: roll as f32, stretch: stretch as f32 })
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_cast(ctx: *mut AnrCtx, actor: u64, generation: u64, shadow: *const AnrShadow) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (ctx, shadow) = unsafe { (borrow(ctx, "ctx")?, shadow.as_ref()) };
        let shadow = shadow.map_or(Ok(Shadow::default()), |s| -> Result<Shadow> {
            let is_near = |at: f64| at.abs() <= f64::from(MAX_POSITION);
            let fine = [s.x, s.y, s.ground_x, s.ground_y].into_iter().all(is_near)
                && [s.ground_w, s.ground_h].into_iter().all(|half| half >= 0.0 && is_near(half))
                && (0.0..=MAX_SHADOW_BLUR).contains(&s.blur)
                && [s.opacity, s.ground_opacity].iter().all(|opacity| (0.0..=1.0).contains(opacity));
            require(fine, "the shadow is out of range")?;
            let ground = Ground {
                x: s.ground_x as f32,
                y: s.ground_y as f32,
                w: s.ground_w as f32,
                h: s.ground_h as f32,
                opacity: s.ground_opacity as f32,
            };
            Ok(Shadow { x: s.x as f32, y: s.y as f32, blur: s.blur as f32, opacity: s.opacity as f32, ground })
        })?;
        ctx.scene.set_shadow(ActorRef { actor, generation }, shadow)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_express(ctx: *mut AnrCtx, actor: u64, generation: u64, key: AnrStr, weight: f64) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let (ctx, key) = unsafe { (borrow(ctx, "ctx")?, text(key, "key")?) };
        require(weight <= 1.0, "the weight is out of range")?;
        let weight = (weight >= 0.0).then_some(weight as f32);
        ctx.scene.set_expression(ActorRef { actor, generation }, key, weight)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_frame(ctx: *mut AnrCtx, placements: *const AnrPlacement, count: usize, dt: f64) -> i32 {
    guard(|| {
        // SAFETY: as the header asks.
        let ctx = unsafe { borrow(ctx, "ctx") }?;
        require(!placements.is_null() || count == 0, "placements is NULL")?;
        require(count <= MAX_PLACEMENTS, "there are more than 8 placements")?;
        require(dt.is_finite() && dt >= 0.0, "dt must be finite and not negative")?;
        // SAFETY: the header asks for `count` placements.
        let list = if count == 0 { &[] } else { unsafe { std::slice::from_raw_parts(placements, count) } };
        let mut placed = Vec::new();
        for p in list {
            let near = p.x.unsigned_abs() <= MAX_POSITION && p.y.unsigned_abs() <= MAX_POSITION;
            require(size(p.w, p.h).is_ok() && near, "a placement is empty or out of range")?;
            let actor = ActorRef { actor: p.actor, generation: p.generation };
            placed.push(ActorPlacement { actor, rect: PixelRect { x: p.x, y: p.y, w: p.w, h: p.h } });
        }
        ctx.scene.tick(&placed, dt.min(MAX_STEP_SECONDS) as f32)?;
        // SAFETY: the surface lives longer than the context, and nothing else uses it during the call.
        let surface = unsafe { &mut ctx.surface.as_mut().surface };
        surface.draw(&mut ctx.renderer.borrow_mut(), &ctx.scene.views(&placed)?)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_unload(ctx: *mut AnrCtx, actor: u64, generation: u64) {
    // SAFETY: as the header asks.
    let Some(ctx) = (unsafe { ctx.as_mut() }) else { return };
    guard(|| {
        ctx.scene.unload(ActorRef { actor, generation });
        Ok(())
    });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn anr_destroy(ctx: *mut *mut AnrCtx) {
    guard(|| {
        // SAFETY: as the header asks. What it points to was made by `anr_create`.
        unsafe {
            let Some(pointer) = ctx.as_mut() else { return Ok(()) };
            if pointer.is_null() {
                return Ok(());
            }
            let mut old = Box::from_raw(std::mem::replace(pointer, std::ptr::null_mut()));
            old.surface.as_mut().used = false;
        }
        Ok(())
    });
}
