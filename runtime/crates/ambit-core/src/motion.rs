//! What each motion looks like at a moment of its time. Nothing here knows why a motion plays.

use std::f32::consts::PI;

use glam::{Quat, Vec3};

macro_rules! names {
    ($(#[$doc:meta])* $name:ident { $($variant:ident),* $(,)? }) => {
        $(#[$doc])*
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[repr(u8)]
        pub enum $name { $($variant),* }

        impl $name {
            /** In the order of the numbers, which are part of the C interface. */
            pub const ALL: &[Self] = &[$(Self::$variant),*];

            pub fn from_index(index: usize) -> Option<Self> {
                Self::ALL.get(index).copied()
            }
            pub fn from_name(name: &str) -> Option<Self> {
                Self::ALL.iter().copied().find(|v| v.name() == name)
            }
            pub fn name(self) -> &'static str {
                match self { $(Self::$variant => stringify!($variant)),* }
            }
        }
    };
}

names! {
    /** What the app is doing. */
    Activity {
        None, Working, Searching, Creating, Payment, Thinking, NeedsInput, Ready, Paused, Error, Throttled,
    }
}

/** The body, the two eyes and the two brows. A motion holds some of them while it plays. */
pub type ChannelMask = u8;
pub const BODY: ChannelMask = 1;
pub const EYE_L: ChannelMask = 2;
pub const EYE_R: ChannelMask = 4;
pub const EYES: ChannelMask = EYE_L | EYE_R;
pub const BROW_L: ChannelMask = 8;
pub const CHANNEL_COUNT: usize = 5;

/** The standard expressions: the weights of the left and right eyelid and of the left and right brow. */
pub const FACE_COUNT: usize = 4;
pub const fn face_channel(face: usize) -> ChannelMask {
    2 << face
}

pub struct MotionDef {
    pub channels: ChannelMask,
    pub duration: f32,
    /** Without these the motion does not play. It leaves out the others when the model lacks them. */
    pub required: ChannelMask,
}

macro_rules! motions {
    ($($name:ident: $channels:expr, $duration:expr $(, needs $required:expr)?;)*) => {
        names! { Motion { $($name),* } }

        impl Motion {
            pub fn def(self) -> MotionDef {
                #[allow(unused_mut)]
                match self {
                    $(Self::$name => {
                        let mut def = MotionDef { channels: $channels, duration: $duration, required: $channels };
                        $(def.required = $required;)?
                        def
                    })*
                }
            }
        }
    };
}

motions! {
    Breathe: 0, 0.0;
    Float: 0, 0.0;
    DoubleBlink: EYES, 0.58;
    EyesClosed: EYES, 1.1;
    Wink: EYE_L, 0.55;
    LookAround: BODY, 2.4;
    CuriousTilt: BODY, 1.4;
    SlowNod: BODY, 1.3;
    LittleHop: BODY, 0.86;
    SquishAndStretch: BODY, 0.75;
    LittleShiver: BODY, 0.45;
    TurnToProfile: BODY, 2.0;
    RockToRest: BODY, 2.4;
    Peek: BODY, 1.6;
    LeanCloser: BODY, 1.8;
    ComeCloser: BODY, 2.0;
    WatchOverhead: BODY, 2.0;
    ReadBelow: BODY, 2.6;
    EyeSmile: BODY | EYES, 1.4, needs BODY;
    Squint: EYES, 1.4;
    SlowToOpen: EYES, 1.6;
    OneEyeAtATime: EYES, 0.9;
    DoubleTake: BODY, 1.6;
    LookUpAndNod: BODY, 1.8;
    ChinDip: BODY, 0.7;
    TakeABow: BODY, 2.0;
    PerkLittleHop: BODY, 1.1;
    Shimmy: BODY, 1.2;
    Pirouette: BODY, 1.4;
    DriftUp: BODY, 2.4;
    KeyPress: BODY, 1.2;
    LeanInToRead: BODY, 2.4;
    MeetingListen: BODY, 3.0;
    ThinkingInspecting: BODY | EYES, 2.2, needs BODY;
    ThinkingConsideringTwoOptions: BODY, 2.8;
    ThinkingDisagreeing: BODY | EYES, 1.2, needs BODY;
    RaiseABrow: BROW_L, 1.2, needs 0;
    Wave: BODY, 1.8;
    Backflip: BODY, 1.5;
    BarrelRoll: BODY, 1.4;
    TraceATriangle: BODY, 2.4;
    LowSweep: BODY, 1.8;
    BankAtTheEdge: BODY, 1.6;
    Unfold: BODY, 1.5;
    BlossieLookAround: BODY, 2.6;
    StudyFindTheMiddle: BODY, 2.4;
    StudyFactorDown: BODY, 2.1;
    StudyOddOneLeft: BODY | EYE_L, 1.8, needs BODY;
    WorkCountThrough: BODY, 2.0;
    WorkProofTwoColumns: BODY, 2.8;
    WorkWorkTheEraser: BODY, 1.6;
    WorkUnderline: BODY, 1.6;
    PulseTwoTicksAndAHold: BODY, 1.6;
    BusyTwoLaneDash: BODY, 2.0;
    BusyAugerWalk: BODY, 2.4;
}

impl Motion {
    /** Breathing and floating never end. `play` only sets how strong they are. */
    pub fn is_base(self) -> bool {
        matches!(self, Self::Breathe | Self::Float)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BodyOffset {
    pub translate: Vec3,
    pub rotate: Quat,
    pub scale_y: f32,
    pub grow: f32,
}

impl Default for BodyOffset {
    fn default() -> Self {
        Self { translate: Vec3::ZERO, rotate: Quat::IDENTITY, scale_y: 1.0, grow: 1.0 }
    }
}

/** The body and the standard expressions, of one motion or of all of them together. */
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pose {
    pub body: BodyOffset,
    pub face: [f32; FACE_COUNT],
}

/** What a character changes about the motions. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MotionConfig {
    pub jump_height: f32,
    pub tilt_degrees: f32,
}

impl Default for MotionConfig {
    fn default() -> Self {
        Self { jump_height: 0.15, tilt_degrees: 16.0 }
    }
}

pub const BREATHE_PERIOD: f32 = 3.6;
pub const FLOAT_PERIOD: f32 = 4.8;
pub const BREATHE_STRETCH: f32 = 0.017;
pub const FLOAT_HEIGHT: f32 = 0.015;
pub const AUTO_BLINK_DURATION: f32 = 0.25;
pub const MAX_GROW: f32 = 1.08;

pub fn smoothstep(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/** Up to 1 at the half and back. */
pub fn bump(u: f32) -> f32 {
    smoothstep(1.0 - (2.0 * u - 1.0).abs())
}

/** Yaw and then pitch, in degrees. */
pub fn turned(yaw: f32, pitch: f32) -> Quat {
    Quat::from_axis_angle(Vec3::Y, yaw.to_radians()) * Quat::from_axis_angle(Vec3::X, pitch.to_radians())
}

fn euler(yaw: f32, pitch: f32, roll: f32) -> Quat {
    turned(yaw, pitch) * Quat::from_axis_angle(Vec3::Z, roll.to_radians())
}

/** Eases from one (time, value) to the next. */
fn keys(keys: &[(f32, f32)], t: f32) -> f32 {
    if t <= keys[0].0 {
        return keys[0].1;
    }
    for pair in keys.windows(2) {
        let ((t0, v0), (t1, v1)) = (pair[0], pair[1]);
        if t <= t1 {
            return v0 + (v1 - v0) * smoothstep((t - t0) / (t1 - t0));
        }
    }
    keys[keys.len() - 1].1
}

fn hop_scale(t: f32) -> f32 {
    keys(&[(0.0, 1.0), (0.18, 0.9), (0.24, 1.06), (0.66, 1.0), (0.76, 0.92), (0.86, 1.0)], t)
}

fn hop_height(t: f32) -> f32 {
    if t <= 0.24 || t >= 0.66 {
        return 0.0;
    }
    let u = (t - 0.24) / 0.42;
    4.0 * u * (1.0 - u)
}

fn wave(t: f32, hz: f32) -> f32 {
    (2.0 * PI * hz * t).sin()
}

fn hold(t: f32, duration: f32, fade_in: f32, fade_out: f32) -> f32 {
    keys(&[(0.0, 0.0), (fade_in, 1.0), (duration - fade_out, 1.0), (duration, 0.0)], t)
}

fn hill(t: f32, duration: f32) -> f32 {
    bump((t / duration).clamp(0.0, 1.0))
}

fn sweep(t: f32, duration: f32) -> f32 {
    smoothstep(t / duration)
}

fn pulses(t: f32, period: f32, count: u32) -> f32 {
    if t >= period * count as f32 { 0.0 } else { bump((t % period) / period) }
}

pub fn sample(motion: Motion, t: f32, intensity: f32, mirror: bool, config: &MotionConfig) -> Pose {
    let mut s = Pose::default();
    let sign = if mirror { -1.0 } else { 1.0 };
    let i = intensity;
    let stretch = |v: f32| 1.0 + (v - 1.0) * i;
    match motion {
        Motion::Breathe | Motion::Float => {}
        Motion::DoubleBlink => {
            let w = if t < 0.58 { bump((t % 0.29) / 0.29) * i } else { 0.0 };
            s.face[..2].fill(w);
        }
        Motion::EyesClosed => {
            let w = keys(&[(0.0, 0.0), (0.15, 1.0), (0.85, 1.0), (1.1, 0.0)], t) * i;
            s.face[..2].fill(w);
        }
        Motion::Wink => {
            s.face[0] = bump(t / 0.55) * i;
        }
        Motion::LookAround => {
            let yaw = keys(&[(0.0, 0.0), (0.5, 22.0), (0.9, 22.0), (1.5, -22.0), (1.9, -22.0), (2.4, 0.0)], t);
            s.body.rotate = euler(sign * yaw * i, 0.0, 0.0);
        }
        Motion::CuriousTilt => {
            let roll = keys(&[(0.0, 0.0), (0.4, 1.0), (0.9, 1.0), (1.4, 0.0)], t) * config.tilt_degrees;
            s.body.rotate = euler(0.0, 0.0, roll * i);
        }
        Motion::SlowNod => {
            let pitch = keys(&[(0.0, 0.0), (0.45, 12.0), (0.75, 12.0), (1.3, 0.0)], t);
            s.body.rotate = euler(0.0, pitch * i, 0.0);
        }
        Motion::LittleHop => {
            s.body.scale_y = stretch(hop_scale(t));
            s.body.translate.y = hop_height(t) * config.jump_height * i;
        }
        Motion::SquishAndStretch => {
            s.body.scale_y = stretch(keys(&[(0.0, 1.0), (0.25, 0.85), (0.5, 1.1), (0.75, 1.0)], t));
        }
        Motion::LittleShiver => {
            let decay = (1.0 - t / 0.45).max(0.0).powi(2);
            let w = 2.0 * PI * 8.0 * t;
            s.body.translate.x = 0.02 * w.sin() * decay * i;
            s.body.rotate = euler(0.0, 0.0, -3.0 * w.sin() * decay * i);
        }
        Motion::TurnToProfile => {
            let yaw = keys(&[(0.0, 0.0), (0.6, 90.0), (1.4, 90.0), (2.0, 0.0)], t);
            s.body.rotate = euler(yaw * i, 0.0, 0.0);
        }
        Motion::RockToRest => {
            let decay = (1.0 - t / 2.4).max(0.0).powi(2);
            s.body.rotate = euler(0.0, 0.0, sign * 8.0 * wave(t, 1.1) * decay * i);
        }
        Motion::Peek => {
            let h = hold(t, 1.6, 0.35, 0.5) * i;
            s.body.rotate = euler(sign * 18.0 * h, 0.0, sign * -10.0 * h);
            s.body.translate.x = sign * 0.06 * h;
        }
        Motion::LeanCloser => {
            let h = hold(t, 1.8, 0.5, 0.5) * i;
            s.body.rotate = euler(0.0, 10.0 * h, 0.0);
            s.body.grow = 1.0 + 0.04 * h;
        }
        Motion::ComeCloser => {
            let h = hold(t, 2.0, 0.6, 0.6) * i;
            s.body.rotate = euler(0.0, -4.0 * h, 0.0);
            s.body.grow = 1.0 + (MAX_GROW - 1.0) * h;
        }
        Motion::WatchOverhead => {
            let h = hold(t, 2.0, 0.5, 0.6) * i;
            let drift = keys(&[(0.5, 0.0), (0.95, 8.0), (1.4, -8.0), (2.0, 0.0)], t);
            s.body.rotate = euler(sign * drift * i, -18.0 * h, 0.0);
        }
        Motion::ReadBelow => {
            let h = hold(t, 2.6, 0.4, 0.5) * i;
            let scan = keys(&[(0.4, -10.0), (1.1, 10.0), (1.25, -10.0), (2.1, 10.0), (2.6, 0.0)], t) * h;
            s.body.rotate = euler(sign * scan, 14.0 * h, 0.0);
        }
        Motion::EyeSmile => {
            let h = hold(t, 1.4, 0.25, 0.35) * i;
            s.face[..2].fill(0.55 * h);
            s.body.rotate = euler(0.0, -3.0 * h, sign * 4.0 * h);
            s.body.scale_y = 1.0 + 0.02 * h;
        }
        Motion::Squint => {
            let h = hold(t, 1.4, 0.2, 0.3) * i;
            s.face[..2].fill(0.5 * h);
        }
        Motion::SlowToOpen => {
            let w = keys(&[(0.0, 0.0), (0.12, 1.0), (0.42, 1.0), (1.6, 0.0)], t) * i;
            s.face[..2].fill(w);
        }
        Motion::OneEyeAtATime => {
            s.face[usize::from(mirror)] = (if t < 0.4 { bump(t / 0.4) } else { 0.0 }) * i;
            s.face[usize::from(!mirror)] = (if t > 0.45 && t < 0.85 { bump((t - 0.45) / 0.4) } else { 0.0 }) * i;
        }
        Motion::DoubleTake => {
            let yaw = keys(&[(0.0, 0.0), (0.3, 25.0), (0.55, 0.0), (0.7, 0.0), (0.8, 35.0), (1.2, 35.0), (1.6, 0.0)], t);
            s.body.rotate = euler(sign * yaw * i, 0.0, 0.0);
        }
        Motion::LookUpAndNod => {
            let pitch = keys(&[(0.0, 0.0), (0.45, -14.0), (0.75, -14.0), (1.05, 8.0), (1.3, 0.0), (1.5, 6.0), (1.8, 0.0)], t);
            s.body.rotate = euler(0.0, pitch * i, 0.0);
        }
        Motion::ChinDip => {
            s.body.rotate = euler(0.0, keys(&[(0.0, 0.0), (0.25, 8.0), (0.7, 0.0)], t) * i, 0.0);
        }
        Motion::TakeABow => {
            let h = hold(t, 2.0, 0.6, 0.8) * i;
            s.body.rotate = euler(0.0, 28.0 * h, 0.0);
            s.body.translate.y = -0.02 * h;
        }
        Motion::PerkLittleHop => {
            let u = if t < 0.55 { t } else { t - 0.55 };
            let local = u * 0.86 / 0.55;
            s.body.scale_y = stretch(hop_scale(local));
            s.body.translate.y = hop_height(local) * config.jump_height * 0.6 * i;
        }
        Motion::Shimmy => {
            let env = bump(t / 1.2) * i;
            s.body.rotate = euler(0.0, 0.0, sign * 6.0 * wave(t, 3.3) * env);
            s.body.translate.x = sign * 0.015 * wave(t, 3.3) * env;
        }
        Motion::Pirouette => {
            s.body.rotate = euler(sign * 360.0 * smoothstep(t / 1.4), 0.0, 0.0);
            s.body.translate.y = 0.04 * bump(t / 1.4) * i;
        }
        Motion::DriftUp => {
            let h = hold(t, 2.4, 1.0, 1.0) * i;
            s.body.translate.y = 0.08 * h;
        }
        Motion::KeyPress => {
            let tap = bump((t % 0.3) / 0.3);
            s.body.rotate = euler(0.0, 6.0 * tap * i, 0.0);
            s.body.scale_y = 1.0 - 0.02 * tap * i;
        }
        Motion::LeanInToRead => {
            let h = hold(t, 2.4, 0.5, 0.5) * i;
            let scan = keys(&[(0.5, -6.0), (1.2, 6.0), (1.9, -6.0), (2.4, 0.0)], t) * h;
            s.body.rotate = euler(sign * scan, 12.0 * h, 0.0);
            s.body.grow = 1.0 + 0.05 * h;
        }
        Motion::MeetingListen => {
            let h = hold(t, 3.0, 0.5, 0.6) * i;
            let nod = keys(&[(0.6, 0.0), (1.0, 6.0), (1.4, 0.0), (1.9, 6.0), (2.3, 0.0)], t);
            s.body.rotate = euler(0.0, nod * i, sign * 5.0 * h);
        }
        Motion::ThinkingInspecting => {
            let h = hold(t, 2.2, 0.45, 0.5) * i;
            s.body.rotate = euler(0.0, 6.0 * h, sign * 10.0 * h);
            s.body.grow = 1.0 + 0.05 * h;
            s.face[..2].fill(0.45 * h);
        }
        Motion::ThinkingConsideringTwoOptions => {
            let yaw = keys(&[(0.0, 0.0), (0.4, 20.0), (1.0, 20.0), (1.5, -20.0), (2.2, -20.0), (2.8, 0.0)], t);
            s.body.rotate = euler(sign * yaw * i, 0.0, sign * yaw * 0.3 * i);
        }
        Motion::ThinkingDisagreeing => {
            let env = bump(t / 1.2) * i;
            s.body.rotate = euler(12.0 * wave(t, 2.5) * env, 0.0, 0.0);
            s.face[..2].fill(0.3 * env);
        }
        Motion::RaiseABrow => {
            s.face[2 + usize::from(mirror)] = keys(&[(0.0, 0.0), (0.25, 0.8), (0.85, 0.8), (1.2, 0.0)], t) * i;
        }
        Motion::Wave => {
            s.body.rotate = euler(0.0, 0.0, sign * 9.0 * wave(t, 2.0) * hill(t, 1.8) * i);
        }
        Motion::Backflip => {
            s.body.rotate = euler(0.0, -360.0 * sweep(t, 1.5), 0.0);
            s.body.translate.y = config.jump_height * hill(t, 1.5) * i;
            s.body.scale_y = stretch(keys(&[(1.25, 1.0), (1.4, 0.92), (1.5, 1.0)], t));
        }
        Motion::BarrelRoll => {
            s.body.rotate = euler(0.0, 0.0, sign * 360.0 * sweep(t, 1.4));
            s.body.translate.y = 0.4 * config.jump_height * hill(t, 1.4) * i;
        }
        Motion::TraceATriangle => {
            s.body.translate.x = sign * keys(&[(0.0, 0.0), (0.6, -0.06), (1.2, 0.0), (1.8, 0.06), (2.4, 0.0)], t) * i;
            s.body.translate.y = keys(&[(0.0, 0.0), (0.6, 0.03), (1.2, 0.10), (1.8, 0.03), (2.4, 0.0)], t) * i;
        }
        Motion::LowSweep => {
            let h = hold(t, 1.8, 0.3, 0.4) * i;
            s.body.translate.x = sign * (-0.08 + 0.16 * sweep(t, 1.8)) * h;
            s.body.rotate = euler(0.0, 12.0 * h, 0.0);
        }
        Motion::BankAtTheEdge => {
            let h = hold(t, 1.6, 0.4, 0.4) * i;
            s.body.translate.x = sign * 0.08 * h;
            s.body.rotate = euler(0.0, 0.0, sign * -18.0 * h);
        }
        Motion::Unfold => {
            s.body.scale_y = stretch(keys(&[(0.0, 1.0), (0.3, 0.84), (1.2, 1.1), (1.5, 1.0)], t));
        }
        Motion::BlossieLookAround => {
            let yaw = keys(&[(0.0, 0.0), (0.5, -18.0), (1.2, 18.0), (1.8, -8.0), (2.2, -8.0), (2.6, 0.0)], t);
            s.body.rotate = euler(sign * yaw * i, -5.0 * hold(t, 2.6, 0.3, 0.4) * i, 0.0);
        }
        Motion::StudyFindTheMiddle => {
            let yaw = keys(&[(0.0, 0.0), (0.6, -18.0), (1.3, 18.0), (1.8, 0.0)], t);
            let pitch = keys(&[(1.6, 0.0), (1.85, 8.0), (2.15, 8.0), (2.4, 0.0)], t);
            s.body.rotate = euler(sign * yaw * i, pitch * i, 0.0);
        }
        Motion::StudyFactorDown => {
            let pitch =
                keys(&[(0.0, 0.0), (0.25, 5.0), (0.5, 5.0), (0.75, 10.0), (1.0, 10.0), (1.25, 15.0), (1.5, 15.0), (2.1, 0.0)], t);
            s.body.rotate = euler(0.0, pitch * i, 0.0);
        }
        Motion::StudyOddOneLeft => {
            let h = hold(t, 1.8, 0.3, 0.4) * i;
            s.body.rotate = euler(sign * -20.0 * h, 0.0, sign * 8.0 * h);
            s.face[usize::from(mirror)] = 0.35 * h;
        }
        Motion::WorkCountThrough => {
            s.body.rotate = euler(0.0, 7.0 * pulses(t, 0.4, 4) * i, 0.0);
        }
        Motion::WorkProofTwoColumns => {
            let yaw = keys(
                &[
                    (0.0, 0.0),
                    (0.3, -15.0),
                    (0.6, -15.0),
                    (0.9, 15.0),
                    (1.2, 15.0),
                    (1.5, -15.0),
                    (1.8, -15.0),
                    (2.1, 15.0),
                    (2.45, 15.0),
                    (2.8, 0.0),
                ],
                t,
            );
            s.body.rotate = euler(sign * yaw * i, 8.0 * hold(t, 2.8, 0.4, 0.4) * i, 0.0);
        }
        Motion::WorkWorkTheEraser => {
            let h = hill(t, 1.6) * i;
            s.body.translate.x = sign * 0.035 * wave(t, 3.0) * h;
            s.body.rotate = euler(0.0, 10.0 * h, 0.0);
        }
        Motion::WorkUnderline => {
            let h = hold(t, 1.6, 0.3, 0.3) * i;
            s.body.translate.x = sign * (-0.07 + 0.14 * sweep(t, 1.6)) * h;
            s.body.rotate = euler(0.0, 10.0 * h, 0.0);
        }
        Motion::PulseTwoTicksAndAHold => {
            let g = if t < 0.6 { pulses(t, 0.3, 2) } else { keys(&[(0.6, 0.0), (0.7, 1.0), (1.2, 1.0), (1.6, 0.0)], t) };
            s.body.scale_y = 1.0 + 0.045 * g * i;
        }
        Motion::BusyTwoLaneDash => {
            const LANES: [f32; 5] = [0.0, 0.09, -0.09, 0.09, 0.0];
            let k = ((t / 0.5) as usize).min(3);
            let u = (t / 0.5 - k as f32).clamp(0.0, 1.0);
            let (from, to) = (LANES[k], LANES[k + 1]);
            let lean = 4.0 * u * (1.0 - u);
            s.body.translate.x = sign * (from + (to - from) * smoothstep(u)) * i;
            s.body.rotate = euler(0.0, 0.0, sign * (if to > from { -10.0 } else { 10.0 }) * lean * i);
        }
        Motion::BusyAugerWalk => {
            s.body.rotate = euler(sign * 360.0 * sweep(t, 2.4), 0.0, 0.0);
            s.body.translate.x = sign * 0.05 * (2.0 * PI * t / 2.4).sin() * i;
            s.body.translate.y = 0.04 * hill(t, 2.4) * i;
        }
    }
    s
}
