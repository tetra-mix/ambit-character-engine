//! What a character does by itself while an activity lasts: how it holds itself, and which gestures it makes when.

use crate::appearance::{FollowMode, MaterialOverride, Placement, Transition};
use crate::attachment::Dynamics;
use crate::motion::{Activity, BODY, ChannelMask, Motion};
use crate::player::{Player, Source};
use crate::rng::Rng;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GroupMode {
    Sequence,
    Parallel,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Selection {
    Random,
    Sequence,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MirrorMode {
    None,
    Random,
    Alternate,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Posture {
    #[default]
    Neutral,
    Bowed,
    Attentive,
    Drowsy,
    Tired,
}

pub const MAX_GROUP_ACTIONS: usize = 8;
pub const MAX_IDLE_ACTIONS: usize = 32;
pub const MAX_BEHAVIOR_SLOTS: usize = 16;
pub const MAX_INTERVAL: f32 = 600.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Action {
    pub motion: Motion,
    pub speed: f32,
    pub intensity: f32,
    pub weight: f32,
}

impl From<Motion> for Action {
    fn from(motion: Motion) -> Self {
        Self { motion, speed: 1.0, intensity: 1.0, weight: 1.0 }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Group {
    pub mode: GroupMode,
    pub mirror: bool,
    pub actions: Vec<Action>,
}

impl Group {
    pub fn sequence(actions: impl IntoIterator<Item = Action>) -> Self {
        Self { mode: GroupMode::Sequence, mirror: false, actions: actions.into_iter().collect() }
    }

    /** Motions that hold the same channel cannot play at the same time. */
    pub fn channels_overlap(&self) -> bool {
        let mut used: ChannelMask = 0;
        self.actions.iter().any(|a| {
            let channels = a.motion.def().channels;
            let overlap = used & channels != 0;
            used |= channels;
            overlap
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Idle {
    pub selection: Selection,
    pub mirror: MirrorMode,
    pub avoid_repeat: bool,
    /** In seconds. */
    pub min_interval: f32,
    pub max_interval: f32,
    pub actions: Vec<Action>,
}

/** An accessory that is worn during an activity. */
#[derive(Clone, Debug, PartialEq)]
pub struct SlotAsset {
    pub slot: String,
    /** 0 leaves the slot empty. */
    pub asset: i32,
    /** Empty for the place that the asset names itself. */
    pub anchor: String,
    pub transform: Placement,
    pub follow: FollowMode,
    pub transition: Transition,
    pub materials: Vec<MaterialOverride>,
    pub dynamics: Option<Dynamics>,
}

impl Default for SlotAsset {
    fn default() -> Self {
        Self {
            slot: String::new(),
            asset: 0,
            anchor: String::new(),
            transform: Placement::default(),
            follow: FollowMode::Rigid,
            transition: Transition::Scale,
            materials: Vec::new(),
            dynamics: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Definition {
    pub posture: Posture,
    pub on_enter: Option<Group>,
    pub idle: Option<Idle>,
    pub on_exit: Option<Group>,
    pub accessories: Vec<SlotAsset>,
}

pub struct PostureValues {
    pub eye: f32,
    pub pitch: f32,
    pub sink: f32,
    pub breathe_period: f32,
    pub floating: bool,
}

impl Posture {
    pub fn values(self) -> PostureValues {
        let (eye, pitch, sink, breathe_period, floating) = match self {
            Self::Neutral => (0.0, 0.0, 1.0, 1.0, true),
            Self::Bowed => (0.1, 3.0, 1.0, 1.0, false),
            Self::Attentive => (0.0, -5.0, 1.0, 1.0, true),
            Self::Drowsy => (0.85, 10.0, 0.97, 1.8, false),
            Self::Tired => (0.35, 5.0, 0.985, 1.5, false),
        };
        PostureValues { eye, pitch, sink, breathe_period, floating }
    }
}

pub fn default_behavior(activity: Activity) -> Definition {
    use Motion as M;
    let define = |posture, enter: Option<Motion>, min_interval, max_interval, idle: &[Motion]| Definition {
        posture,
        on_enter: enter.map(|m| Group::sequence([m.into()])),
        idle: Some(Idle {
            selection: Selection::Random,
            mirror: if activity == Activity::Searching { MirrorMode::Alternate } else { MirrorMode::Random },
            avoid_repeat: true,
            min_interval,
            max_interval,
            actions: idle.iter().map(|&m| m.into()).collect(),
        }),
        on_exit: None,
        accessories: Vec::new(),
    };
    use Posture::*;
    match activity {
        Activity::None => define(Neutral, None, 8.0, 14.0, &[M::LookAround, M::RockToRest, M::DoubleBlink, M::EyeSmile]),
        Activity::Working => {
            define(Neutral, Some(M::KeyPress), 4.0, 8.0, &[M::KeyPress, M::LeanInToRead, M::SlowNod, M::ChinDip])
        }
        Activity::Searching => define(Neutral, Some(M::LookAround), 2.0, 4.0, &[M::LookAround, M::Peek, M::ReadBelow]),
        Activity::Creating => {
            define(Neutral, Some(M::SquishAndStretch), 3.0, 6.0, &[M::Shimmy, M::PerkLittleHop, M::CuriousTilt, M::DriftUp])
        }
        Activity::Payment => define(Bowed, Some(M::TakeABow), 6.0, 10.0, &[M::MeetingListen, M::DoubleBlink]),
        Activity::Thinking => define(
            Neutral,
            Some(M::CuriousTilt),
            3.0,
            6.0,
            &[M::ThinkingConsideringTwoOptions, M::WatchOverhead, M::ThinkingInspecting, M::LookUpAndNod],
        ),
        Activity::NeedsInput => {
            define(Attentive, Some(M::ComeCloser), 4.0, 7.0, &[M::LeanCloser, M::DoubleTake, M::CuriousTilt, M::DoubleBlink])
        }
        Activity::Ready => define(Neutral, Some(M::LittleHop), 6.0, 10.0, &[M::EyeSmile, M::SquishAndStretch]),
        Activity::Paused => define(Drowsy, Some(M::SlowToOpen), 6.0, 10.0, &[M::ChinDip, M::SlowToOpen]),
        Activity::Error => define(Neutral, Some(M::LittleShiver), 5.0, 8.0, &[M::ThinkingDisagreeing, M::ChinDip]),
        Activity::Throttled => define(Tired, Some(M::ChinDip), 6.0, 10.0, &[M::RockToRest, M::Squint]),
    }
}

/** A group that is playing. Its tracks carry the number `run`. */
#[derive(Default)]
struct GroupRun {
    group: Option<Group>,
    next: usize,
    live: i32,
    started: bool,
    /** The last track has ended, and the next step is due. */
    pending: bool,
    run: u32,
}

impl GroupRun {
    fn new(group: Option<Group>, run: u32) -> Self {
        Self { group, run, ..Self::default() }
    }

    /** Starts what comes next. False when nothing is left. */
    fn step(&mut self, player: &mut Player, source: Source) -> bool {
        self.pending = false;
        let Some(group) = &self.group else { return false };
        let mut start = |a: &Action| {
            allowed(player, a.motion) && player.try_start(a.motion, source, a.speed, a.intensity, group.mirror, self.run)
        };
        match group.mode {
            GroupMode::Sequence => {
                while let Some(action) = group.actions.get(self.next) {
                    self.next += 1;
                    if start(action) {
                        self.live = 1;
                        return true;
                    }
                }
                false
            }
            GroupMode::Parallel if self.started => false,
            GroupMode::Parallel => {
                self.started = true;
                self.live = group.actions.iter().filter(|a| start(a)).count() as i32;
                self.live > 0
            }
        }
    }

    fn track_ended(&mut self) {
        self.live -= 1;
        self.pending |= self.live <= 0;
    }
}

/** Under reduced motion only the face moves by itself. */
fn allowed(player: &Player, motion: Motion) -> bool {
    player.supports(motion) && !(player.reduced_motion() && motion.def().channels & BODY != 0)
}

#[derive(Clone, Copy, PartialEq)]
enum Timer {
    Off,
    WaitingTrack,
    Counting,
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Exit,
    Enter,
    Idle,
}

/** Picks the gestures and starts them on the player. */
pub struct Behavior {
    activity: Activity,
    gestures: bool,
    overrides: Vec<Option<Definition>>,
    defaults: Vec<Definition>,
    accessories_version: u32,
    phase: Phase,
    group: GroupRun,
    interaction: GroupRun,
    runs: u32,
    timer: Timer,
    due: f32,
    last_gesture: Option<Motion>,
    sequence_index: usize,
    gestures_made: usize,
}

impl Behavior {
    pub(crate) fn new() -> Self {
        Self {
            activity: Activity::None,
            gestures: true,
            overrides: vec![None; Activity::ALL.len()],
            defaults: Activity::ALL.iter().map(|&a| default_behavior(a)).collect(),
            accessories_version: 0,
            phase: Phase::Idle,
            group: GroupRun::default(),
            interaction: GroupRun::default(),
            runs: 0,
            timer: Timer::Off,
            due: 0.0,
            last_gesture: None,
            sequence_index: 0,
            gestures_made: 0,
        }
    }

    pub fn activity(&self) -> Activity {
        self.activity
    }
    pub fn definition(&self, activity: Activity) -> &Definition {
        self.overrides[activity as usize].as_ref().unwrap_or(&self.defaults[activity as usize])
    }
    pub fn current(&self) -> &Definition {
        self.definition(self.activity)
    }
    /** Changes whenever the accessories of the current activity may have. */
    pub fn accessories_version(&self) -> u32 {
        self.accessories_version
    }
    /** The accessories of every activity, also of those that are not on. */
    pub fn all_accessories(&self) -> impl Iterator<Item = &SlotAsset> {
        self.overrides.iter().flatten().flat_map(|d| &d.accessories).filter(|s| s.asset > 0)
    }

    fn next_run(&mut self) -> u32 {
        self.runs += 1;
        self.runs
    }

    /** Hears about the tracks that ended. Every call that can end one is followed by this. */
    fn settle(&mut self, player: &mut Player, rng: &mut Rng) {
        for (source, run) in player.take_ended() {
            match source {
                Source::Interaction if run == self.interaction.run => self.interaction.track_ended(),
                Source::Activity if run == self.group.run => match (self.phase, self.timer) {
                    (Phase::Idle, Timer::WaitingTrack) => self.start_timer(player, rng),
                    (Phase::Idle, _) => {}
                    _ => self.group.track_ended(),
                },
                _ => {}
            }
        }
    }

    /** The player has just been cleared for another model. */
    pub(crate) fn restart(&mut self, player: &mut Player, rng: &mut Rng) {
        self.settle(player, rng);
        self.group = GroupRun::new(None, self.next_run());
        self.interaction = GroupRun::new(None, self.next_run());
        self.phase = Phase::Idle;
        self.start_timer(player, rng);
    }

    pub(crate) fn stop(&mut self, player: &mut Player, rng: &mut Rng) {
        self.interaction = GroupRun::new(None, self.next_run());
        self.phase = Phase::Idle;
        self.enter(Activity::None, false, player, rng);
    }

    pub(crate) fn enter(&mut self, activity: Activity, play_exit: bool, player: &mut Player, rng: &mut Rng) {
        let exit = if play_exit && self.phase != Phase::Exit { self.current().on_exit.clone() } else { None };
        self.timer = Timer::Off;
        self.group.run = self.next_run();
        player.cancel_where(|source, _| source == Source::Activity);
        self.settle(player, rng);
        self.activity = activity;
        self.reset_choices();
        self.begin(Phase::Exit, exit);
        self.advance(player, rng);
    }

    pub(crate) fn set_definition(
        &mut self,
        activity: Activity,
        definition: Option<Definition>,
        player: &mut Player,
        rng: &mut Rng,
    ) {
        let before = self.definition(activity).clone();
        self.overrides[activity as usize] = definition;
        if activity != self.activity {
            return;
        }
        let after = self.current();
        if (&before.on_enter, &before.idle, &before.on_exit) == (&after.on_enter, &after.idle, &after.on_exit) {
            self.accessories_version += 1;
        } else {
            self.reload(player, rng);
        }
    }

    /** See `Controller::set_gestures`. */
    pub(crate) fn set_gestures(&mut self, on: bool, player: &mut Player, rng: &mut Rng) {
        if on != self.gestures {
            self.gestures = on;
            self.reload(player, rng);
        }
    }

    fn reload(&mut self, player: &mut Player, rng: &mut Rng) {
        self.timer = Timer::Off;
        self.group = GroupRun::new(None, self.next_run());
        player.cancel_where(|source, _| source == Source::Activity);
        self.settle(player, rng);
        self.reset_choices();
        self.phase = Phase::Idle;
        self.start_timer(player, rng);
    }

    fn reset_choices(&mut self) {
        self.accessories_version += 1;
        self.last_gesture = None;
        self.sequence_index = 0;
        self.gestures_made = 0;
    }

    fn begin(&mut self, phase: Phase, group: Option<Group>) {
        self.phase = phase;
        let group = if self.gestures { group } else { None };
        self.group = GroupRun::new(group, self.next_run());
    }

    /** From the exit of the last activity to the entry of this one, and on to the idle gestures. */
    fn advance(&mut self, player: &mut Player, rng: &mut Rng) {
        self.group.pending = false;
        while self.phase != Phase::Idle {
            let started = self.group.step(player, Source::Activity);
            self.settle(player, rng);
            if started {
                return;
            }
            if self.phase == Phase::Exit {
                self.begin(Phase::Enter, self.current().on_enter.clone());
                continue;
            }
            self.phase = Phase::Idle;
            self.group.group = None;
            self.start_timer(player, rng);
        }
    }

    fn start_timer(&mut self, player: &Player, rng: &mut Rng) {
        self.timer = Timer::Off;
        if !self.gestures {
            return;
        }
        if let Some(idle) = &self.current().idle {
            let due = rng.uniform(idle.min_interval, idle.max_interval) / player.profile().idle_frequency;
            self.timer = Timer::Counting;
            self.due = due;
        }
    }

    fn pick(&mut self, idle: &Idle, player: &Player, rng: &mut Rng) -> Option<Action> {
        let n = idle.actions.len();
        if idle.selection == Selection::Sequence {
            let pick = (0..n).map(|k| (self.sequence_index + k) % n).find(|&i| allowed(player, idle.actions[i].motion));
            self.sequence_index = (pick.unwrap_or(self.sequence_index) + 1) % n;
            return pick.map(|i| idle.actions[i]);
        }
        let mut choices: Vec<Action> = idle.actions.iter().copied().filter(|a| allowed(player, a.motion)).collect();
        if idle.avoid_repeat && choices.iter().any(|a| Some(a.motion) != self.last_gesture) {
            choices.retain(|a| Some(a.motion) != self.last_gesture);
        }
        let mut u = rng.uniform(0.0, choices.iter().map(|a| a.weight).sum());
        for a in &choices {
            u -= a.weight;
            if u < 0.0 {
                return Some(*a);
            }
        }
        choices.last().copied()
    }

    fn make_gesture(&mut self, player: &mut Player, rng: &mut Rng) {
        let Some(idle) = self.current().idle.clone() else { return };
        if let Some(a) = self.pick(&idle, player, rng) {
            let mirror = match idle.mirror {
                MirrorMode::Random => rng.uniform(0.0, 1.0) < 0.5,
                MirrorMode::Alternate => self.gestures_made.is_multiple_of(2),
                MirrorMode::None => false,
            };
            let started = player.try_start(a.motion, Source::Activity, a.speed, a.intensity, mirror, self.group.run);
            self.settle(player, rng);
            if started {
                self.last_gesture = Some(a.motion);
                self.gestures_made += 1;
                self.timer = Timer::WaitingTrack;
                return;
            }
        }
        self.start_timer(player, rng);
    }

    /** Replaces the interaction that is playing. None only ends it. */
    pub(crate) fn interact(&mut self, group: Option<Group>, player: &mut Player, rng: &mut Rng) -> bool {
        let run = self.next_run();
        self.interaction.run = run;
        player.cancel_where(|source, _| source == Source::Interaction);
        self.settle(player, rng);
        self.interaction = GroupRun::new(group, run);
        let started = self.interaction.step(player, Source::Interaction);
        self.settle(player, rng);
        started
    }

    pub(crate) fn change_frequency(&mut self, from: f32, to: f32) {
        if self.timer == Timer::Counting {
            self.due *= from / to;
        }
    }

    pub(crate) fn update(&mut self, dt: f32, player: &mut Player, rng: &mut Rng) {
        self.settle(player, rng);
        if self.group.pending {
            self.advance(player, rng);
        }
        if self.interaction.pending {
            if !self.interaction.step(player, Source::Interaction) {
                self.interaction.group = None;
            }
            self.settle(player, rng);
        }
        if self.timer == Timer::Counting {
            self.due -= dt;
            if self.due <= 0.0 {
                self.make_gesture(player, rng);
            }
        }
    }

    /** After a call that ends tracks outside of `update`. */
    pub(crate) fn hear(&mut self, player: &mut Player, rng: &mut Rng) {
        self.settle(player, rng);
    }
}

/** Reads the numbers that the web API sends a behavior as. None when one of them is not allowed. */
struct Reader<'a>(&'a [f32]);

impl Reader<'_> {
    fn next(&mut self) -> Option<f32> {
        let (first, rest) = self.0.split_first()?;
        self.0 = rest;
        first.is_finite().then_some(*first)
    }
    fn range(&mut self, lo: f32, hi: f32) -> Option<f32> {
        self.next().filter(|v| (lo..=hi).contains(v))
    }
    fn integer(&mut self, lo: usize, hi: usize) -> Option<usize> {
        self.range(lo as f32, hi as f32).filter(|v| v.fract() == 0.0).map(|v| v as usize)
    }
    fn flag(&mut self) -> Option<bool> {
        Some(self.integer(0, 1)? == 1)
    }

    fn action(&mut self, weighted: bool) -> Option<Action> {
        let motion = Motion::from_index(self.integer(0, Motion::ALL.len() - 1)?).filter(|m| !m.is_base())?;
        let speed = self.range(0.25, 3.0)?;
        let intensity = self.range(0.0, 1.0)?;
        let weight = if weighted { self.range(0.0, 1000.0).filter(|w| *w > 0.0)? } else { 1.0 };
        Some(Action { motion, speed, intensity, weight })
    }

    fn group(&mut self) -> Option<Option<Group>> {
        if !self.flag()? {
            return Some(None);
        }
        let mode = if self.flag()? { GroupMode::Parallel } else { GroupMode::Sequence };
        let mirror = self.flag()?;
        let count = self.integer(1, MAX_GROUP_ACTIONS)?;
        let actions = (0..count).map(|_| self.action(false)).collect::<Option<_>>()?;
        let group = Group { mode, mirror, actions };
        (mode == GroupMode::Sequence || !group.channels_overlap()).then_some(Some(group))
    }

    fn idle(&mut self) -> Option<Option<Idle>> {
        if !self.flag()? {
            return Some(None);
        }
        let selection = if self.flag()? { Selection::Sequence } else { Selection::Random };
        let mirror = [MirrorMode::None, MirrorMode::Random, MirrorMode::Alternate][self.integer(0, 2)?];
        let avoid_repeat = self.flag()?;
        let lo = self.range(0.0, MAX_INTERVAL * 1000.0)?;
        let hi = self.range(lo, MAX_INTERVAL * 1000.0)?;
        let count = self.integer(1, MAX_IDLE_ACTIONS)?;
        let actions = (0..count).map(|_| self.action(true)).collect::<Option<_>>()?;
        Some(Some(Idle { selection, mirror, avoid_repeat, min_interval: lo / 1000.0, max_interval: hi / 1000.0, actions }))
    }
}

/** None for data that is not allowed, Some(None) for no group. */
pub fn decode_group(data: &[f32]) -> Option<Option<Group>> {
    let mut r = Reader(data);
    let group = r.group()?;
    r.0.is_empty().then_some(group)
}

/** The same as src/behaviors.ts. The accessories go another way. */
pub fn decode_behavior(data: &[f32]) -> Option<Definition> {
    use Posture::*;
    let mut r = Reader(data);
    let posture = [Neutral, Bowed, Attentive, Drowsy, Tired][r.integer(0, 4)?];
    let (on_enter, idle, on_exit) = (r.group()?, r.idle()?, r.group()?);
    r.0.is_empty().then_some(Definition { posture, on_enter, idle, on_exit, accessories: Vec::new() })
}

pub fn encode_behavior(d: &Definition) -> Vec<f32> {
    fn group(out: &mut Vec<f32>, g: &Option<Group>) {
        let Some(g) = g else { return out.push(0.0) };
        out.extend([1.0, g.mode as u8 as f32, f32::from(g.mirror), g.actions.len() as f32]);
        for a in &g.actions {
            out.extend([a.motion as u8 as f32, a.speed, a.intensity]);
        }
    }
    let mut out = vec![d.posture as u8 as f32];
    group(&mut out, &d.on_enter);
    match &d.idle {
        None => out.push(0.0),
        Some(i) => {
            out.extend([1.0, i.selection as u8 as f32, i.mirror as u8 as f32, f32::from(i.avoid_repeat)]);
            out.extend([i.min_interval * 1000.0, i.max_interval * 1000.0, i.actions.len() as f32]);
            for a in &i.actions {
                out.extend([a.motion as u8 as f32, a.speed, a.intensity, a.weight]);
            }
        }
    }
    group(&mut out, &d.on_exit);
    out
}
