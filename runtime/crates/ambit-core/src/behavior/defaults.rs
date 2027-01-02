//! What each activity looks like when the host says nothing else.

use super::{Definition, Group, Idle, MirrorMode, Posture, Selection};
use crate::motion::{Activity, Motion};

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
