//! What a character feels about something that happens to it, and the motion that shows it. The host names the feeling and
//! leaves the motion to Ambit.

use crate::motion::Motion;

/** From this strength on, joy is more than a smile. */
const LIVELY: f32 = 0.6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reaction {
    /** It likes that. */
    Enjoy,
    /** It becomes aware of that, and neither likes nor dislikes it. */
    Notice,
    Dislike,
    /** It wants more of what has just ended. */
    Ask,
    /** It does not know where something has gone, or why. */
    Wonder,
    /** It is over, and it takes a breath. */
    Relax,
}

impl Reaction {
    /** None when nothing is to be seen of it, which under reduced motion is right for what only the body shows. */
    pub fn motion(self, strength: f32, reduced: bool) -> Option<Motion> {
        match self {
            Self::Enjoy if strength >= LIVELY && !reduced => Some(Motion::PerkLittleHop),
            Self::Enjoy => Some(Motion::EyeSmile),
            Self::Notice => Some(Motion::DoubleBlink),
            Self::Ask if reduced => Some(Motion::EyeSmile),
            Self::Dislike | Self::Wonder | Self::Relax if reduced => None,
            Self::Dislike => Some(Motion::LittleShiver),
            Self::Ask => Some(Motion::PerkLittleHop),
            Self::Wonder => Some(Motion::CuriousTilt),
            Self::Relax => Some(Motion::SquishAndStretch),
        }
    }
}
