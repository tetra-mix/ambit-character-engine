use std::ptr::{null, null_mut};

use ambit_core::glam::Mat4;
use ambit_core::motion::{Activity, Motion};
use ambit_core::session::Session;
use ambit_native::character_ffi::*;

use super::scenario::{boy_description, read};

const OK: i32 = 0;
const INVALID_MODEL: i32 = 1;
const INVALID_CONFIG: i32 = 3;
const LIMIT_EXCEEDED: i32 = 5;
const INVALID_ARGUMENT: i32 = 8;
const INVALID_STATE: i32 = 9;
const BUFFER_TOO_SMALL: i32 = 10;

const STARTED: u32 = 0;
const UNSUPPORTED: u32 = 1;
const BLOCKED: u32 = 2;

const EVENTS: usize = 1024;

fn str(s: &str) -> AmbitStr {
    AmbitStr { data: s.as_ptr().cast(), len: s.len() }
}
const NOTHING: AmbitStr = AmbitStr { data: null(), len: 0 };

/** The same boy as `boy_description`, as a host in C would describe it. */
struct Desc {
    bindings: Vec<AmbitBinding>,
    anchors: Vec<AmbitAnchor>,
    jump: f32,
    tilt: f32,
}

impl Desc {
    fn new() -> Self {
        let binding = |(face, node)| AmbitBinding { face, node: str(node), target: str("Blink") };
        let anchor =
            |name, position, w| AmbitAnchor { name: str(name), node: str("Head"), position, rotation_xyzw: [0.0, 0.0, 0.0, w] };
        Self {
            bindings: [(0, "Eye.L"), (0, "Glint.L"), (1, "Eye.R"), (1, "Glint.R")].map(binding).into(),
            anchors: vec![anchor("head", [0.0, 449.4311, 9.3837], 1.0), anchor("face", [0.0, -175.9449, 487.4598], 2.0)],
            jump: 0.15,
            tilt: 16.0,
        }
    }
    fn get(&self) -> AmbitModelDesc {
        AmbitModelDesc {
            struct_size: size_of::<AmbitModelDesc>() as u32,
            jump_height: self.jump,
            tilt_degrees: self.tilt,
            bindings: self.bindings.as_ptr(),
            binding_count: self.bindings.len(),
            anchors: self.anchors.as_ptr(),
            anchor_count: self.anchors.len(),
        }
    }
}

fn options(seed: u64) -> AmbitOptions {
    AmbitOptions { struct_size: size_of::<AmbitOptions>() as u32, abi_version: 1, seed }
}

fn empty_snapshot() -> AmbitSnapshot {
    // SAFETY: it is all numbers.
    let zero: AmbitSnapshot = unsafe { std::mem::zeroed() };
    AmbitSnapshot { struct_size: size_of::<AmbitSnapshot>() as u32, ..zero }
}

/** What moves. */
fn pose(s: &AmbitSnapshot) -> ([f32; 16], [f32; 4], [f32; 3]) {
    (s.root_column_major, s.face, [s.extent_radius, s.extent_top, s.jump_height])
}

/** A well-behaved host. Every pointer it hands over is alive, as the calls ask, which is all the `unsafe` here needs. */
struct Host(*mut AmbitInstance);

impl Host {
    fn bare(seed: u64) -> Self {
        let mut instance = null_mut();
        assert_eq!(unsafe { ambit_create(&options(seed), &mut instance) }, OK);
        assert!(!instance.is_null());
        Self(instance)
    }
    fn new(seed: u64) -> Self {
        let host = Self::bare(seed);
        assert_eq!(host.load(&read("3Dmodels/boy/model.glb"), &Desc::new()), OK);
        host
    }
    fn load(&self, bytes: &[u8], d: &Desc) -> i32 {
        unsafe { ambit_load_model(self.0, bytes.as_ptr(), bytes.len(), &d.get()) }
    }
    fn play(&self, motion: Motion) -> u32 {
        self.play_as(motion as u32, 1.0, 1.0)
    }
    fn play_as(&self, motion: u32, speed: f32, intensity: f32) -> u32 {
        let mut result = 99;
        assert_eq!(unsafe { ambit_play(self.0, motion, speed, intensity, &mut result) }, OK);
        result
    }
    fn activity(&self, activity: Activity) {
        assert_eq!(unsafe { ambit_set_activity(self.0, activity as u32) }, OK);
    }
    fn tick(&self, dt: f64) {
        assert_eq!(unsafe { ambit_tick(self.0, dt) }, OK);
    }
    fn halt(&self, halted: u32) {
        assert_eq!(unsafe { ambit_set_halted(self.0, halted) }, OK);
    }
    fn snapshot(&self) -> AmbitSnapshot {
        let mut s = empty_snapshot();
        assert_eq!(unsafe { ambit_get_snapshot(self.0, &mut s) }, OK);
        s
    }
    fn waiting(&self) -> usize {
        let mut n = 0;
        assert_eq!(unsafe { ambit_read_events(self.0, null_mut(), 0, &mut n) }, OK);
        n
    }
    fn read(&self) -> Vec<AmbitEvent> {
        let mut out = vec![AmbitEvent::default(); self.waiting()];
        let mut n = 0;
        assert_eq!(unsafe { ambit_read_events(self.0, out.as_mut_ptr(), out.len(), &mut n) }, OK);
        assert_eq!(n, out.len());
        out
    }
    fn dropped(&self) -> u64 {
        let mut n = 0;
        assert_eq!(unsafe { ambit_get_event_stats(self.0, &mut n) }, OK);
        n
    }
    fn error(&self) -> String {
        let mut n = 0;
        assert_eq!(unsafe { ambit_get_error(self.0, null_mut(), 0, &mut n) }, OK);
        let mut out = vec![b'?'; n];
        assert_eq!(unsafe { ambit_get_error(self.0, out.as_mut_ptr().cast(), n, &mut n) }, OK);
        assert_eq!(out.pop(), Some(0));
        String::from_utf8(out).unwrap()
    }
}
impl Drop for Host {
    fn drop(&mut self) {
        assert_eq!(unsafe { ambit_destroy(&mut self.0) }, OK);
        assert!(self.0.is_null());
    }
}

#[test]
fn the_names_of_the_header_have_the_numbers_of_the_core() {
    let header = include_str!("../../include/ambit.h");
    let number = |name: String| {
        let start = header.find(&format!("  {name} = ")).unwrap_or_else(|| panic!("no {name}")) + name.len() + 5;
        header[start..].split([',', '\n']).next().unwrap().trim().parse::<usize>().unwrap()
    };
    // LeanInToRead is LEAN_IN_TO_READ, and TakeABow is TAKE_A_BOW.
    let screaming = |name: &str| {
        let mut out = String::new();
        for c in name.chars() {
            if c.is_ascii_uppercase() {
                out.push('_');
            }
            out.push(c.to_ascii_uppercase());
        }
        out
    };
    for (i, activity) in Activity::ALL.iter().enumerate() {
        assert_eq!(number(format!("AMBIT_ACTIVITY{}", screaming(activity.name()))), i);
    }
    for (i, motion) in Motion::ALL.iter().enumerate() {
        assert_eq!(number(format!("AMBIT_MOTION{}", screaming(motion.name()))), i);
    }
    assert_eq!(number("AMBIT_ACTIVITY_COUNT".into()), Activity::ALL.len());
    assert_eq!(number("AMBIT_MOTION_COUNT".into()), Motion::ALL.len());
}

#[test]
fn a_character_moves_exactly_as_the_session_does() {
    let host = Host::new(5);
    let mut session = Session::new(5);
    let d = boy_description();
    let (data, _) = super::bind(&read("3Dmodels/boy/model.glb"), &d);
    session.set_model(&data, d);
    let mut events = 0;
    for i in 0..3600 {
        if i % 300 == 0 {
            let activity = Activity::from_index(i / 300 % Activity::ALL.len()).unwrap();
            host.activity(activity);
            session.set_activity(activity);
        }
        if i % 60 == 30 {
            let motion = i / 60 % Motion::ALL.len();
            let result = session.play(Motion::from_index(motion).unwrap(), 1.5, 0.5);
            assert_eq!(host.play_as(motion as u32, 1.5, 0.5), result as u32);
        }
        if i == 1000 || i == 1100 {
            assert_eq!(unsafe { ambit_set_reduced_motion(host.0, u32::from(i == 1000)) }, OK);
            session.set_reduced_motion(i == 1000);
        }
        if i == 2000 || i == 2600 {
            assert_eq!(unsafe { ambit_set_gestures(host.0, u32::from(i == 2600)) }, OK);
            session.set_gestures(i == 2600);
        }
        host.tick(1.0 / 60.0);
        session.tick(1.0 / 60.0);
        let (got, wanted) = (host.snapshot(), session.state());
        assert_eq!(Mat4::from_cols_array(&got.root_column_major), wanted.root);
        assert_eq!(got.face[..], wanted.face[..4]);
        assert_eq!((got.extent_radius, got.extent_top), (wanted.extent.radius, wanted.extent.top));
        assert_eq!((got.jump_height, got.frame_no), (wanted.jump_height, i as u64 + 1));
        let wanted: Vec<AmbitEvent> = session.take_events().into_iter().map(Into::into).collect();
        assert_eq!(host.read(), wanted);
        events += wanted.len();
    }
    assert!(events > 60);
}

#[test]
fn without_gestures_only_what_the_host_plays_starts() {
    let host = Host::new(9);
    // Gestures give no events. Of what is always on, nothing turns the head to a side.
    let furthest_turn = |activity| {
        host.activity(activity);
        let turn = |_| {
            host.tick(0.05);
            host.snapshot().root_column_major[8].abs()
        };
        (0..1200).map(turn).fold(0.0, f32::max)
    };
    assert!(furthest_turn(Activity::Searching) > 0.1);
    assert_eq!(unsafe { ambit_set_gestures(host.0, 0) }, OK);
    (0..100).for_each(|_| host.tick(0.1));
    assert!(furthest_turn(Activity::Searching) < 0.02);
    assert_eq!(host.play(Motion::TurnToProfile), STARTED);
    assert!(furthest_turn(Activity::Searching) > 0.5);
}

#[test]
fn create_checks_the_version_and_the_size_of_its_options() {
    let create = |o: *const AmbitOptions| {
        let mut instance = std::ptr::dangling_mut();
        let status = unsafe { ambit_create(o, &mut instance) };
        assert_eq!(instance.is_null(), status != OK);
        unsafe { ambit_destroy(&mut instance) };
        status
    };
    let good = options(0);
    assert_eq!(create(&good), OK);
    assert_eq!(create(null()), INVALID_ARGUMENT);
    assert_eq!(unsafe { ambit_create(&good, null_mut()) }, INVALID_ARGUMENT);
    for bad in [
        AmbitOptions { abi_version: 2, ..good },
        AmbitOptions { struct_size: good.struct_size - 1, ..good },
        AmbitOptions { struct_size: u32::MAX, ..good },
    ] {
        assert_eq!(create(&bad), INVALID_ARGUMENT);
    }
    assert_eq!(ambit_abi_version(), 1);

    // A newer host may have more fields, as long as it does not use them.
    #[repr(C)]
    struct Newer(AmbitOptions, u64);
    let newer = |extra| Newer(AmbitOptions { struct_size: size_of::<Newer>() as u32, ..good }, extra);
    assert_eq!(create(std::ptr::from_ref(&newer(0)).cast()), OK);
    assert_eq!(create(std::ptr::from_ref(&newer(1)).cast()), INVALID_ARGUMENT);
    assert_eq!(unsafe { ambit_destroy(null_mut()) }, OK);
}

#[test]
fn wrong_arguments_are_refused_explained_and_change_nothing() {
    let host = Host::new(1);
    let i = host.0;
    host.tick(0.05);
    let before = host.snapshot();
    assert_eq!(host.error(), "");
    let mut result = 7;
    let mut n = 0;
    let (nan, inf, wink) = (f32::NAN, f32::INFINITY, Motion::Wink as u32);
    unsafe {
        assert_eq!(ambit_set_activity(i, Activity::ALL.len() as u32), INVALID_ARGUMENT);
        assert_eq!(host.error(), "unknown activity");
        assert_eq!(ambit_play(i, Motion::ALL.len() as u32, 1.0, 1.0, &mut result), INVALID_ARGUMENT);
        assert_eq!(ambit_play(i, wink, 1.0, 1.0, null_mut()), INVALID_ARGUMENT);
        for speed in [0.2, 3.1, nan, inf] {
            assert_eq!(ambit_play(i, wink, speed, 1.0, &mut result), INVALID_ARGUMENT);
        }
        for intensity in [-0.1, 1.1, nan] {
            assert_eq!(ambit_play(i, wink, 1.0, intensity, &mut result), INVALID_ARGUMENT);
        }
        assert_eq!(result, 7);
        for dt in [-0.1, f64::NAN, f64::INFINITY] {
            assert_eq!(ambit_tick(i, dt), INVALID_ARGUMENT);
        }
        assert_eq!(ambit_set_halted(i, 2), INVALID_ARGUMENT);
        assert_eq!(ambit_set_reduced_motion(i, 2), INVALID_ARGUMENT);
        assert_eq!(ambit_set_gestures(i, 2), INVALID_ARGUMENT);
        let mut small = AmbitSnapshot { struct_size: size_of::<AmbitSnapshot>() as u32 - 4, ..empty_snapshot() };
        assert_eq!(ambit_get_snapshot(i, &mut small), INVALID_ARGUMENT);
        assert_eq!(ambit_get_snapshot(i, null_mut()), INVALID_ARGUMENT);
        assert_eq!(ambit_read_events(i, null_mut(), 3, &mut n), INVALID_ARGUMENT);
        assert_eq!(ambit_read_events(i, null_mut(), 0, null_mut()), INVALID_ARGUMENT);
        assert_eq!(ambit_get_event_stats(i, null_mut()), INVALID_ARGUMENT);

        assert_eq!(ambit_tick(null_mut(), 0.0), INVALID_ARGUMENT);
        assert_eq!(ambit_set_activity(null_mut(), 0), INVALID_ARGUMENT);
        assert_eq!(ambit_get_error(null_mut(), null_mut(), 0, &mut n), INVALID_ARGUMENT);
        assert_eq!(ambit_get_snapshot(null_mut(), &mut small), INVALID_ARGUMENT);
        assert_eq!(ambit_load_model(null_mut(), null(), 0, null()), INVALID_ARGUMENT);
    }
    let after = host.snapshot();
    assert_eq!((pose(&before), after.frame_no), (pose(&after), 1));
}

#[test]
fn asking_for_the_error_does_not_change_it_and_a_short_buffer_is_left_alone() {
    let host = Host::new(1);
    let mut out = *b"abc\0";
    let mut required = 0;
    unsafe {
        assert_eq!(ambit_set_activity(host.0, 1000), INVALID_ARGUMENT);
        assert_eq!(ambit_get_error(host.0, out.as_mut_ptr().cast(), 4, &mut required), BUFFER_TOO_SMALL);
        assert_eq!((required, &out), ("unknown activity".len() + 1, b"abc\0"));
        assert_eq!(ambit_get_error(host.0, null_mut(), 4, &mut required), INVALID_ARGUMENT);
        assert_eq!(ambit_get_error(host.0, out.as_mut_ptr().cast(), 4, null_mut()), INVALID_ARGUMENT);
    }
    host.activity(Activity::Working);
    assert_eq!(host.error(), "unknown activity");
}

#[test]
fn what_needs_a_model_says_so_and_the_rest_works_without_one() {
    let host = Host::bare(1);
    let mut result = 0;
    unsafe {
        assert_eq!(ambit_tick(host.0, 0.01), INVALID_STATE);
        assert_eq!(ambit_play(host.0, Motion::LittleHop as u32, 1.0, 1.0, &mut result), INVALID_STATE);
        assert_eq!(ambit_get_snapshot(host.0, &mut empty_snapshot()), INVALID_STATE);
    }
    assert_eq!(host.error(), "no model is loaded");
    host.activity(Activity::Working);
    host.halt(0);
    assert_eq!(host.load(&read("3Dmodels/boy/model.glb"), &Desc::new()), OK);
    assert_eq!(host.snapshot().model_generation, 1);
}

#[test]
fn a_model_that_is_refused_leaves_the_old_one_in_place() {
    let host = Host::new(1);
    (0..20).for_each(|_| host.tick(0.05));
    let before = host.snapshot();
    let boy = read("3Dmodels/boy/model.glb");
    assert_eq!(host.load(&boy[..boy.len() / 2], &Desc::new()), INVALID_MODEL);
    assert_ne!(host.error(), "");
    assert_eq!(host.load(&[], &Desc::new()), INVALID_ARGUMENT);
    assert_eq!(unsafe { ambit_load_model(host.0, boy.as_ptr(), boy.len(), null()) }, INVALID_ARGUMENT);

    let long = "x".repeat(257);
    let refused = |status, change: &dyn Fn(&mut Desc)| {
        let mut d = Desc::new();
        change(&mut d);
        assert_eq!(host.load(&boy, &d), status, "{}", host.error());
    };
    for v in [-0.01, 0.31, f32::NAN] {
        refused(INVALID_CONFIG, &|d| d.jump = v);
    }
    for v in [-1.0, 31.0, f32::NAN] {
        refused(INVALID_CONFIG, &|d| d.tilt = v);
    }
    refused(INVALID_CONFIG, &|d| d.bindings[0].face = 4);
    refused(INVALID_CONFIG, &|d| d.bindings[0].node = NOTHING);
    refused(INVALID_ARGUMENT, &|d| d.bindings[0].node = AmbitStr { len: 5, ..NOTHING });
    refused(INVALID_CONFIG, &|d| d.bindings[0].target = str("a\0b"));
    refused(INVALID_CONFIG, &|d| d.anchors[0].name = str(&long));
    refused(INVALID_CONFIG, &|d| d.anchors[1].name = str("head"));
    refused(INVALID_CONFIG, &|d| d.anchors[1].position[2] = f32::INFINITY);
    refused(INVALID_CONFIG, &|d| d.anchors[1].rotation_xyzw = [0.0; 4]);
    refused(LIMIT_EXCEEDED, &|d| d.anchors.resize(33, d.anchors[0]));
    refused(LIMIT_EXCEEDED, &|d| d.bindings.resize(257, d.bindings[0]));

    let d = Desc::new();
    for desc in [AmbitModelDesc { bindings: null(), ..d.get() }, AmbitModelDesc { struct_size: 8, ..d.get() }] {
        assert_eq!(unsafe { ambit_load_model(host.0, boy.as_ptr(), boy.len(), &desc) }, INVALID_ARGUMENT);
    }
    let after = host.snapshot();
    assert_eq!((pose(&before), before.frame_no, 1), (pose(&after), after.frame_no, after.model_generation));
    assert_eq!(host.load(&boy, &Desc { jump: 0.3, ..d }), OK);
    assert_eq!((host.snapshot().model_generation, host.snapshot().jump_height), (2, 0.3));
}

#[test]
fn events_are_read_in_order_once_and_only_when_all_of_them_fit() {
    let host = Host::new(1);
    assert_eq!(host.play(Motion::LittleHop), STARTED);
    assert_eq!(host.play(Motion::TakeABow), STARTED);
    assert_eq!(host.play(Motion::RaiseABrow), UNSUPPORTED);
    let nine = AmbitEvent { kind: 9, motion: 9, reason: 9 };
    let (mut out, mut n) = ([nine; 3], 0);
    assert_eq!(unsafe { ambit_read_events(host.0, out.as_mut_ptr(), 2, &mut n) }, BUFFER_TOO_SMALL);
    assert_eq!((n, out[0]), (3, nine));
    let (hop, bow) = (Motion::LittleHop as u32, Motion::TakeABow as u32);
    let event = |kind, motion, reason| AmbitEvent { kind, motion, reason };
    assert_eq!(host.read(), [event(0, hop, 0), event(1, hop, 1), event(0, bow, 0)]);
    assert_eq!(host.waiting(), 0);
    (0..60).for_each(|_| host.tick(0.1));
    assert_eq!(host.read(), [event(1, bow, 0)]);
}

#[test]
fn a_host_that_never_reads_keeps_the_newest_events_and_learns_how_many_were_lost() {
    let (host, other) = (Host::new(1), Host::new(1));
    // Each play after the first gives an End and a Start.
    for i in 0..1000 {
        host.play(if i % 2 == 1 { Motion::LittleHop } else { Motion::TakeABow });
    }
    let lost = 1999 - EVENTS as u64;
    assert_eq!((host.waiting(), host.dropped()), (EVENTS, lost));
    let events = host.read();
    assert_eq!(events.last().map(|e| (e.kind, e.motion)), Some((0, Motion::LittleHop as u32)));
    assert!(events.windows(2).all(|pair| pair[0].kind != pair[1].kind));
    assert_eq!((host.waiting(), host.dropped()), (0, lost));
    assert_eq!((other.waiting(), other.dropped()), (0, 0));
}

#[test]
fn two_instances_share_nothing() {
    let all = [Host::new(1), Host::new(1), Host::new(1)];
    for i in 0..100 {
        match i {
            10 => assert_eq!(all[0].play(Motion::Backflip), STARTED),
            20 => all[0].halt(1),
            _ => {}
        }
        all.iter().for_each(|h| h.tick(0.03));
    }
    let [a, b, c] = all.each_ref().map(|h| pose(&h.snapshot()));
    assert_eq!(b, c);
    assert_ne!(a, b);
    assert_eq!((all[1].waiting(), all[1].error().as_str()), (0, ""));
}

#[test]
fn a_halted_clock_is_not_caught_up_with_and_a_long_step_is_cut() {
    let (a, b) = (Host::new(3), Host::new(3));
    for h in [&a, &b] {
        h.play(Motion::TakeABow);
    }
    a.tick(0.1);
    b.tick(5.0);
    assert_eq!(pose(&a.snapshot()), pose(&b.snapshot()));
    a.halt(1);
    assert_eq!(a.play(Motion::Wink), BLOCKED);
    (0..100).for_each(|_| a.tick(0.1));
    a.halt(0);
    a.tick(0.05);
    b.tick(0.05);
    assert_eq!(pose(&a.snapshot()), pose(&b.snapshot()));
}
