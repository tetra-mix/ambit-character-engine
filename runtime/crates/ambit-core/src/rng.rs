/// MT19937-64, so that a seed gives the same life on every system and in every version.
pub struct Rng {
    state: [u64; Self::N],
    at: usize,
}

impl Rng {
    const N: usize = 312;
    const M: usize = 156;

    pub fn new(seed: u64) -> Self {
        let mut state = [0; Self::N];
        state[0] = seed;
        for i in 1..Self::N {
            let last = state[i - 1];
            state[i] = 6364136223846793005u64.wrapping_mul(last ^ (last >> 62)).wrapping_add(i as u64);
        }
        Self { state, at: Self::N }
    }

    fn next(&mut self) -> u64 {
        if self.at == Self::N {
            const LOW: u64 = (1 << 31) - 1;
            for i in 0..Self::N {
                let x = (self.state[i] & !LOW) | (self.state[(i + 1) % Self::N] & LOW);
                let twist = if x & 1 == 1 { 0xB5026F5AA96619E9 } else { 0 };
                self.state[i] = self.state[(i + Self::M) % Self::N] ^ (x >> 1) ^ twist;
            }
            self.at = 0;
        }
        let mut x = self.state[self.at];
        self.at += 1;
        x ^= (x >> 29) & 0x5555555555555555;
        x ^= (x << 17) & 0x71D67FFFEDA60000;
        x ^= (x << 37) & 0xFFF7EEE000000000;
        x ^ (x >> 43)
    }

    pub fn uniform(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * ((self.next() >> 40) as f32 * (1.0 / 16777216.0))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn is_the_standard_generator() {
        let mut rng = super::Rng::new(5489);
        let last = (0..10000).map(|_| rng.next()).last();
        // The value the C++ standard gives for the 10000th call.
        assert_eq!(last, Some(9981545732273789042));
    }
}
