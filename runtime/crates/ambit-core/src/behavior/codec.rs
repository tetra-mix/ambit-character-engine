//! Behaviors as the numbers that the web API sends and gets, the same as src/behaviors.ts.

use super::*;

/** None when a number is not allowed. */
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

/** The accessories go another way. */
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
