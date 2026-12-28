//! A bit set of fixed length, with the few whole-word moves the planner lives on.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bits(Vec<u64>);

impl Bits {
    pub fn new(len: usize) -> Self {
        Self(vec![0; len.div_ceil(64)])
    }

    /// A set holding only 0.
    pub fn zero_only(len: usize) -> Self {
        let mut b = Self::new(len);
        b.set(0);
        b
    }

    /// An empty set of the same length.
    pub fn like(&self) -> Self {
        Self(vec![0; self.0.len()])
    }

    pub fn set(&mut self, i: usize) {
        self.0[i / 64] |= 1 << (i % 64);
    }

    pub fn has(&self, i: usize) -> bool {
        self.0[i / 64] >> (i % 64) & 1 == 1
    }

    pub fn set_range(&mut self, from: usize, len: usize) {
        let (mut at, end) = (from, from + len);
        while at < end {
            let (word, bit) = (at / 64, at % 64);
            let n = (64 - bit).min(end - at);
            self.0[word] |= (u64::MAX >> (64 - n)) << bit;
            at += n;
        }
    }

    pub fn count(&self) -> usize {
        self.0.iter().map(|w| w.count_ones() as usize).sum()
    }

    pub fn meets(&self, other: &Self) -> bool {
        self.0.iter().zip(&other.0).any(|(a, b)| a & b != 0)
    }

    pub fn and(&mut self, other: &Self) {
        for (a, b) in self.0.iter_mut().zip(&other.0) {
            *a &= b;
        }
    }

    /// Its members, smallest first.
    pub fn iter(&self) -> impl Iterator<Item = usize> + '_ {
        self.0.iter().enumerate().flat_map(|(i, w)| ones(i, *w))
    }

    /// The members of `self` that are also in `other`, smallest first.
    pub fn both<'a>(&'a self, other: &'a Self) -> impl Iterator<Item = usize> + 'a {
        self.0.iter().zip(&other.0).enumerate().flat_map(|(i, (a, b))| ones(i, a & b))
    }

    /// Adds every member of `a` that is in `mask`, moved up by `by`. The mask has to leave
    /// out what would pass the end.
    pub fn add_moved_up(&mut self, a: &Self, mask: &Self, by: usize) {
        let (skip, bit) = (by / 64, by % 64);
        let out = &mut self.0[skip..];
        let n = out.len();
        let (a, mask) = (&a.0[..n], &mask.0[..n]);
        if bit == 0 {
            for i in 0..n {
                out[i] |= a[i] & mask[i];
            }
            return;
        }
        out[0] |= (a[0] & mask[0]) << bit;
        for i in 1..n {
            out[i] |= (a[i] & mask[i]) << bit | (a[i - 1] & mask[i - 1]) >> (64 - bit);
        }
    }

    /// Adds the members of `a` from `by` on, moved down by `by`, up to this set's own
    /// length `len`; only those in `mask` if there is one.
    pub fn add_moved_down(&mut self, a: &Self, mask: Option<&Self>, by: usize, len: usize) {
        let (skip, bit) = (by / 64, by % 64);
        for i in 0..self.0.len() {
            let Some(low) = a.0.get(i + skip) else { break };
            let mut w = low >> bit;
            if bit > 0 {
                w |= a.0.get(i + skip + 1).map_or(0, |high| high << (64 - bit));
            }
            if (i + 1) * 64 > len {
                w &= u64::MAX >> ((i + 1) * 64 - len);
            }
            self.0[i] |= mask.map_or(w, |m| w & m.0[i]);
        }
    }
}

fn ones(word: usize, mut w: u64) -> impl Iterator<Item = usize> {
    std::iter::from_fn(move || {
        if w == 0 {
            return None;
        }
        let bit = w.trailing_zeros() as usize;
        w &= w - 1;
        Some(word * 64 + bit)
    })
}
