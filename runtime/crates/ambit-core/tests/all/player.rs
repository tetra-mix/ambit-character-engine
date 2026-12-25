use ambit_core::appearance::FollowMode;
use ambit_core::attachment::attachment_matrix;
use ambit_core::behavior::{Action, Definition, Group, Idle, MirrorMode, Selection};
use ambit_core::controller::Controller;
use ambit_core::frame::Frame;
use ambit_core::glam::{Mat4, Vec3};
use ambit_core::motion::{Activity, Motion, MotionConfig, Pose};
use ambit_core::player::Event::{Cancelled, Finished, Start};
use ambit_core::player::{Bend, PlayResult, Profile};
use ambit_core::reaction::Reaction;

use super::{STEP, controller, eyed, pitch, roll, run, yaw};

fn highest(c: &mut Controller, seconds: f32) -> f32 {
    most(c, seconds, |p| p.body.translate.y)
}

/** The largest value on the way, but never less than 0. */
fn most(c: &mut Controller, seconds: f32, value: impl Fn(&Pose) -> f32) -> f32 {
    (0..(seconds / STEP).round() as usize).fold(0.0, |best, _| {
        c.update(STEP);
        value(&c.pose()).max(best)
    })
}

fn sequence<const N: usize>(motions: [Motion; N]) -> Option<Group> {
    Some(Group::sequence(motions.map(Action::from)))
}

fn steady_idle(motion: Motion, seconds: f32) -> Option<Definition> {
    let idle = Idle {
        selection: Selection::Random,
        mirror: MirrorMode::None,
        avoid_repeat: false,
        min_interval: seconds,
        max_interval: seconds,
        actions: vec![motion.into()],
    };
    Some(Definition { idle: Some(idle), ..Definition::default() })
}

/** Seconds until a gesture starts. */
fn first_gesture(c: &mut Controller, limit: f32) -> f32 {
    let mut t = 0.0;
    while t < limit {
        c.update(STEP);
        t += STEP;
        if c.player().playing().any(|(_, _, at)| at == 0.0) {
            return t;
        }
    }
    panic!("no gesture in {limit} seconds");
}

fn blinks(c: &mut Controller, seconds: f32) -> usize {
    let mut closed = false;
    (0..(seconds / STEP) as usize)
        .filter(|_| {
            c.update(STEP);
            let before = std::mem::replace(&mut closed, c.pose().face[0] > 0.5);
            closed && !before
        })
        .count()
}

const SLOW: Profile = Profile { speed: 1.0, intensity: 1.0, idle_frequency: 1.0, blink_frequency: 1.0 };

#[test]
fn play_reports_start_once_and_end_once() {
    let mut c = eyed();
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Started);
    run(&mut c, 0.275);
    near!(c.pose().face[0], 1.0, 0.01);
    near!(c.pose().face[1], 0.0, 1e-6);
    run(&mut c, 0.3);
    assert_eq!(c.take_events(), [Start(Motion::Wink), Finished(Motion::Wink)]);
}

#[test]
fn speed_shortens_a_motion() {
    let mut c = eyed();
    c.play(Motion::TurnToProfile, 2.0, 1.0);
    run(&mut c, 1.05);
    assert_eq!(c.take_events(), [Start(Motion::TurnToProfile), Finished(Motion::TurnToProfile)]);
}

#[test]
fn an_interrupt_cancels_before_the_new_start_and_keeps_the_pose_continuous() {
    let mut c = eyed();
    c.play(Motion::LookAround, 1.0, 1.0);
    run(&mut c, 0.5);
    let before = yaw(c.pose().body.rotate);
    assert_eq!(c.play(Motion::SlowNod, 1.0, 1.0), PlayResult::Started);
    near!(yaw(c.pose().body.rotate), before, 1e-3);
    assert_eq!(c.take_events(), [Start(Motion::LookAround), Cancelled(Motion::LookAround), Start(Motion::SlowNod)]);
    run(&mut c, 0.2);
    near!(yaw(c.pose().body.rotate), 0.0, 1e-3);
}

#[test]
fn interrupting_twice_keeps_the_pose_continuous() {
    let mut c = eyed();
    c.play(Motion::LookAround, 1.0, 1.0);
    run(&mut c, 0.6);
    let mut last = yaw(c.pose().body.rotate);
    c.play(Motion::DoubleTake, 1.0, 1.0);
    for i in 0..60 {
        if i == 6 {
            c.play(Motion::Peek, 1.0, 1.0);
        }
        c.update(STEP);
        let now = yaw(c.pose().body.rotate);
        near!(now, last, 3.0);
        last = now;
    }
}

#[test]
fn a_held_expression_blocks_eye_motions_and_shows_immediately() {
    let mut c = eyed();
    assert!(c.set_expression(0, Some(0.5)));
    near!(c.pose().face[0], 0.5, 1e-6);
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Blocked);
    assert_eq!(c.play(Motion::DoubleBlink, 1.0, 1.0), PlayResult::Blocked);
    assert_eq!(c.play(Motion::LookAround, 1.0, 1.0), PlayResult::Started);
    assert!(c.set_expression(0, None));
    run(&mut c, 0.05);
    near!(c.pose().face[0], 0.0, 1e-6);
    assert_eq!(c.play(Motion::DoubleBlink, 1.0, 1.0), PlayResult::Started);
}

#[test]
fn holding_an_eye_cancels_a_motion_that_uses_it() {
    let mut c = eyed();
    c.play(Motion::DoubleBlink, 1.0, 1.0);
    c.set_expression(1, Some(1.0));
    assert_eq!(c.take_events(), [Start(Motion::DoubleBlink), Cancelled(Motion::DoubleBlink)]);
}

#[test]
fn a_model_without_eyes_plays_body_motions_only() {
    let mut c = controller([false; 3]);
    for m in [Motion::Wink, Motion::DoubleBlink, Motion::EyesClosed] {
        assert_eq!(c.play(m, 1.0, 1.0), PlayResult::Unsupported);
    }
    assert!(!c.set_expression(0, Some(1.0)));
    assert_eq!(c.play(Motion::LookAround, 1.0, 1.0), PlayResult::Started);
    assert_eq!(Motion::ALL.iter().filter(|&&m| c.player().supports(m)).count(), 48);
}

#[test]
fn thinking_then_a_wink_then_ready_overlap() {
    let mut c = eyed();
    c.set_activity(Activity::Thinking);
    run(&mut c, 0.5);
    near!(roll(c.pose().body.rotate), 16.0, 0.5);
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Started);
    run(&mut c, 0.1);
    near!(roll(c.pose().body.rotate), 16.0, 0.5);
    c.set_activity(Activity::Ready);
    run(&mut c, 0.175);
    near!(c.pose().face[0], 1.0, 0.05);
    run(&mut c, 0.275);
    assert!(c.pose().body.translate.y > 0.12);
    near!(roll(c.pose().body.rotate), 0.0, 1e-3);
    run(&mut c, 1.0);
    assert_eq!(c.take_events(), [Start(Motion::Wink), Finished(Motion::Wink)]);
}

#[test]
fn the_same_activity_again_does_not_hop_again() {
    let mut c = eyed();
    c.set_activity(Activity::Ready);
    run(&mut c, 1.0);
    c.set_activity(Activity::Ready);
    assert!(highest(&mut c, 1.0) < 0.02);
}

#[test]
fn a_motion_of_the_host_suppresses_the_hop_and_is_not_cancelled() {
    let mut c = eyed();
    c.play(Motion::SlowNod, 1.0, 1.0);
    c.set_activity(Activity::Ready);
    assert!(highest(&mut c, 160.0 * STEP) < 0.02);
    assert_eq!(c.take_events(), [Start(Motion::SlowNod), Finished(Motion::SlowNod)]);
}

#[test]
fn a_posture_does_not_make_the_pose_jump() {
    let mut c = eyed();
    run(&mut c, 1.3);
    let a = c.pose().body;
    c.set_activity(Activity::Throttled);
    c.update(STEP);
    let b = c.pose().body;
    near!(a.scale_y, b.scale_y, 1e-3);
    near!(a.translate.y, b.translate.y, 1e-3);
    run(&mut c, 0.6);
    near!(c.pose().body.translate.y, 0.0, 1e-6);
}

#[test]
fn paused_dozes_with_drooping_eyes_and_still_accepts_play() {
    let mut c = eyed();
    c.set_activity(Activity::Paused);
    run(&mut c, 0.3);
    assert!(c.pose().face[0] > 0.95);
    run(&mut c, 2.5);
    near!(c.pose().face[0], 0.85, 0.01);
    assert!(pitch(c.pose().body.rotate) > 9.0);
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Started);
    c.set_activity(Activity::Working);
    run(&mut c, 1.0);
    near!(c.pose().face[1], 0.0, 0.01);
}

#[test]
fn halting_stops_time_but_an_activity_still_takes_effect_on_resume() {
    let mut c = eyed();
    c.set_halted(true);
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Blocked);
    c.set_activity(Activity::Ready);
    run(&mut c, 1.0);
    near!(c.pose().body.translate.y, 0.0, 1e-6);
    c.set_halted(false);
    run(&mut c, 0.45);
    assert!(c.pose().body.translate.y > 0.12);
}

#[test]
fn stop_cancels_everything_and_shows_the_neutral_pose() {
    let mut c = eyed();
    c.set_activity(Activity::Thinking);
    c.play(Motion::Wink, 1.0, 1.0);
    c.set_expression(1, Some(1.0));
    run(&mut c, 0.7);
    c.take_events();
    c.play(Motion::TurnToProfile, 1.0, 1.0);
    run(&mut c, 0.5);
    c.stop();
    assert_eq!(c.take_events(), [Start(Motion::TurnToProfile), Cancelled(Motion::TurnToProfile)]);
    assert_eq!(c.behavior().activity(), Activity::None);
    let p = c.pose();
    near!(yaw(p.body.rotate), 0.0, 1e-6);
    near!(roll(p.body.rotate), 0.0, 1e-6);
    near!(p.body.scale_y, 1.0, 1e-6);
    near!(p.body.translate.y, 0.0, 1e-6);
    near!(p.face[1], 0.0, 1e-6);
}

#[test]
fn stop_after_a_frozen_blend_still_shows_the_neutral_pose() {
    let mut c = eyed();
    c.set_activity(Activity::Thinking);
    run(&mut c, 0.6);
    c.set_activity(Activity::Paused);
    assert!(roll(c.pose().body.rotate) > 15.0);
    c.stop();
    c.set_halted(true);
    near!(roll(c.pose().body.rotate), 0.0, 1e-5);
}

#[test]
fn another_model_cancels_motions_but_keeps_the_activity() {
    let mut c = eyed();
    c.set_activity(Activity::Working);
    c.play(Motion::Wink, 1.0, 1.0);
    c.set_model([false; 4], MotionConfig::default());
    assert_eq!(c.take_events(), [Start(Motion::Wink), Cancelled(Motion::Wink)]);
    assert_eq!(c.behavior().activity(), Activity::Working);
    run(&mut c, 1.0);
    near!(pitch(c.pose().body.rotate), 0.0, 1e-6);
    assert_eq!(c.play(Motion::Wink, 1.0, 1.0), PlayResult::Unsupported);
}

#[test]
fn reduced_motion_keeps_what_the_host_plays_but_drops_the_hop_and_the_float() {
    let mut c = eyed();
    c.set_reduced_motion(true);
    c.set_activity(Activity::Ready);
    run(&mut c, 1.0);
    near!(c.pose().body.translate.y, 0.0, 1e-6);
    c.play(Motion::LittleHop, 1.0, 1.0);
    run(&mut c, 0.45);
    assert!(c.pose().body.translate.y > 0.12);
}

#[test]
fn a_reaction_picks_a_motion_that_suits_the_feeling() {
    use Reaction::{Ask, Dislike, Enjoy, Notice, Relax, Wonder};
    for strength in [0.0, 0.59, 0.6, 1.0] {
        let joy = if strength < 0.6 { Motion::EyeSmile } else { Motion::PerkLittleHop };
        for (reaction, motion, reduced) in [
            (Enjoy, joy, Some(Motion::EyeSmile)),
            (Notice, Motion::DoubleBlink, Some(Motion::DoubleBlink)),
            (Dislike, Motion::LittleShiver, None),
            (Ask, Motion::PerkLittleHop, Some(Motion::EyeSmile)),
            (Wonder, Motion::CuriousTilt, None),
            (Relax, Motion::SquishAndStretch, None),
        ] {
            let shown = |reduced| {
                let mut c = eyed();
                c.set_reduced_motion(reduced);
                assert_eq!(c.react(reaction, strength), PlayResult::Started);
                c.player().playing().map(|(_, motion, _)| motion).next()
            };
            assert_eq!((shown(false), shown(true)), (Some(motion), reduced), "{reaction:?} {strength}");
        }
    }
}

#[test]
fn a_reaction_cuts_off_what_plays_and_leaves_the_activity() {
    let mut c = eyed();
    c.set_gestures(false);
    c.set_activity(Activity::Thinking);
    c.play(Motion::SlowNod, 1.0, 1.0);
    run(&mut c, 0.2);
    assert_eq!(c.react(Reaction::Dislike, 1.0), PlayResult::Started);
    let events = c.take_events();
    assert_eq!(events, [Start(Motion::SlowNod), Cancelled(Motion::SlowNod), Start(Motion::LittleShiver)]);
    assert_eq!(c.behavior().activity(), Activity::Thinking);
    c.set_halted(true);
    assert_eq!(c.react(Reaction::Enjoy, 1.0), PlayResult::Blocked);
    c.set_halted(false);
    c.set_expression(0, Some(1.0));
    assert_eq!(c.react(Reaction::Notice, 1.0), PlayResult::Blocked);
    // Nothing that looks like joy, or like something else, in its place.
    assert_eq!(controller([false; 3]).react(Reaction::Notice, 1.0), PlayResult::Unsupported);
}

#[test]
fn the_eyes_blink_by_themselves_and_wait_while_an_eye_is_held() {
    let mut c = eyed();
    assert!(most(&mut c, 8.0, |p| p.face[0].min(p.face[1])) > 0.9);
    c.set_activity(Activity::Working);
    c.set_expression(0, Some(0.0));
    near!(most(&mut c, 10.0, |p| p.face[1]), 0.0, 1e-6);
}

#[test]
fn the_strength_of_floating_changes_smoothly_and_is_reset_by_stop() {
    let mut c = eyed();
    run(&mut c, 1.2);
    let before = c.pose().body.translate.y;
    assert!(before > 0.014);
    c.play(Motion::Float, 1.0, 0.0);
    c.update(STEP);
    near!(c.pose().body.translate.y, before, 1e-3);
    run(&mut c, 1.0);
    near!(c.pose().body.translate.y, 0.0, 1e-6);
    c.stop();
    run(&mut c, 1.2);
    assert!(c.pose().body.translate.y > 0.014);
}

#[test]
fn raising_a_brow_prefers_the_left_one_and_falls_back_to_the_right() {
    let mut eyes = eyed();
    assert_eq!(eyes.play(Motion::RaiseABrow, 1.0, 1.0), PlayResult::Unsupported);

    let mut both = controller([false, true, true]);
    assert_eq!(both.play(Motion::RaiseABrow, 1.0, 1.0), PlayResult::Started);
    run(&mut both, 0.5);
    near!(both.pose().face[2], 0.8, 1e-4);
    near!(both.pose().face[3], 0.0, 1e-6);

    let mut right = controller([false, false, true]);
    assert_eq!(right.play(Motion::RaiseABrow, 1.0, 1.0), PlayResult::Started);
    run(&mut right, 0.5);
    near!(right.pose().face[3], 0.8, 1e-4);
    run(&mut right, 0.75);
    near!(right.pose().face[3], 0.0, 1e-6);
}

#[test]
fn brows_are_held_like_eyes_and_are_not_closed_by_the_posture() {
    let mut c = controller([true; 3]);
    c.set_activity(Activity::Paused);
    run(&mut c, 2.0);
    assert!(c.pose().face[0] > 0.8);
    near!(c.pose().face[2], 0.0, 1e-6);
    assert!(c.set_expression(2, Some(0.6)));
    near!(c.pose().face[2], 0.6, 1e-6);
    assert_eq!(c.play(Motion::RaiseABrow, 1.0, 1.0), PlayResult::Blocked);
    c.set_expression(2, None);
    run(&mut c, 0.05);
    near!(c.pose().face[2], 0.0, 1e-6);
}

#[test]
fn the_profile_counts_when_a_motion_starts_and_not_afterwards() {
    let mut c = eyed();
    let nod = |c: &mut Controller, intensity, seconds| {
        c.play(Motion::SlowNod, 1.0, intensity);
        run(c, seconds);
        pitch(c.pose().body.rotate)
    };
    c.set_profile(Profile { speed: 2.0, ..SLOW });
    nod(&mut c, 1.0, 0.66);
    assert_eq!(c.take_events().len(), 2);

    c.set_profile(Profile { intensity: 0.5, ..SLOW });
    near!(nod(&mut c, 1.0, 0.6), 6.0, 0.05);
    nod(&mut c, 1.0, 0.2);
    c.set_profile(SLOW);
    run(&mut c, 0.4);
    near!(pitch(c.pose().body.rotate), 6.0, 0.05);

    c.set_profile(Profile { intensity: 1.5, ..SLOW });
    near!(nod(&mut c, 0.6, 0.6), 10.8, 0.05);
    near!(nod(&mut c, 1.0, 0.6), 12.0, 0.05);
}

#[test]
fn the_idle_frequency_divides_the_interval_and_converts_a_wait_that_already_counts() {
    let twice = Profile { idle_frequency: 2.0, ..SLOW };
    let start = |profile| {
        let mut c = eyed();
        c.set_profile(profile);
        c.set_behavior(Activity::Working, steady_idle(Motion::ChinDip, 1.0));
        c.set_activity(Activity::Working);
        c
    };
    near!(first_gesture(&mut start(SLOW), 3.0), 1.0, 2.0 * STEP);
    near!(first_gesture(&mut start(twice), 3.0), 0.5, 2.0 * STEP);
    let mut c = start(SLOW);
    run(&mut c, 0.25);
    c.set_profile(twice);
    near!(first_gesture(&mut c, 3.0), 0.375, 2.0 * STEP);
}

#[test]
fn the_blink_frequency_multiplies_how_often_the_eyes_blink() {
    let mut often = eyed();
    often.set_profile(Profile { blink_frequency: 4.0, ..SLOW });
    let (a, b) = (blinks(&mut eyed(), 120.0), blinks(&mut often, 120.0));
    assert!((18..=30).contains(&a) && (5 * a / 2..=4 * a).contains(&b), "{a} and {b}");
}

#[test]
fn the_breathing_tempo_follows_the_profile_without_a_jump() {
    let mut c = eyed();
    run(&mut c, 1.0);
    c.set_profile(Profile { speed: 2.0, ..SLOW });
    let mut last = c.pose().body.scale_y;
    for _ in 0..120 {
        c.update(STEP);
        near!(c.pose().body.scale_y, last, 3e-4);
        last = c.pose().body.scale_y;
    }
}

#[test]
fn an_interaction_takes_the_body_from_the_behavior_and_yields_to_play() {
    let mut c = eyed();
    c.set_behavior(Activity::Working, steady_idle(Motion::ChinDip, 0.1));
    c.set_activity(Activity::Working);
    run(&mut c, 0.2);
    assert!(c.interact(sequence([Motion::SlowNod])));
    run(&mut c, 0.6);
    near!(pitch(c.pose().body.rotate), 12.0, 0.2);
    assert_eq!(c.play(Motion::LookAround, 1.0, 1.0), PlayResult::Started);
    assert!(!c.interact(sequence([Motion::CuriousTilt])));
    assert!(c.interact(sequence([Motion::Wink])));
}

#[test]
fn reactions_run_in_order_and_a_new_interaction_replaces_them() {
    let mut c = eyed();
    c.set_activity(Activity::Paused);
    c.set_behavior(Activity::Paused, Some(Definition::default()));
    assert!(c.interact(sequence([Motion::ChinDip, Motion::LookAround])));
    run(&mut c, 0.7 + 0.5);
    near!(yaw(c.pose().body.rotate), 22.0, 0.5);

    assert!(c.interact(sequence([Motion::ChinDip, Motion::LookAround])));
    run(&mut c, 0.2);
    assert!(c.interact(sequence([Motion::Wink])));
    assert!(most(&mut c, 3.0, |p| yaw(p.body.rotate).abs()) < 1e-3);
    assert!(!c.interact(None));
}

#[test]
fn following_the_pointer_eases_in_yields_to_play_and_stops_under_reduced_motion() {
    let mut c = eyed();
    c.set_pointer(12.0, 8.0);
    run(&mut c, 0.5);
    near!(yaw(c.pose().body.rotate), 12.0 * (1.0 - (-5.0f32).exp()), 0.3);
    c.play(Motion::ChinDip, 1.0, 1.0);
    run(&mut c, 0.15);
    near!(yaw(c.pose().body.rotate), 0.0, 0.5);
    run(&mut c, 0.8);
    near!(yaw(c.pose().body.rotate), 12.0, 0.3);
    c.set_pointer(0.0, 0.0);
    run(&mut c, 1.0);
    near!(yaw(c.pose().body.rotate), 0.0, 0.01);
    c.set_reduced_motion(true);
    c.set_pointer(12.0, 8.0);
    run(&mut c, 1.0);
    near!(yaw(c.pose().body.rotate), 0.0, 1e-4);
}

#[test]
fn facing_eases_in_without_a_jump_and_stays() {
    let mut c = eyed();
    run(&mut c, 0.1);
    c.set_facing(32.0, 0.0);
    let mut last = yaw(c.pose().body.rotate);
    for _ in 0..180 {
        c.update(STEP);
        let now = yaw(c.pose().body.rotate);
        assert!(now >= last - 1e-3 && now < 32.01 && now - last < 3.0);
        last = now;
    }
    near!(last, 32.0, 0.2);
    for motion in [Motion::ChinDip, Motion::LittleHop] {
        c.play(motion, 1.0, 1.0);
        for _ in 0..60 {
            c.update(STEP);
            near!(yaw(c.pose().body.rotate), 32.0, 1.0);
        }
    }
    c.stop();
    near!(yaw(c.pose().body.rotate), 32.0, 0.2);
    c.set_reduced_motion(true);
    run(&mut c, 0.5);
    near!(yaw(c.pose().body.rotate), 32.0, 1e-3);
    c.set_facing(-20.0, 0.0);
    near!(yaw(c.pose().body.rotate), -20.0, 1e-3);
}

#[test]
fn facing_adds_to_a_turn_of_the_body_and_is_there_before_the_first_update() {
    let (mut c, mut front) = (eyed(), eyed());
    c.set_facing(-30.0, 0.0);
    near!(yaw(c.pose().body.rotate), -30.0, 1e-3);
    c.play(Motion::LookAround, 1.0, 1.0);
    front.play(Motion::LookAround, 1.0, 1.0);
    for _ in 0..100 {
        c.update(STEP);
        front.update(STEP);
        near!(yaw(c.pose().body.rotate), yaw(front.pose().body.rotate) - 30.0, 0.05);
    }
}

#[test]
fn a_bend_is_there_at_once_on_top_of_what_plays_but_not_under_reduced_motion() {
    let (mut c, mut upright) = (eyed(), eyed());
    let bend = Bend { roll: 20.0, stretch: 0.8 };
    c.set_bend(bend);
    c.play(Motion::LittleHop, 1.0, 1.0);
    upright.play(Motion::LittleHop, 1.0, 1.0);
    for _ in 0..60 {
        c.update(STEP);
        upright.update(STEP);
        let (bent, plain) = (c.pose().body, upright.pose().body);
        near!(roll(bent.rotate) - roll(plain.rotate), -20.0, 0.05);
        near!(bent.scale_y, plain.scale_y * 0.8, 1e-5);
    }
    c.set_reduced_motion(true);
    upright.set_reduced_motion(true);
    assert_eq!(c.pose().body, upright.pose().body);
    c.set_reduced_motion(false);
    c.set_bend(Bend::default());
    upright.set_reduced_motion(false);
    assert_eq!(c.pose().body, upright.pose().body);
}

#[test]
fn an_attachment_turns_over_with_the_body_during_a_backflip() {
    let f = Frame { center: Vec3::ZERO, min_y: -0.5, height: 1.0, radius: 0.5, ..Frame::default() };
    let mut c = eyed();
    c.play(Motion::Backflip, 1.0, 1.0);
    run(&mut c, 0.75);
    let head = Mat4::from_translation(Vec3::Y * 0.5);
    let m = attachment_matrix(&c.pose(), &f, &head, &Mat4::IDENTITY, FollowMode::Rigid);
    assert!(m.w_axis.y < 0.0 && m.y_axis.y < -0.9);
}
