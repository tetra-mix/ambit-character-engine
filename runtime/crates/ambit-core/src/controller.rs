//! The behavior and the player on one clock.

use crate::behavior::{Behavior, Definition, Group};
use crate::motion::{Activity, Motion, MotionConfig, Pose};
use crate::player::{Bend, Capabilities, Event, PlayResult, Player, Profile};
use crate::reaction::Reaction;
use crate::rng::Rng;

pub struct Controller {
    rng: Rng,
    player: Player,
    behavior: Behavior,
}

impl Controller {
    pub fn new(seed: u64) -> Self {
        let mut rng = Rng::new(seed);
        let mut player = Player::new(&mut rng);
        let mut behavior = Behavior::new();
        behavior.enter(Activity::None, false, &mut player, &mut rng);
        Self { rng, player, behavior }
    }

    pub fn player(&self) -> &Player {
        &self.player
    }
    pub fn behavior(&self) -> &Behavior {
        &self.behavior
    }
    pub fn pose(&self) -> Pose {
        self.player.pose()
    }

    pub fn set_model(&mut self, caps: Capabilities, config: MotionConfig) {
        self.player.set_model(caps, config);
        self.behavior.restart(&mut self.player, &mut self.rng);
    }
    /** For when a part with a face is exchanged. What is playing goes on. */
    pub fn set_capabilities(&mut self, caps: Capabilities) {
        self.player.set_capabilities(caps);
    }

    pub fn set_activity(&mut self, activity: Activity) {
        if activity != self.behavior.activity() {
            self.behavior.enter(activity, true, &mut self.player, &mut self.rng);
        }
    }
    /** None for the one that comes with Ambit. */
    pub fn set_behavior(&mut self, activity: Activity, definition: Option<Definition>) {
        self.behavior.set_definition(activity, definition, &mut self.player, &mut self.rng);
    }
    /**
     * Whether activities make gestures by themselves: those on entering, while idle and on leaving. A host that decides on
     * its own what the character does switches them off. The posture and the accessories of an activity, breathing and
     * blinking stay.
     */
    pub fn set_gestures(&mut self, on: bool) {
        self.behavior.set_gestures(on, &mut self.player, &mut self.rng);
    }

    pub fn play(&mut self, motion: Motion, speed: f32, intensity: f32) -> PlayResult {
        let result = self.player.play(motion, speed, intensity);
        self.hear();
        result
    }
    /**
     * Shows a feeling, from 0 to 1 strong, with a motion that suits it. It starts as `play` does, and counts as started when
     * there is nothing to be seen of it.
     */
    pub fn react(&mut self, reaction: Reaction, strength: f32) -> PlayResult {
        match reaction.motion(strength, self.player.reduced_motion()) {
            Some(motion) => self.play(motion, 1.0, 1.0),
            None => PlayResult::Started,
        }
    }
    /** Plays a group as an answer to the user. It gives way to `play`, and gestures give way to it. */
    pub fn interact(&mut self, group: Option<Group>) -> bool {
        !self.player.halted() && self.behavior.interact(group, &mut self.player, &mut self.rng)
    }
    pub fn set_pointer(&mut self, yaw: f32, pitch: f32) {
        self.player.set_pointer(yaw, pitch);
    }
    /**
     * Where the character stands turned to, in degrees. Unlike the pointer it stays during every motion, under reduced
     * motion and after `stop`, and motions play relative to it. A change eases in, or takes effect at once before the first
     * update and under reduced motion.
     */
    pub fn set_facing(&mut self, yaw: f32, pitch: f32) {
        self.player.set_facing(yaw, pitch);
    }
    /**
     * Tilts and stretches the body on top of all that plays, at once and until the next call. For a host that works out the
     * physics itself. Not under reduced motion.
     */
    pub fn set_bend(&mut self, bend: Bend) {
        self.player.set_bend(bend);
    }
    pub fn set_expression(&mut self, face: usize, weight: Option<f32>) -> bool {
        let ok = self.player.set_expression(face, weight);
        self.hear();
        ok
    }

    pub fn set_profile(&mut self, profile: Profile) {
        self.behavior.change_frequency(self.player.profile().idle_frequency, profile.idle_frequency);
        self.player.set_profile(profile);
    }
    pub fn stop(&mut self) {
        self.player.clear();
        self.hear();
        self.player.rest(&mut self.rng);
        self.behavior.stop(&mut self.player, &mut self.rng);
    }
    pub fn set_halted(&mut self, halted: bool) {
        self.player.set_halted(halted);
    }
    pub fn set_reduced_motion(&mut self, reduced: bool) {
        self.player.set_reduced_motion(reduced);
        self.hear();
    }

    pub fn update(&mut self, dt: f32) {
        if self.player.halted() || dt <= 0.0 {
            return;
        }
        self.player.update(dt, &self.behavior.current().posture.values());
        self.behavior.update(dt, &mut self.player, &mut self.rng);
        self.player.update_blink(dt, &mut self.rng);
    }

    pub fn take_events(&mut self) -> Vec<Event> {
        self.player.take_events()
    }

    fn hear(&mut self) {
        self.behavior.hear(&mut self.player, &mut self.rng);
    }
}
