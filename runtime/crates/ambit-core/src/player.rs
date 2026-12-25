//! Plays motions and expressions and works them out into one pose. It does what it is told and starts nothing but blinks.

use std::f32::consts::TAU;

use glam::{Quat, Vec3};

use crate::behavior::PostureValues;
use crate::motion::{
    AUTO_BLINK_DURATION, BODY, BREATHE_PERIOD, BREATHE_STRETCH, CHANNEL_COUNT, ChannelMask, EYES, FACE_COUNT, FLOAT_HEIGHT,
    FLOAT_PERIOD, Motion, MotionConfig, Pose, bump, face_channel, sample, smoothstep, turned,
};
use crate::rng::Rng;

/** Who started a motion. A later one can take channels from an earlier one, but not the other way round. */
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Source {
    Blink,
    Activity,
    Interaction,
    Play,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayResult {
    Started,
    Unsupported,
    Blocked,
}

/** Of a motion that `play` started. */
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    Start(Motion),
    Finished(Motion),
    Cancelled(Motion),
}

/** Which of the standard expressions a model has. */
pub type Capabilities = [bool; FACE_COUNT];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Profile {
    pub speed: f32,
    pub intensity: f32,
    pub idle_frequency: f32,
    pub blink_frequency: f32,
}

impl Default for Profile {
    fn default() -> Self {
        Self { speed: 1.0, intensity: 1.0, idle_frequency: 1.0, blink_frequency: 1.0 }
    }
}

const BODY_BLEND: f32 = 0.12;
const FACE_BLEND: f32 = 0.04;
const AMPLITUDE_RAMP: f32 = 0.5;
const MOOD_RATE: f32 = 6.0;
const POINTER_SMOOTHING: f32 = 0.10;
/** After 0.6 seconds, 95% of a turn is done. */
const FACING_RATE: f32 = 8.0;

struct Track {
    motion: Motion,
    source: Source,
    channels: ChannelMask,
    t: f32,
    speed: f32,
    intensity: f32,
    mirror: bool,
    run: u32,
}

impl Track {
    fn duration(&self) -> f32 {
        if self.source == Source::Blink { AUTO_BLINK_DURATION } else { self.motion.def().duration }
    }
}

/** Eases from where a channel was when its motion was cut off. The first channel is the body. */
#[derive(Default)]
struct Blend {
    from: Pose,
    remaining: [f32; CHANNEL_COUNT],
}

#[derive(Clone, Copy)]
struct Mood {
    eye: f32,
    pitch: f32,
    sink: f32,
}

const NO_MOOD: Mood = Mood { eye: 0.0, pitch: 0.0, sink: 1.0 };

/** Breathing or floating. */
#[derive(Clone, Copy)]
struct Base {
    phase: f32,
    amplitude: f32,
    tempo: f32,
    speed: f32,
    intensity: f32,
}

const CALM: Base = Base { phase: 0.0, amplitude: 1.0, tempo: 1.0, speed: 1.0, intensity: 1.0 };

#[derive(Clone, Copy, Default)]
struct Turn {
    target: f32,
    angle: f32,
    speed: f32,
}

/** What a host does to the body from outside, such as letting it swing. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bend {
    /** In degrees, clockwise in the picture. */
    pub roll: f32,
    /** Of the height. The width makes up for it. */
    pub stretch: f32,
}

impl Default for Bend {
    fn default() -> Self {
        Self { roll: 0.0, stretch: 1.0 }
    }
}

pub struct Player {
    caps: Capabilities,
    config: MotionConfig,
    profile: Profile,
    halted: bool,
    reduced: bool,
    updated: bool,
    tracks: Vec<Track>,
    blend: Blend,
    /** Expressions that the host holds. */
    held: [Option<f32>; FACE_COUNT],
    base: [Base; 2],
    blink_due: f32,
    mood: Mood,
    pointer_target: [f32; 2],
    pointer: [f32; 2],
    pointer_weight: f32,
    facing: [Turn; 2],
    bend: Bend,
    events: Vec<Event>,
    ended: Vec<(Source, u32)>,
}

fn log_mix(from: f32, to: f32, a: f32) -> f32 {
    (from.ln() + (to.ln() - from.ln()) * a).exp()
}

fn ramp(from: f32, to: f32, dt: f32) -> f32 {
    from + (to - from).clamp(-dt / AMPLITUDE_RAMP, dt / AMPLITUDE_RAMP)
}

impl Player {
    pub(crate) fn new(rng: &mut Rng) -> Self {
        let mut player = Self {
            caps: Capabilities::default(),
            config: MotionConfig::default(),
            profile: Profile::default(),
            halted: false,
            reduced: false,
            updated: false,
            tracks: Vec::new(),
            blend: Blend::default(),
            held: [None; FACE_COUNT],
            base: [CALM; 2],
            blink_due: 0.0,
            mood: NO_MOOD,
            pointer_target: [0.0; 2],
            pointer: [0.0; 2],
            pointer_weight: 1.0,
            facing: [Turn::default(); 2],
            bend: Bend::default(),
            events: Vec::new(),
            ended: Vec::new(),
        };
        player.blink_due = player.next_blink(rng);
        player
    }

    fn next_blink(&self, rng: &mut Rng) -> f32 {
        rng.uniform(3.0, 7.0) / self.profile.blink_frequency
    }

    pub fn config(&self) -> &MotionConfig {
        &self.config
    }
    pub fn profile(&self) -> &Profile {
        &self.profile
    }
    pub fn halted(&self) -> bool {
        self.halted
    }
    pub fn reduced_motion(&self) -> bool {
        self.reduced
    }
    pub fn supports_expression(&self, face: usize) -> bool {
        self.caps[face]
    }
    pub fn supports(&self, motion: Motion) -> bool {
        if motion == Motion::RaiseABrow {
            return self.caps[2] || self.caps[3];
        }
        let required = motion.def().required;
        (0..FACE_COUNT).all(|f| required & face_channel(f) == 0 || self.caps[f])
    }

    /** What is playing now: who started it, the motion, and the seconds of it that have passed. */
    pub fn playing(&self) -> impl Iterator<Item = (Source, Motion, f32)> {
        self.tracks.iter().map(|t| (t.source, t.motion, t.t))
    }

    pub(crate) fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.events)
    }
    /** The source and the run of every track that ended since the last call. */
    pub(crate) fn take_ended(&mut self) -> Vec<(Source, u32)> {
        std::mem::take(&mut self.ended)
    }

    pub(crate) fn set_model(&mut self, caps: Capabilities, config: MotionConfig) {
        self.caps = caps;
        self.config = config;
        self.clear();
    }
    pub(crate) fn set_capabilities(&mut self, caps: Capabilities) {
        self.caps = caps;
    }
    pub(crate) fn set_profile(&mut self, profile: Profile) {
        self.blink_due *= self.profile.blink_frequency / profile.blink_frequency;
        self.profile = profile;
    }
    pub(crate) fn set_halted(&mut self, halted: bool) {
        self.halted = halted;
    }
    pub(crate) fn set_reduced_motion(&mut self, reduced: bool) {
        self.reduced = reduced;
        if reduced {
            self.finish_turn();
            self.cancel_where(|source, channels| {
                matches!(source, Source::Activity | Source::Interaction) && channels & BODY != 0
            });
        }
    }

    /** Ends every motion at once and forgets what the host has set for them. */
    pub(crate) fn clear(&mut self) {
        while let Some(track) = self.tracks.pop() {
            self.end(track, Event::Cancelled);
        }
        self.held = [None; FACE_COUNT];
        self.blend = Blend::default();
        for b in &mut self.base {
            b.speed = 1.0;
            b.intensity = 1.0;
        }
    }

    /** After `clear`: everything else at rest too, but for `facing`. */
    pub(crate) fn rest(&mut self, rng: &mut Rng) {
        self.base = [CALM; 2];
        self.mood = NO_MOOD;
        self.blink_due = self.next_blink(rng);
        self.pointer_target = [0.0; 2];
        self.pointer = [0.0; 2];
        self.pointer_weight = 1.0;
    }

    pub(crate) fn play(&mut self, motion: Motion, speed: f32, intensity: f32) -> PlayResult {
        if !self.supports(motion) {
            return PlayResult::Unsupported;
        }
        if self.halted {
            return PlayResult::Blocked;
        }
        if motion.is_base() {
            let base = &mut self.base[usize::from(motion == Motion::Float)];
            base.speed = speed;
            base.intensity = intensity;
            return PlayResult::Started;
        }
        if self.try_start(motion, Source::Play, speed, intensity, false, 0) { PlayResult::Started } else { PlayResult::Blocked }
    }

    pub(crate) fn set_pointer(&mut self, yaw: f32, pitch: f32) {
        self.pointer_target = [yaw, pitch];
    }

    pub(crate) fn set_facing(&mut self, yaw: f32, pitch: f32) {
        self.facing[0].target = yaw;
        self.facing[1].target = pitch;
        if !self.updated || self.reduced {
            self.finish_turn();
        }
    }

    pub(crate) fn set_bend(&mut self, bend: Bend) {
        self.bend = bend;
    }

    fn finish_turn(&mut self) {
        for f in &mut self.facing {
            *f = Turn { target: f.target, angle: f.target, speed: 0.0 };
        }
    }

    /** False when something more important holds a channel, or the host holds an expression that the motion needs. */
    pub(crate) fn try_start(
        &mut self,
        motion: Motion,
        source: Source,
        mut speed: f32,
        mut intensity: f32,
        mut mirror: bool,
        run: u32,
    ) -> bool {
        let blink = source == Source::Blink;
        let mut channels = EYES;
        if !blink {
            if !self.supports(motion) {
                return false;
            }
            let def = motion.def();
            let mut required = def.required;
            channels = def.channels;
            if motion == Motion::RaiseABrow {
                let mut brow = 2 + usize::from(mirror);
                if !self.caps[brow] {
                    brow = 5 - brow;
                }
                mirror = brow == 3;
                required = face_channel(brow);
                channels = required;
            }
            for f in 0..FACE_COUNT {
                if required & face_channel(f) == 0 && (!self.caps[f] || self.held[f].is_some()) {
                    channels &= !face_channel(f);
                }
            }
            speed = (speed * self.profile.speed).clamp(0.25, 3.0);
            intensity = (intensity * self.profile.intensity).clamp(0.0, 1.0);
        }
        if (0..FACE_COUNT).any(|f| channels & face_channel(f) != 0 && self.held[f].is_some())
            || self.tracks.iter().any(|t| t.channels & channels != 0 && t.source > source)
        {
            return false;
        }
        self.cancel_where(|_, c| c & channels != 0);
        self.tracks.push(Track { motion, source, channels, t: 0.0, speed, intensity, mirror, run });
        if source == Source::Play {
            self.events.push(Event::Start(motion));
        }
        true
    }

    /** Cuts tracks off, and eases from where they are. */
    pub(crate) fn cancel_where(&mut self, which: impl Fn(Source, ChannelMask) -> bool) {
        for i in (0..self.tracks.len()).rev() {
            if !which(self.tracks[i].source, self.tracks[i].channels) {
                continue;
            }
            let now = self.sampled();
            let track = self.tracks.remove(i);
            if track.channels & BODY != 0 {
                self.blend.from.body = now.body;
                self.blend.remaining[0] = BODY_BLEND;
            }
            for f in 0..FACE_COUNT {
                if track.channels & face_channel(f) != 0 {
                    self.blend.from.face[f] = now.face[f];
                    self.blend.remaining[f + 1] = FACE_BLEND;
                }
            }
            self.end(track, Event::Cancelled);
        }
    }

    fn end(&mut self, track: Track, event: fn(Motion) -> Event) {
        if track.source == Source::Play {
            self.events.push(event(track.motion));
        }
        self.ended.push((track.source, track.run));
    }

    /** Holds a standard expression at a weight, or lets go of it. False when the model does not have it. */
    pub(crate) fn set_expression(&mut self, face: usize, weight: Option<f32>) -> bool {
        if !self.caps[face] {
            // It may be held from before the part that has it was taken off.
            if weight.is_none() {
                self.held[face] = None;
            }
            return false;
        }
        if weight.is_some() {
            self.cancel_where(|_, channels| channels & face_channel(face) != 0);
        } else if let Some(last) = self.held[face] {
            self.blend.from.face[face] = last;
            self.blend.remaining[face + 1] = if self.halted { 0.0 } else { FACE_BLEND };
        }
        self.held[face] = weight;
        true
    }

    /** Moves everything on that already plays. The caller checks that time passes. */
    pub(crate) fn update(&mut self, dt: f32, posture: &PostureValues) {
        self.updated = true;
        let follow = (dt * MOOD_RATE).min(1.0);
        self.mood.eye += (posture.eye - self.mood.eye) * follow;
        self.mood.pitch += (posture.pitch - self.mood.pitch) * follow;
        self.mood.sink += (posture.sink - self.mood.sink) * follow;

        let floating = posture.floating && !self.reduced;
        let periods = [BREATHE_PERIOD * posture.breathe_period, FLOAT_PERIOD];
        for (i, b) in self.base.iter_mut().enumerate() {
            b.tempo = ramp(b.tempo, (b.speed * self.profile.speed).clamp(0.25, 3.0), dt);
            b.phase = (b.phase + dt * b.tempo / periods[i]) % 1.0;
            let target = if i == 0 || floating { b.intensity } else { 0.0 };
            b.amplitude = ramp(b.amplitude, (target * self.profile.intensity).clamp(0.0, 1.0), dt);
        }

        let a = 1.0 - (-dt / POINTER_SMOOTHING).exp();
        for (at, target) in self.pointer.iter_mut().zip(self.pointer_target) {
            *at += (if self.reduced { 0.0 } else { target } - *at) * a;
        }
        let claimed = self.tracks.iter().any(|t| t.channels & BODY != 0 && t.source >= Source::Interaction);
        self.pointer_weight = (self.pointer_weight + if claimed { -dt } else { dt } / BODY_BLEND).clamp(0.0, 1.0);

        // A critically damped spring, solved exactly, so that the length of the steps does not matter.
        let decay = (-FACING_RATE * dt).exp();
        for f in &mut self.facing {
            let away = f.angle - f.target;
            let pull = f.speed + FACING_RATE * away;
            f.angle = f.target + (away + pull * dt) * decay;
            f.speed = (f.speed - FACING_RATE * pull * dt) * decay;
        }

        for r in &mut self.blend.remaining {
            *r = (*r - dt).max(0.0);
        }
        for i in (0..self.tracks.len()).rev() {
            let t = &mut self.tracks[i];
            t.t += dt * t.speed;
            if t.t >= t.duration() {
                let track = self.tracks.remove(i);
                self.end(track, Event::Finished);
            }
        }
    }

    /** Comes after the behavior, whose gestures go first. */
    pub(crate) fn update_blink(&mut self, dt: f32, rng: &mut Rng) {
        if !(self.caps[0] && self.caps[1]) {
            return;
        }
        self.blink_due -= dt;
        if self.blink_due <= 0.0 {
            let started = self.try_start(Motion::DoubleBlink, Source::Blink, 1.0, 1.0, false, 0);
            self.blink_due = if started { AUTO_BLINK_DURATION } else { 0.0 } + self.next_blink(rng);
        }
    }

    /** The motions alone, without breathing and what the host asks for. */
    fn sampled(&self) -> Pose {
        let mut out = Pose::default();
        for t in &self.tracks {
            if t.source == Source::Blink {
                out.face[..2].fill(bump((t.t / AUTO_BLINK_DURATION).min(1.0)) * t.intensity);
                continue;
            }
            let s = sample(t.motion, t.t.min(t.duration()), t.intensity, t.mirror, &self.config);
            if t.channels & BODY != 0 {
                out.body = s.body;
            }
            for f in 0..FACE_COUNT {
                if t.channels & face_channel(f) != 0 {
                    out.face[f] = s.face[f];
                }
            }
        }
        let [body, faces @ ..] = &self.blend.remaining;
        if *body > 0.0 {
            let a = smoothstep(1.0 - body / BODY_BLEND);
            let from = &self.blend.from.body;
            out.body.translate = from.translate.lerp(out.body.translate, a);
            out.body.rotate = from.rotate.slerp(out.body.rotate, a);
            out.body.scale_y = log_mix(from.scale_y, out.body.scale_y, a);
            out.body.grow = log_mix(from.grow, out.body.grow, a);
        }
        for (f, r) in faces.iter().enumerate() {
            if *r > 0.0 {
                let a = smoothstep(1.0 - r / FACE_BLEND);
                out.face[f] = self.blend.from.face[f] + (out.face[f] - self.blend.from.face[f]) * a;
            }
        }
        out
    }

    pub fn pose(&self) -> Pose {
        let mut p = self.sampled();
        let [breathe, float] = &self.base;
        let facing = turned(self.facing[0].angle, self.facing[1].angle);
        let look = turned(self.pointer[0] * self.pointer_weight, self.pointer[1] * self.pointer_weight);
        p.body.translate.y += FLOAT_HEIGHT * float.amplitude * (TAU * float.phase).sin();
        p.body.rotate = facing * look * p.body.rotate * Quat::from_axis_angle(Vec3::X, self.mood.pitch.to_radians());
        p.body.scale_y *= 1.0 + BREATHE_STRETCH * breathe.amplitude * (1.0 - (TAU * breathe.phase).cos()) * 0.5;
        p.body.scale_y *= self.mood.sink;
        if !self.reduced {
            p.body.rotate = Quat::from_axis_angle(Vec3::Z, -self.bend.roll.to_radians()) * p.body.rotate;
            p.body.scale_y *= self.bend.stretch;
        }
        for (f, weight) in p.face.iter_mut().enumerate() {
            match self.held[f] {
                Some(held) => *weight = held,
                None if f < 2 => *weight = self.mood.eye + (1.0 - self.mood.eye) * *weight,
                None => {}
            }
        }
        p
    }
}
