//! Arranges the blocks on both sides of a vertical channel by simulated annealing on the total area,
//! with the channel width estimated from how many nets pass each row.

use crate::block::{lines_of, Block, Choice, Load, Rim};
use crate::units::{Net, Plan};

#[derive(Clone, Debug)]
pub struct Spot {
    pub choice: usize,
    pub left: bool,
    pub y: i32,
}

#[derive(Clone, Debug)]
pub struct Placement {
    pub spots: Vec<Spot>,
    pub left_w: i32,
    pub right_w: i32,
    pub h: i32,
    pub channel: i32,
}

pub struct Rng(pub u64);

impl Rng {
    pub fn draw(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.draw() % n as u64) as usize
    }
    pub fn unit(&mut self) -> f64 {
        (self.draw() >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// Pipes connect to anything next to them, so blocks touching with pipes need a gap.
fn gap(above: Rim, below: Rim) -> i32 {
    !(above == Rim::Belt || below == Rim::Belt) as i32
}

#[derive(Clone)]
struct State {
    order: Vec<usize>,
    choice: Vec<usize>,
    left: Vec<bool>,
}

/// `(unit, line)` for everything a net touches, plus whether it can skip the channel:
/// a lone line between one unit and the outside leaves through the outer edge instead.
pub fn net_lines<'a>(net: &Net, block: &dyn Fn(usize) -> &'a Block) -> (Vec<(usize, usize)>, bool) {
    let mut v = Vec::new();
    let mut merged = false;
    for (ios, input) in [(&net.sources, false), (&net.sinks, true)] {
        for &io in ios {
            let b = block(io.0);
            for l in lines_of(b, input, io) {
                merged |= matches!(&b.lines[l].load, Load::In(v) if v.len() > 1);
                v.push((io.0, l));
            }
        }
    }
    let outside = (net.ext_in > 0.0) as u8 + (net.ext_out > 0.0) as u8;
    let direct = v.len() == 1 && outside == 1 && !merged;
    (v, direct)
}

fn settle(plan: &Plan, choices: &[Vec<Choice>], st: &State) -> Placement {
    let mut spots = vec![
        Spot {
            choice: 0,
            left: false,
            y: 0
        };
        plan.units.len()
    ];
    let mut ends: [(i32, Option<Rim>, i32); 2] = [(0, None, 0); 2];
    for &u in &st.order {
        let b = choices[u][st.choice[u]].on(st.left[u]);
        let e = &mut ends[st.left[u] as usize];
        let y = e.0 + e.1.map_or(0, |r| gap(r, b.top));
        spots[u] = Spot {
            choice: st.choice[u],
            left: st.left[u],
            y,
        };
        *e = (y + b.h, Some(b.bottom), e.2.max(b.w));
    }
    Placement {
        spots,
        left_w: ends[1].2,
        right_w: ends[0].2,
        h: ends[0].0.max(ends[1].0),
        channel: 0,
    }
}

fn score(plan: &Plan, choices: &[Vec<Choice>], p: &mut Placement, load: &mut Vec<i32>) -> f64 {
    load.clear();
    load.resize(p.h as usize + 2, 0);
    let mut wire = 0;
    let mut nets = 0;
    let mut merges = 0;
    for net in &plan.nets {
        let block = |u: usize| choices[u][p.spots[u].choice].on(p.spots[u].left);
        let (lines, direct) = net_lines(net, &block);
        if direct {
            continue;
        }
        nets += 1;
        let (mut lo, mut hi) = (i32::MAX, i32::MIN);
        for (u, l) in lines {
            let line = &block(u).lines[l];
            merges |= matches!(&line.load, Load::In(v) if v.len() > 1) as i32;
            let y = p.spots[u].y + line.row;
            lo = lo.min(y);
            hi = hi.max(y);
        }
        if net.ext_in > 0.0 || net.ext_out > 0.0 {
            if lo < p.h - 1 - hi {
                lo = 0;
            } else {
                hi = p.h - 1;
            }
        }
        wire += hi - lo;
        load[lo as usize] += 1;
        load[hi as usize + 1] -= 1;
    }
    let (mut now, mut peak) = (0, 0);
    for d in load.iter() {
        now += d;
        peak = peak.max(now);
    }
    p.channel = if nets == 0 {
        0
    } else {
        (peak + peak / 6 + 1).max(2 + merges * 3)
    };
    ((p.left_w + p.right_w + p.channel) * p.h) as f64 + wire as f64 * 0.3
}

/// The best placements found, best first; `runs` independent searches.
pub fn place(plan: &Plan, choices: &[Vec<Choice>], runs: usize, steps: usize) -> Vec<Placement> {
    let n = plan.units.len();
    let mut out: Vec<(f64, Placement)> = Vec::new();
    let mut load = Vec::new();
    for run in 0..runs {
        let mut rng = Rng(0x9e37_79b9_7f4a_7c15 ^ (run as u64 + 1).wrapping_mul(0x2545_f491_4f6c_dd1d));
        let mut cur = State {
            order: (0..n).collect(),
            choice: vec![0; n],
            left: (0..n).map(|_| n > 1 && rng.below(2) == 0).collect(),
        };
        let mut p = settle(plan, choices, &cur);
        let mut cost = score(plan, choices, &mut p, &mut load);
        let mut best = (cost, p);
        let (hot, cold) = (cost * 0.08 + 1.0, 0.2);
        for i in 0..steps {
            let t = hot * f64::powf(cold / hot, i as f64 / steps as f64);
            let mut next = cur.clone();
            let u = rng.below(n);
            match rng.below(5) {
                0 => next.choice[u] = rng.below(choices[u].len()),
                1 => next.left[u] = !next.left[u],
                2 => {
                    let v = rng.below(n);
                    next.order.swap(u, v);
                }
                3 => {
                    let x = next.order.remove(u);
                    next.order.insert(rng.below(n), x);
                }
                _ => {
                    next.left[u] = !next.left[u];
                    next.choice[u] = rng.below(choices[u].len());
                }
            }
            let mut p = settle(plan, choices, &next);
            let c = score(plan, choices, &mut p, &mut load);
            if c <= cost || rng.unit() < ((cost - c) / t).exp() {
                cur = next;
                cost = c;
                if c < best.0 {
                    best = (c, p);
                }
            }
        }
        out.push(best);
    }
    out.sort_by(|a, b| a.0.total_cmp(&b.0));
    out.into_iter().map(|b| b.1).collect()
}
