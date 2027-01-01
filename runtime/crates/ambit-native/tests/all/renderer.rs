use std::ffi::c_char;
use std::ptr::null_mut;

use ambit_native::renderer_ffi::*;

use super::repository;

const INVALID: i32 = 1;
const STALE: i32 = 2;
const UNSUPPORTED: i32 = 3;

const ACTIVITY: u32 = 1;
const PLAY: u32 = 2;
const EQUIP: u32 = 3;
const REMOVE: u32 = 4;
const REDUCED_MOTION: u32 = 5;
const GESTURES: u32 = 6;

fn str(s: &str) -> AnrStr {
    AnrStr { ptr: s.as_ptr().cast::<c_char>(), len: s.len() }
}

fn last_error() -> String {
    let mut size = 0;
    let mut out = Vec::new();
    // SAFETY: the buffer has the size that is asked for.
    unsafe {
        anr_get_error(null_mut(), 0, &mut size);
        out.resize(size, 0u8);
        anr_get_error(out.as_mut_ptr().cast(), size, &mut size);
    }
    out.pop();
    String::from_utf8(out).unwrap()
}

#[track_caller]
fn ok(status: i32) {
    assert_eq!(status, 0, "{}", last_error());
}

#[derive(Clone, PartialEq)]
struct Picture {
    width: usize,
    rgba: Vec<u8>,
}

impl Picture {
    fn at(&self, x: usize, y: usize) -> [u8; 4] {
        self.rgba[4 * (y * self.width + x)..][..4].try_into().unwrap()
    }
    fn pixels(&self) -> impl Iterator<Item = [u8; 4]> {
        self.rgba.as_chunks().0.iter().copied()
    }
    /** Pixels that are not empty, in a rectangle. */
    fn covered_in(&self, xs: std::ops::Range<usize>, ys: std::ops::Range<usize>) -> usize {
        ys.map(|y| xs.clone().filter(|&x| self.at(x, y)[3] > 0).count()).sum()
    }
    fn covered(&self) -> usize {
        self.pixels().filter(|p| p[3] > 0).count()
    }
    fn different(&self, other: &Self) -> usize {
        let far = |(a, b): &([u8; 4], [u8; 4])| (0..4).map(|c| u32::from(a[c].abs_diff(b[c]))).sum::<u32>() > 24;
        self.pixels().zip(other.pixels()).filter(far).count()
    }
}

/** A well-behaved host. Every pointer it hands over is alive, as the calls ask, which is all the `unsafe` here needs. */
struct Stage {
    surface: *mut AnrSurface,
    ctx: *mut AnrCtx,
    size: (usize, usize),
}

impl Stage {
    fn new(width: usize, height: usize) -> Self {
        let mut s = Self { surface: null_mut(), ctx: null_mut(), size: (width, height) };
        ok(unsafe { anr_surface_offscreen(width as i32, height as i32, &mut s.surface) });
        ok(s.create(s.surface).map(|ctx| s.ctx = ctx).err().unwrap_or(0));
        s
    }
    fn create(&self, surface: *mut AnrSurface) -> Result<*mut AnrCtx, i32> {
        let mut ctx = null_mut();
        let catalog = repository("3Dmodels/catalog.json");
        let status = unsafe { anr_create(surface, str(catalog.to_str().unwrap()), &mut ctx) };
        if status == 0 { Ok(ctx) } else { Err(status) }
    }
    fn load(&self, actor: u64, generation: u64, id: &str) -> i32 {
        unsafe { anr_load(self.ctx, actor, generation, str(id)) }
    }
    fn apply(&self, actor: u64, kind: u32, key: &str, slot: &str) -> i32 {
        unsafe { anr_apply(self.ctx, actor, 1, kind, str(key), str(slot)) }
    }
    fn dress(&self, actor: u64, generation: u64, preset: &str) -> i32 {
        unsafe { anr_dress(self.ctx, actor, generation, str(preset)) }
    }
    fn face(&self, actor: u64, yaw: f64, pitch: f64) -> i32 {
        unsafe { anr_face(self.ctx, actor, 1, yaw, pitch) }
    }
    fn bend(&self, actor: u64, roll: f64, stretch: f64) -> i32 {
        unsafe { anr_bend(self.ctx, actor, 1, roll, stretch) }
    }
    fn express(&self, actor: u64, key: &str, weight: f64) -> i32 {
        unsafe { anr_express(self.ctx, actor, 1, str(key), weight) }
    }
    fn cast(&self, actor: u64, shadow: AnrShadow) -> i32 {
        unsafe { anr_cast(self.ctx, actor, 1, &shadow) }
    }
    fn react(&self, actor: u64, reaction: u32, strength: f64) -> i32 {
        unsafe { anr_react(self.ctx, actor, 1, reaction, strength) }
    }
    fn frame(&self, placements: &[AnrPlacement], dt: f64) -> i32 {
        unsafe { anr_frame(self.ctx, placements.as_ptr(), placements.len(), dt) }
    }
    fn picture(&self, placements: &[AnrPlacement], dt: f64) -> Picture {
        let mut rgba = vec![0; self.size.0 * self.size.1 * 4];
        ok(self.frame(placements, dt));
        ok(unsafe { anr_surface_read(self.surface, rgba.as_mut_ptr(), rgba.len()) });
        Picture { width: self.size.0, rgba }
    }
}
impl Drop for Stage {
    fn drop(&mut self) {
        unsafe {
            anr_destroy(&mut self.ctx);
            anr_surface_destroy(&mut self.surface);
        }
        assert!(self.ctx.is_null() && self.surface.is_null());
    }
}

fn at(actor: u64, x: i32, y: i32, size: i32) -> AnrPlacement {
    AnrPlacement { actor, generation: 1, x, y, w: size, h: size }
}

#[test]
fn the_character_stands_upright_on_a_transparent_background() {
    let s = Stage::new(256, 256);
    ok(s.load(1, 1, "soft-boy"));
    let p = s.picture(&[at(1, 0, 0, 256)], 0.0);
    assert!([(0, 0), (255, 0), (0, 255)].iter().all(|&(x, y)| p.at(x, y)[3] == 0));
    assert!((256 * 256 / 5..256 * 256 * 4 / 5).contains(&p.covered()));
    // Black hair above, and a face below it.
    let top = (0..248).find(|&y| p.at(128, y)[3] == 255).unwrap();
    let (hair, face) = (p.at(128, top + 8), p.at(128, 165));
    assert!(hair[3] == 255 && hair[..3].iter().map(|&c| u32::from(c)).sum::<u32>() < 240, "{hair:?}");
    assert!(face[3] == 255 && face[0] > 170 && face[0] > face[2], "{face:?}");
    // Premultiplied: no color is above the alpha, and the edge is smooth.
    assert!(p.pixels().all(|c| c[..3].iter().all(|&v| v <= c[3].saturating_add(1))));
    assert!(p.pixels().filter(|c| c[3] > 0 && c[3] < 255).count() > 100);
}

#[test]
fn two_characters_stay_in_their_rectangles_counted_from_the_top_left() {
    let s = Stage::new(400, 200);
    ok(s.load(1, 1, "soft-boy"));
    ok(s.load(2, 1, "test-round"));
    let both = s.picture(&[at(1, 0, 0, 100), at(2, 200, 100, 100)], 0.0);
    let (left, right) = (both.covered_in(0..100, 0..100), both.covered_in(200..300, 100..200));
    assert!(left > 1000 && right > 1000 && both.covered() == left + right);
    assert_eq!(s.picture(&[at(2, 200, 100, 100)], 0.0).covered_in(0..200, 0..200), 0);
    assert_eq!(s.picture(&[], 0.0).covered(), 0);
}

#[test]
fn props_are_drawn_beside_the_characters_and_do_not_move_by_themselves() {
    let s = Stage::new(400, 100);
    ok(s.load(1, 1, "human-v1"));
    ok(s.load(2, 1, "human-v1"));
    let props = ["ball", "book", "laptop", "magnifier"];
    for (actor, id) in (3..).zip(props) {
        ok(s.load(actor, 1, id));
        ok(s.apply(actor, GESTURES, "off", ""));
    }
    let places: Vec<_> = (3..7).map(|actor| at(actor, 100 * (actor as i32 - 3), 0, 100)).collect();
    // Until they have stopped to breathe.
    (0..20).for_each(|_| ok(s.frame(&places, 0.1)));
    let first = s.picture(&places, 0.0);
    assert!((0..4).all(|i| first.covered_in(100 * i..100 * (i + 1), 0..100) > 1000));
    assert_eq!((0..60).map(|_| first.different(&s.picture(&places, 0.1))).max(), Some(0));
    // One looks through the lens, and the rest is solid.
    let glass = first.pixels().filter(|c| (40..200).contains(&c[3])).count();
    assert!(glass > 1000, "{glass}");
    let all: Vec<_> = [at(1, 0, 0, 100), at(2, 50, 0, 100)].into_iter().chain(places).collect();
    ok(s.frame(&all, 0.0));
    assert_eq!(s.frame(&vec![all[0]; 9], 0.0), INVALID);
    // A ball that has rolled for a quarter of a turn looks as before.
    ok(s.bend(3, 45.0, 1.0));
    let ball = [at(3, 0, 0, 100)];
    let right = s.picture(&ball, 0.0);
    ok(s.bend(3, -45.0, 1.0));
    assert!(right.different(&s.picture(&ball, 0.0)) < 60);
}

#[test]
fn a_placement_can_reach_over_the_edge() {
    let s = Stage::new(200, 200);
    ok(s.load(1, 1, "soft-boy"));
    let whole = s.picture(&[at(1, 0, 0, 200)], 0.0);
    for (x, y) in [(-60, -40), (50, 70), (-300, 0), (0, 250)] {
        let moved = s.picture(&[at(1, x, y, 200)], 0.0);
        let mut wrong = 0;
        for (to_x, to_y) in (0..200).flat_map(|y| (0..200).map(move |x| (x, y))) {
            let (from_x, from_y) = (to_x - x, to_y - y);
            let inside = (0..200).contains(&from_x) && (0..200).contains(&from_y);
            let wanted = if inside { whole.at(from_x as usize, from_y as usize) } else { [0; 4] };
            let got = moved.at(to_x as usize, to_y as usize);
            wrong += usize::from((0..4).any(|c| got[c].abs_diff(wanted[c]) > 2));
        }
        assert!(wrong <= 8, "{wrong} pixels at {x}, {y}");
    }
}

#[test]
fn the_later_placement_is_in_front_without_a_mix_of_the_two() {
    let s = Stage::new(200, 200);
    ok(s.load(1, 1, "soft-boy"));
    ok(s.load(2, 1, "test-round"));
    let (boy, round) = (at(1, 0, 0, 200), at(2, 0, 0, 200));
    for (front, back) in [(boy, round), (round, boy)] {
        let (alone, stacked) = (s.picture(&[front], 0.0), s.picture(&[back, front], 0.0));
        let solid: Vec<_> = alone.pixels().zip(stacked.pixels()).filter(|(a, _)| a[3] == 255).collect();
        assert!(solid.len() > 4000);
        assert!(solid.iter().all(|(a, b)| (0..4).all(|c| a[c].abs_diff(b[c]) <= 2)));
    }
}

#[test]
fn the_eyes_close_so_the_morph_targets_reach_the_gpu() {
    let s = Stage::new(300, 300);
    let whole = [at(1, 0, 0, 300)];
    ok(s.load(1, 1, "soft-boy"));
    ok(s.apply(1, REDUCED_MOTION, "on", ""));
    let open = s.picture(&whole, 0.0);
    ok(s.apply(1, PLAY, "EyesClosed", ""));
    let most = (0..20).map(|_| open.different(&s.picture(&whole, 0.05))).max().unwrap();
    assert!(most > 300, "{most}");
}

#[test]
fn glasses_go_on_and_come_off_again() {
    let s = Stage::new(300, 300);
    let picture = || s.picture(&[at(1, 0, 0, 300)], 0.0);
    ok(s.load(1, 1, "soft-boy"));
    let bare = picture();
    ok(s.apply(1, EQUIP, "glasses", ""));
    let changed = bare.different(&picture());
    assert!((301..9000).contains(&changed), "{changed}");
    ok(s.apply(1, REMOVE, "", "eyewear"));
    assert_eq!(bare.different(&picture()), 0);
    ok(s.apply(1, REMOVE, "", "eyewear"));
}

#[test]
fn a_character_is_dressed_from_a_preset_and_a_bad_one_changes_nothing() {
    let s = Stage::new(600, 300);
    let dress = |accessories: &str, more: &str| {
        let accessories = format!(r#""accessories": {{{accessories}}}"#);
        s.dress(1, 1, &format!(r#"{{"version": 2, "characterId": "human-v1", {accessories}{more}}}"#))
    };
    let picture = || s.picture(&[at(1, 0, 0, 300), at(2, 300, 0, 300)], 0.0);
    ok(s.load(1, 1, "human-v1"));
    ok(s.load(2, 1, "human-v1"));
    let plain = picture();
    let half = plain.covered_in(0..300, 0..300);
    assert!(half > 10000 && plain.covered_in(300..600, 0..300) == half);
    let red = r##", "parts": {"hair": "hair-twin-tails"}, "materials": {"hair": {"color": "#ff0000"}},
        "morphs": {"faceWidth": 1}"##;
    ok(dress("", red));
    let dressed = picture();
    let changed = |xs: std::ops::Range<usize>| {
        (0..300).flat_map(|y| xs.clone().map(move |x| (x, y))).filter(|&(x, y)| plain.at(x, y) != dressed.at(x, y)).count()
    };
    assert!(changed(0..300) > 5000 && changed(300..600) == 0);
    assert!(dressed.pixels().filter(|p| p[0] > 100 && p[1] < 30 && p[2] < 30).count() > 2000);
    assert_eq!(dress("", r#", "parts": {"hair": "hair-none"}"#), INVALID);
    assert!(last_error().contains("hair-none"));
    assert!(picture() == dressed);
    ok(dress(r#""headwear": {"asset": "hat"}"#, ""));
    assert!(dressed.different(&picture()) > 1000);
    ok(dress("", ""));
    assert_eq!(plain.different(&picture()), 0);
    ok(s.load(1, 2, "soft-boy"));
    assert_eq!((dress("", ""), s.dress(1, 2, "{}"), s.dress(2, 1, "")), (STALE, INVALID, INVALID));
}

/** How far to the right the skin is, on average, in 200 pixels from `left`. */
fn skin(p: &Picture, left: usize) -> f64 {
    let spots = (0..200).flat_map(|y| (0..200).map(move |x| (x, y)));
    let xs: Vec<usize> = spots
        .filter(|&(x, y)| {
            let c = p.at(left + x, y);
            c[3] == 255 && c[0] > 180
        })
        .map(|(x, _)| x)
        .collect();
    assert!(!xs.is_empty());
    xs.iter().sum::<usize>() as f64 / xs.len() as f64
}

#[test]
fn two_characters_turn_towards_each_other_and_back_to_the_front() {
    let s = Stage::new(400, 200);
    for actor in [1, 2] {
        ok(s.load(actor, 1, "soft-boy"));
        ok(s.apply(actor, REDUCED_MOTION, "on", ""));
    }
    let picture = || s.picture(&[at(1, 0, 0, 200), at(2, 200, 0, 200)], 0.0);
    let front = picture();
    ok(s.face(1, 32.0, 0.0));
    ok(s.face(2, -32.0, 0.0));
    let turned = picture();
    assert!(skin(&turned, 0) > skin(&front, 0) + 5.0);
    assert!(skin(&turned, 200) < skin(&front, 200) - 5.0);
    ok(s.face(1, 0.0, 0.0));
    ok(s.face(2, 0.0, 0.0));
    assert_eq!(front.different(&picture()), 0);
}

#[test]
fn a_bend_stays_until_the_host_lets_go() {
    let s = Stage::new(200, 200);
    ok(s.load(1, 1, "human-v1"));
    let picture = || s.picture(&[at(1, 0, 0, 200)], 0.0);
    let plain = picture();
    ok(s.bend(1, 20.0, 1.0));
    let tilted = picture();
    // Clockwise, about the middle, so that the chin goes to the left.
    assert!(skin(&tilted, 0) < skin(&plain, 0) - 5.0);
    assert_eq!(tilted.different(&picture()), 0);
    ok(s.bend(1, 0.0, 0.8));
    let top = |p: &Picture| (0..200).find(|&y| (0..200).any(|x| p.at(x, y)[3] > 0)).unwrap();
    assert!(top(&picture()) > top(&plain) + 10);
    ok(s.bend(1, 0.0, 1.0));
    assert_eq!(plain.different(&picture()), 0);
}

#[test]
fn the_flattest_and_the_tallest_are_not_cut_off() {
    let s = Stage::new(300, 300);
    ok(s.load(1, 1, "human-v1"));
    for hair in ["short", "afro", "twin-tails", "long"] {
        let parts =
            format!(r#"{{"version": 2, "characterId": "human-v1", "accessories": {{}}, "parts": {{"hair": "hair-{hair}"}}}}"#);
        ok(s.dress(1, 1, &parts));
        for stretch in [0.5, 1.3] {
            ok(s.bend(1, 0.0, stretch));
            let picture = s.picture(&[at(1, 50, 50, 200)], 0.0);
            // They may reach over their placement, but end before the part that is drawn does.
            let edge = (0..300).flat_map(|i| [(i, 0), (i, 299), (0, i), (299, i)]);
            assert_eq!(edge.filter(|&(x, y)| picture.at(x, y)[3] > 0).count(), 0, "{hair} {stretch}");
        }
    }
}

const NO_SHADOW: AnrShadow = AnrShadow {
    x: 0.0,
    y: 0.0,
    blur: 0.0,
    opacity: 0.0,
    ground_x: 0.0,
    ground_y: 0.0,
    ground_w: 0.0,
    ground_h: 0.0,
    ground_opacity: 0.0,
};

#[test]
fn an_outline_is_cast_behind_everyone_and_fades_with_its_blur() {
    let s = Stage::new(300, 200);
    ok(s.load(1, 1, "soft-boy"));
    ok(s.load(2, 1, "soft-boy"));
    let place = [at(1, 0, 20, 150), at(2, 150, 20, 150)];
    let plain = s.picture(&place, 0.0);
    // So far to the right that it is on the other one.
    ok(s.cast(1, AnrShadow { x: 60.0, blur: 1.0, opacity: 0.5, ..NO_SHADOW }));
    let cast = s.picture(&place, 0.0);
    let solid = |p: &Picture| p.pixels().map(|pixel| pixel[3] == 255).collect::<Vec<_>>();
    // The GPU of a Mac rounds a few of them the other way once something was drawn there before, so one step is no change.
    let apart = |a: [u8; 4], b: [u8; 4]| (0..4).map(|c| a[c].abs_diff(b[c])).max() > Some(1);
    let changed = plain.pixels().zip(cast.pixels()).enumerate().filter(|(_, (a, b))| a[3] == 255 && apart(*a, *b));
    let changed: Vec<_> = changed.map(|(i, (a, b))| (i % 300, i / 300, a, b)).collect();
    assert!(changed.is_empty(), "{changed:?}");
    assert!(solid(&cast) == solid(&plain));
    // As much as is not behind them, half as strong as they are.
    let shade = |p: &Picture| p.pixels().zip(plain.pixels()).filter(|(a, b)| b[3] == 0 && a[3] > 0).count();
    let darkest = |p: &Picture| p.pixels().zip(plain.pixels()).filter(|(_, b)| b[3] == 0).map(|(a, _)| a[3]).max();
    assert!(shade(&cast) > 1000, "{}", shade(&cast));
    assert!((126..=129).contains(&darkest(&cast).unwrap()), "{:?}", darkest(&cast));

    ok(s.cast(1, AnrShadow { x: 60.0, blur: 12.0, opacity: 0.5, ..NO_SHADOW }));
    let soft = s.picture(&place, 0.0);
    assert!(shade(&soft) > shade(&cast) * 3 / 2);
    ok(unsafe { anr_cast(s.ctx, 1, 1, std::ptr::null()) });
    assert!(s.picture(&place, 0.0).rgba == plain.rgba);
}

#[test]
fn a_shadow_is_where_the_outline_is_moved_to() {
    let s = Stage::new(301, 201);
    ok(s.load(1, 1, "soft-boy"));
    let plain = s.picture(&[at(1, 20, 20, 120)], 0.0);
    ok(s.cast(1, AnrShadow { x: 140.0, y: 30.0, blur: 0.5, opacity: 1.0, ..NO_SHADOW }));
    let cast = s.picture(&[at(1, 20, 20, 120)], 0.0);
    let apart = (0..160).flat_map(|y| (0..140).map(move |x| (x, y)));
    let wrong = apart.filter(|&(x, y)| plain.at(x, y)[3].abs_diff(cast.at(x + 140, y + 30)[3]) > 128).count();
    assert!(wrong < 80, "{wrong} of {}", plain.covered());
}

#[test]
fn the_ground_is_dark_in_the_middle_and_has_no_edge() {
    let s = Stage::new(200, 100);
    ok(s.load(1, 1, "soft-boy"));
    let ground = AnrShadow { ground_x: 140.0, ground_y: 50.0, ground_w: 40.0, ground_h: 20.0, ground_opacity: 0.6, ..NO_SHADOW };
    ok(s.cast(1, ground));
    let p = s.picture(&[at(1, 0, 0, 60)], 0.0);
    let alpha = |x, y| p.at(x, y)[3];
    assert!((151..=154).contains(&alpha(140, 50)), "{}", alpha(140, 50));
    assert!(alpha(120, 50) < alpha(130, 50) && alpha(177, 50) < 3 && alpha(140, 69) < 6);
    assert_eq!((alpha(181, 50), alpha(140, 71), alpha(99, 50)), (0, 0, 0));

    // It shows less of someone who jumps.
    ok(s.apply(1, PLAY, "LittleHop", ""));
    let least = (0..20).map(|_| s.picture(&[at(1, 0, 0, 60)], 0.05).at(140, 50)[3]).min().unwrap();
    assert!((40..140).contains(&least), "{least}");

    for bad in [
        AnrShadow { opacity: 1.1, ..ground },
        AnrShadow { blur: -1.0, ..ground },
        AnrShadow { x: f64::NAN, ..ground },
        AnrShadow { ground_w: -1.0, ..ground },
    ] {
        assert_eq!(s.cast(1, bad), 1);
    }
    assert_eq!(s.cast(2, ground), 2);
}

#[test]
fn an_expression_stays_until_the_host_lets_go() {
    // The same time passes for both, so that they breathe alike.
    let (s, other) = (Stage::new(200, 200), Stage::new(200, 200));
    for stage in [&s, &other] {
        ok(stage.load(1, 1, "human-v1"));
        ok(stage.apply(1, REDUCED_MOTION, "on", ""));
    }
    let different = |dt| s.picture(&[at(1, 0, 0, 200)], dt).different(&other.picture(&[at(1, 0, 0, 200)], dt));
    let own = "smile surprise worry sparkle proud scared sly drowsy pout flat teary yawn blush munch";
    for name in own.split(' ').chain(["eyelids"]) {
        ok(s.express(1, name, 1.0));
        assert!(different(0.1) > 20 && different(0.1) > 20, "{name}");
        ok(s.express(1, name, -1.0));
        // The lids open little by little.
        for _ in 0..4 {
            different(0.1);
        }
        assert_eq!(different(0.1), 0, "{name}");
    }
}

#[test]
fn a_reaction_looks_like_the_motion_it_picks() {
    let shown = |ask: &dyn Fn(&Stage) -> i32| {
        let s = Stage::new(200, 200);
        ok(s.load(1, 1, "human-v1"));
        s.picture(&[at(1, 0, 0, 200)], 0.0);
        ok(ask(&s));
        s.picture(&[at(1, 0, 0, 200)], 0.1);
        s.picture(&[at(1, 0, 0, 200)], 0.1)
    };
    let nothing = shown(&|_| 0);
    let motions = ["EyeSmile", "DoubleBlink", "LittleShiver", "PerkLittleHop", "CuriousTilt", "SquishAndStretch"];
    for (reaction, motion) in (1..).zip(motions) {
        let reacts = shown(&|s| s.react(1, reaction, 0.5));
        assert_eq!(reacts.different(&shown(&|s| s.apply(1, PLAY, motion, ""))), 0, "{motion}");
        assert!(reacts.different(&nothing) > 0, "{motion}");
    }
}

#[test]
fn a_resize_takes_effect_with_the_next_frame() {
    let mut s = Stage::new(100, 100);
    ok(s.load(1, 1, "test-wide"));
    let small = s.picture(&[at(1, 0, 0, 100)], 0.0);
    ok(unsafe { anr_surface_resize(s.surface, 200, 150) });
    s.size = (200, 150);
    assert_eq!(s.picture(&[at(1, 0, 0, 100)], 0.0).covered_in(0..100, 0..100), small.covered());
}

#[test]
fn every_refusal_has_its_status_and_a_reason() {
    let s = Stage::new(64, 64);
    assert_eq!(s.create(s.surface), Err(INVALID));
    let mut other = null_mut();
    assert_eq!(unsafe { anr_surface_offscreen(0, 8, &mut other) }, INVALID);
    assert!(other.is_null());
    assert_eq!(unsafe { anr_surface_wayland(null_mut(), null_mut(), 8, 8, &mut other) }, INVALID);
    assert!(other.is_null());
    let mut surface = s.surface;
    assert_eq!(unsafe { anr_surface_destroy(&mut surface) }, INVALID);
    assert!(!surface.is_null());

    assert_eq!(s.load(1, 1, "nobody"), INVALID);
    assert!(last_error().contains("nobody"));
    ok(s.load(1, 1, "test-round"));
    assert_eq!(s.load(1, 1, "soft-boy"), STALE);
    assert_eq!(s.apply(2, PLAY, "Wave", ""), STALE);
    for (kind, key, slot) in [
        (PLAY, "Dance", ""),
        (9, "", ""),
        (ACTIVITY, "Bored", ""),
        (REDUCED_MOTION, "yes", ""),
        (GESTURES, "", ""),
        (EQUIP, "cape", ""),
        (EQUIP, "hat", "a b"),
        (REMOVE, "", ""),
    ] {
        assert_eq!(s.apply(1, kind, key, slot), INVALID, "{kind} {key}");
    }
    // The test characters have no eyes that close.
    assert_eq!(s.apply(1, PLAY, "Wink", ""), UNSUPPORTED);
    ok(s.apply(1, GESTURES, "off", ""));
    assert_eq!((s.face(1, 46.0, 0.0), s.face(1, 0.0, -16.0), s.face(1, f64::NAN, 0.0)), (INVALID, INVALID, INVALID));
    assert_eq!(s.face(2, 0.0, 0.0), STALE);
    assert_eq!((s.bend(1, 46.0, 1.0), s.bend(1, 0.0, 0.4), s.bend(1, f64::NAN, 1.0)), (INVALID, INVALID, INVALID));
    assert_eq!((s.bend(2, 0.0, 1.0), s.express(2, "eyelids", 0.0)), (STALE, STALE));
    assert_eq!((s.express(1, "eyelids", 1.5), s.express(1, "eyelids", f64::NAN)), (INVALID, INVALID));
    assert_eq!((s.express(1, "eyelids", 0.5), s.express(1, "worry", 0.5)), (UNSUPPORTED, UNSUPPORTED));
    assert_eq!((s.react(1, 0, 1.0), s.react(1, 7, 1.0), s.react(2, 1, 1.0)), (INVALID, INVALID, STALE));
    assert_eq!((s.react(1, 1, -0.1), s.react(1, 1, 1.1), s.react(1, 1, f64::NAN)), (INVALID, INVALID, INVALID));
    assert_eq!(s.react(1, 2, 1.0), UNSUPPORTED);

    let one = at(1, 0, 0, 64);
    assert_eq!((s.frame(&[one; 3], 0.0), s.frame(&[one; 2], 0.0)), (INVALID, INVALID));
    assert_eq!(s.frame(&[AnrPlacement { generation: 7, ..one }], 0.0), STALE);
    assert_eq!(s.frame(&[at(1, 0, 0, 0)], 0.0), INVALID);
    assert_eq!(unsafe { anr_frame(s.ctx, std::ptr::null(), 1, 0.0) }, INVALID);
    assert_eq!((s.frame(&[one], -1.0), s.frame(&[one], f64::NAN)), (INVALID, INVALID));
    ok(s.frame(&[one], 1e9));
    let mut few = [0; 4];
    assert_eq!(unsafe { anr_surface_read(s.surface, few.as_mut_ptr(), 4) }, INVALID);
}

#[test]
fn two_windows_do_not_disturb_each_other() {
    let (a, b) = (Stage::new(100, 100), Stage::new(100, 100));
    ok(a.load(1, 1, "test-round"));
    ok(b.load(1, 1, "soft-boy"));
    let one = [at(1, 0, 0, 100)];
    let (round, boy) = (a.picture(&one, 0.0), b.picture(&one, 0.0));
    assert!(round.different(&boy) > 1000);
    drop(b);
    assert!(a.picture(&one, 0.0) == round);
}

#[test]
fn contexts_and_model_changes_leave_everything_working() {
    for _ in 0..20 {
        let s = Stage::new(64, 64);
        ok(s.load(1, 1, "test-round"));
        ok(s.apply(1, EQUIP, "hat", ""));
        ok(s.load(1, 2, "test-wide"));
        assert!(s.picture(&[AnrPlacement { generation: 2, ..at(1, 0, 0, 64) }], 0.03).covered() > 300);
        unsafe { anr_unload(s.ctx, 1, 1) };
        unsafe { anr_unload(s.ctx, 1, 2) };
        assert_eq!(s.picture(&[], 0.0).covered(), 0);
    }
}
