use ambit_core::behavior::{
    Action, Definition, Group, GroupMode, Idle, MirrorMode, Posture, Selection, SlotAsset, decode_behavior, default_behavior,
    encode_behavior,
};
use ambit_core::controller::Controller;
use ambit_core::motion::{Activity, Motion, Pose};
use ambit_core::player::{PlayResult, Source};

use super::{STEP, controller, eyed, pitch, roll, run, yaw};

/** The gestures that the last call has started. */
fn started(c: &Controller) -> Vec<Motion> {
    c.player().playing().filter(|&(source, _, t)| source == Source::Activity && t == 0.0).map(|(_, m, _)| m).collect()
}

/** Every gesture that starts, with its time. */
fn record(c: &mut Controller, seconds: f32) -> Vec<(f32, Motion)> {
    let mut out = Vec::new();
    for i in 1..=(seconds / STEP).round() as usize {
        c.update(STEP);
        out.extend(started(c).into_iter().map(|m| (i as f32 * STEP, m)));
    }
    out
}

fn sequence<const N: usize>(motions: [Motion; N]) -> Option<Group> {
    Some(Group::sequence(motions.map(Action::from)))
}
fn parallel<const N: usize>(motions: [Motion; N]) -> Option<Group> {
    sequence(motions).map(|g| Group { mode: GroupMode::Parallel, ..g })
}

fn idle(selection: Selection, actions: impl Into<Vec<Action>>, min_interval: f32, max_interval: f32) -> Option<Idle> {
    let actions = actions.into();
    Some(Idle { selection, mirror: MirrorMode::None, avoid_repeat: false, min_interval, max_interval, actions })
}

fn enter(on_enter: Option<Group>) -> Definition {
    Definition { on_enter, ..Definition::default() }
}

fn working(d: Definition) -> Controller {
    let mut c = eyed();
    c.set_behavior(Activity::Working, Some(d));
    c.set_activity(Activity::Working);
    c
}

fn wear(slot: &str, asset: i32) -> Vec<SlotAsset> {
    vec![SlotAsset { slot: slot.into(), asset, ..SlotAsset::default() }]
}

#[test]
fn every_standard_definition_survives_encoding() {
    for &a in Activity::ALL {
        let d = default_behavior(a);
        assert_eq!(decode_behavior(&encode_behavior(&d)), Some(d));
    }
}

#[test]
fn decoding_rejects_base_motions_overlapping_groups_and_bad_intervals() {
    let decoded = |d: Definition| decode_behavior(&encode_behavior(&d));
    assert_eq!(decoded(enter(parallel([Motion::SlowNod, Motion::CuriousTilt]))), None);
    assert_eq!(decoded(enter(parallel([Motion::EyeSmile, Motion::Wink]))), None);
    assert_eq!(decoded(enter(sequence([Motion::Breathe]))), None);
    let fine = enter(parallel([Motion::SlowNod, Motion::Wink]));
    assert_eq!(decoded(fine.clone()), Some(fine.clone()));
    let backwards = idle(Selection::Random, [Motion::SlowNod.into()], 3.0, 2.0);
    assert_eq!(decoded(Definition { idle: backwards, ..Definition::default() }), None);

    let mut longer = encode_behavior(&fine);
    longer.push(0.0);
    assert_eq!(decode_behavior(&longer), None);
    assert_eq!(decode_behavior(&longer[..longer.len() - 2]), None);
    assert_eq!(decode_behavior(&[]), None);
}

#[test]
fn a_sequence_plays_one_after_another_and_then_the_idle_starts() {
    let d = enter(sequence([Motion::SlowNod, Motion::TurnToProfile]));
    let mut c = working(Definition { idle: idle(Selection::Random, [Motion::Wink.into()], 1.0, 1.0), ..d });
    assert_eq!(started(&c), [Motion::SlowNod]);
    let starts = record(&mut c, 6.0);
    assert_eq!((starts[0].1, starts[1].1), (Motion::TurnToProfile, Motion::Wink));
    near!(starts[0].0, 1.3, 2.0 * STEP);
    near!(starts[1].0, 1.3 + 2.0 + 1.0, 3.0 * STEP);
}

#[test]
fn a_parallel_group_starts_together_and_waits_for_the_longest() {
    let d = enter(parallel([Motion::SlowNod, Motion::Wink]));
    let mut c = working(Definition { idle: idle(Selection::Random, [Motion::LookAround.into()], 0.0, 0.0), ..d });
    assert!(record(&mut c, 0.3).is_empty());
    let p = c.pose();
    assert!(pitch(p.body.rotate) > 5.0 && p.face[0] > 0.9);
    let starts = record(&mut c, 1.5);
    assert_eq!(starts[0].1, Motion::LookAround);
    near!(starts[0].0, 1.0, 2.0 * STEP);
}

#[test]
fn random_selection_follows_the_weights_and_the_interval_stays_in_range() {
    let action = |motion, weight| Action { motion, speed: 3.0, intensity: 1.0, weight };
    let actions = [action(Motion::Wink, 3.0), action(Motion::DoubleBlink, 1.0)];
    let mut c = working(Definition { idle: idle(Selection::Random, actions, 0.0, 0.05), ..Definition::default() });
    let (mut winks, mut total, mut frame, mut last_end) = (0, 0, 0, None);
    while total < 10000 {
        c.update(STEP);
        frame += 1;
        let Some(&m) = started(&c).first() else { continue };
        if let Some(end) = last_end {
            let gap = frame as f32 * STEP - end;
            assert!((-2.0 * STEP..=0.05 + 3.0 * STEP).contains(&gap), "{gap}");
        }
        // Counted from here on, so that the time keeps its precision.
        frame = 0;
        last_end = Some(m.def().duration / 3.0);
        winks += usize::from(m == Motion::Wink);
        total += 1;
    }
    near!(winks as f32 / 10000.0, 0.75, 0.03);
}

#[test]
fn sequence_selection_walks_the_list_in_order() {
    let order = [Motion::Wink, Motion::SlowNod, Motion::ChinDip];
    let idle = idle(Selection::Sequence, order.map(Action::from), 0.1, 0.1);
    let starts = record(&mut working(Definition { idle, ..Definition::default() }), 6.0);
    assert!(starts.len() >= 5);
    assert!(starts.iter().zip(order.iter().cycle()).all(|(s, m)| s.1 == *m));
}

#[test]
fn an_idle_without_actions_makes_no_gesture() {
    for selection in [Selection::Random, Selection::Sequence] {
        let mut c = working(Definition { idle: idle(selection, [], 0.1, 0.2), ..Definition::default() });
        assert!(record(&mut c, 2.0).is_empty());
    }
}

/** Working has an exit, Searching an entry and an exit, Creating an entry. */
fn three_activities() -> Controller {
    let mut c = working(Definition { on_exit: sequence([Motion::TurnToProfile]), ..Definition::default() });
    let b = Definition { on_exit: sequence([Motion::LittleShiver]), ..enter(sequence([Motion::SlowNod])) };
    c.set_behavior(Activity::Searching, Some(b));
    c.set_behavior(Activity::Creating, Some(enter(sequence([Motion::ChinDip]))));
    run(&mut c, 1.0);
    c.set_activity(Activity::Searching);
    assert_eq!(started(&c), [Motion::TurnToProfile]);
    c
}

#[test]
fn changing_activity_plays_the_old_exit_and_then_the_new_entry() {
    let starts = record(&mut three_activities(), 2.5);
    assert_eq!(starts[0].1, Motion::SlowNod);
    near!(starts[0].0, 2.0, 2.0 * STEP);
}

#[test]
fn a_change_during_an_exit_skips_the_exit_of_the_activity_that_never_entered() {
    let mut c = three_activities();
    run(&mut c, 0.5);
    c.set_activity(Activity::Creating);
    assert_eq!(started(&c), [Motion::ChinDip]);
}

#[test]
fn overriding_the_current_activity_moves_to_the_new_idle_without_the_entry() {
    let mut c = eyed();
    c.set_activity(Activity::Thinking);
    run(&mut c, 0.3);
    assert!(roll(c.pose().body.rotate) > 5.0);
    let idle = idle(Selection::Random, [Motion::SlowNod.into()], 0.5, 0.5);
    c.set_behavior(Activity::Thinking, Some(Definition { idle, ..enter(sequence([Motion::TurnToProfile])) }));
    assert!(started(&c).is_empty());
    let starts = record(&mut c, 1.0);
    near!(roll(c.pose().body.rotate), 0.0, 0.5);
    assert_eq!(starts[0].1, Motion::SlowNod);
    near!(starts[0].0, 0.5, 2.0 * STEP);
}

#[test]
fn a_sequence_skips_a_step_whose_channel_the_host_uses() {
    let mut c = eyed();
    c.set_behavior(Activity::Working, Some(enter(sequence([Motion::SlowNod, Motion::Wink]))));
    assert_eq!(c.play(Motion::TurnToProfile, 1.0, 1.0), PlayResult::Started);
    c.set_activity(Activity::Working);
    assert_eq!(started(&c), [Motion::Wink]);
    run(&mut c, 0.3);
    assert!(c.pose().face[0] > 0.5);
    assert_eq!(c.take_events().len(), 1);
}

#[test]
fn a_motion_of_the_host_cancels_a_step_and_the_sequence_moves_on() {
    let mut c = working(enter(sequence([Motion::TurnToProfile, Motion::Wink])));
    run(&mut c, 0.5);
    assert_eq!(c.play(Motion::SlowNod, 1.0, 1.0), PlayResult::Started);
    let starts: Vec<_> = record(&mut c, 0.1).into_iter().map(|s| s.1).collect();
    assert_eq!(starts, [Motion::Wink]);
}

#[test]
fn the_posture_comes_from_the_definition() {
    let mut c = working(Definition { posture: Posture::Drowsy, ..Definition::default() });
    run(&mut c, 2.0);
    assert!(c.pose().face[0] > 0.8);
    c.set_behavior(Activity::Working, None);
    run(&mut c, 2.0);
    assert!(c.pose().face[0] < 0.05);
}

#[test]
fn accessories_follow_the_activity_and_survive_rapid_switching() {
    let mut c = eyed();
    let d = Definition {
        accessories: wear("eyewear", 7),
        on_exit: sequence([Motion::LittleHop]),
        ..enter(sequence([Motion::TurnToProfile]))
    };
    c.set_behavior(Activity::Searching, Some(d));
    assert_eq!(c.behavior().all_accessories().map(|s| s.asset).collect::<Vec<_>>(), [7]);
    let version = c.behavior().accessories_version();
    c.set_activity(Activity::Searching);
    assert_ne!(c.behavior().accessories_version(), version);
    assert_eq!(c.behavior().current().accessories.len(), 1);
    for i in 0..100 {
        c.set_activity(Activity::ALL[i % Activity::ALL.len()]);
        c.update(STEP);
    }
    c.set_activity(Activity::Ready);
    assert!(c.behavior().current().accessories.is_empty());
    run(&mut c, 20.0);
    // A gesture may be on just then.
    while c.player().playing().next().is_some() {
        c.update(STEP);
    }
    run(&mut c, 0.3);
    assert_eq!(c.player().playing().count(), 0);
    near!(pitch(c.pose().body.rotate), 0.0, 0.5);
    near!(c.pose().body.translate.y, 0.0, 0.02);
}

#[test]
fn stop_leaves_without_the_exit_and_keeps_overrides() {
    let mut c = working(Definition { on_exit: sequence([Motion::TurnToProfile]), ..Definition::default() });
    c.stop();
    assert!(started(&c).is_empty());
    assert_eq!(c.behavior().activity(), Activity::None);
    assert!(c.behavior().definition(Activity::Working).on_exit.is_some());
}

#[test]
fn changing_only_the_accessories_keeps_the_animation_running() {
    let d = enter(sequence([Motion::TurnToProfile]));
    let after = |change: Option<Definition>| {
        let mut c = working(d.clone());
        run(&mut c, 0.4);
        if let Some(d) = change {
            let version = c.behavior().accessories_version();
            c.set_behavior(Activity::Working, Some(d));
            assert_ne!(c.behavior().accessories_version(), version);
        }
        run(&mut c, 0.5);
        yaw(c.pose().body.rotate)
    };
    let untouched = after(None);
    assert!(untouched.abs() > 5.0);
    near!(after(Some(Definition { accessories: wear("headwear", 7), ..d.clone() })), untouched, 1e-4);
    assert!((after(Some(enter(sequence([Motion::LittleHop])))) - untouched).abs() > 5.0);
}

#[test]
fn searching_starts_to_the_left_and_then_looks_both_ways() {
    let mut c = eyed();
    c.set_activity(Activity::Searching);
    run(&mut c, 0.5);
    assert!(yaw(c.pose().body.rotate) > 20.0);
    let turns: Vec<f32> = (0..120 * 20)
        .map(|_| {
            c.update(STEP);
            yaw(c.pose().body.rotate)
        })
        .collect();
    assert!(turns.iter().any(|&y| y < -9.0) && turns.iter().any(|&y| y > 9.0));
}

#[test]
fn gestures_wait_for_the_interval_after_the_one_before() {
    let mut c = eyed();
    c.set_activity(Activity::Working);
    run(&mut c, 1.3);
    let next = 1.3 + record(&mut c, 11.0)[0].0;
    assert!((1.2 + 4.0..1.2 + 8.5).contains(&next), "{next}");
}

#[test]
fn gestures_vary() {
    let mut c = eyed();
    c.set_activity(Activity::Thinking);
    let mut seen: Vec<Motion> = record(&mut c, 180.0).into_iter().map(|s| s.1).collect();
    seen.sort_by_key(|&m| m as usize);
    seen.dedup();
    assert!(seen.len() >= 3, "{seen:?}");
}

#[test]
fn gestures_skip_motions_the_model_cannot_play() {
    let mut c = Controller::new(7);
    c.set_model([true, false, false, false], Default::default());
    c.set_activity(Activity::NeedsInput);
    for _ in 0..120 * 12 {
        c.update(STEP);
        near!(c.pose().face[0], 0.0, 1e-6);
    }
}

#[test]
fn every_activity_starts_its_own_entry() {
    let turned = |p: &Pose| yaw(p.body.rotate).abs() + pitch(p.body.rotate).abs() + roll(p.body.rotate).abs();
    type Check<'a> = &'a dyn Fn(&Pose) -> bool;
    let table: [(Activity, f32, Check); 11] = [
        (Activity::None, 0.6, &|p| turned(p) < 1e-4),
        (Activity::Working, 0.15, &|p| pitch(p.body.rotate) > 5.0),
        (Activity::Searching, 0.6, &|p| yaw(p.body.rotate) > 20.0),
        (Activity::Creating, 0.25, &|p| p.body.scale_y < 0.9),
        (Activity::Payment, 1.0, &|p| pitch(p.body.rotate) > 25.0),
        (Activity::Thinking, 0.6, &|p| roll(p.body.rotate) > 15.0),
        (Activity::NeedsInput, 1.0, &|p| p.body.grow > 1.07),
        (Activity::Ready, 0.45, &|p| p.body.translate.y > 0.12),
        (Activity::Paused, 0.3, &|p| p.face[0] > 0.95),
        (Activity::Error, 0.03, &|p| p.body.translate.x.abs() > 0.01),
        (Activity::Throttled, 0.25, &|p| pitch(p.body.rotate) > 7.0),
    ];
    assert_eq!(table.len(), Activity::ALL.len());
    for (activity, seconds, ok) in table {
        let mut c = eyed();
        c.set_activity(activity);
        run(&mut c, seconds);
        assert!(ok(&c.pose()), "{activity:?}");
    }
}

#[test]
fn a_host_can_switch_the_gestures_off() {
    let d = Definition {
        posture: Posture::Drowsy,
        idle: idle(Selection::Random, [Motion::SlowNod.into()], 0.2, 0.2),
        on_exit: sequence([Motion::LittleHop]),
        accessories: wear("headwear", 7),
        ..enter(sequence([Motion::TurnToProfile]))
    };
    let mut c = working(d.clone());
    run(&mut c, 0.5);
    assert!(yaw(c.pose().body.rotate) > 5.0);
    c.set_gestures(false);
    assert!(record(&mut c, 5.0).is_empty());
    near!(yaw(c.pose().body.rotate), 0.0, 1e-3);
    // The posture and what is worn say what the character is doing, not how it moves.
    assert!(c.pose().face[0] > 0.8);
    assert_eq!(c.behavior().current().accessories.len(), 1);
    for &a in Activity::ALL {
        c.set_activity(a);
        assert!(started(&c).is_empty());
        assert!(record(&mut c, 2.0).is_empty());
    }
    assert_eq!(c.play(Motion::SlowNod, 1.0, 1.0), PlayResult::Started);
    assert!(c.interact(sequence([Motion::Wink])));

    c.set_activity(Activity::Working);
    run(&mut c, 2.0);
    c.set_gestures(true);
    assert_eq!(record(&mut c, 0.5)[0].1, Motion::SlowNod);
}

#[test]
fn the_eyes_still_blink_without_gestures() {
    let mut c = controller([true, false, false]);
    c.set_gestures(false);
    assert!((0..120 * 8).any(|_| {
        c.update(STEP);
        c.pose().face[0] > 0.9
    }));
}
