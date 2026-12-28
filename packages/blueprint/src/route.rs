//! Routes belts and pipes through the channel by negotiated congestion: every net takes its cheapest
//! path, shared tiles get more expensive each round, and routing ends when nothing is shared.
//! Belts branch with splitters; both belts and pipes dive underground to cross.

use crate::types::*;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

/// A path end: the tile being entered and the direction of travel into it.
pub type At = (i32, i32, u8);

#[derive(Clone, Debug, Default)]
pub struct Net {
    pub pipe: bool,
    /// Where the producer's belt enters the channel. For pipes, every block line's way in.
    pub starts: Vec<At>,
    /// Where each consumer takes over: the tile it owns and the direction it accepts.
    pub sinks: Vec<At>,
    /// Enter or leave through the top or bottom edge.
    pub ext_in: bool,
    pub ext_out: bool,
}

#[derive(Clone, Copy, Debug)]
pub enum Piece {
    Belt {
        x: i32,
        y: i32,
        from: u8,
        to: u8,
    },
    /// `enter`: goes down here; `d` is the direction of travel.
    Under {
        x: i32,
        y: i32,
        d: u8,
        enter: bool,
    },
    /// Covers its own tile and the one at `q`; `first` favors that side.
    Split {
        x: i32,
        y: i32,
        d: u8,
        q: (i32, i32),
        first: Option<bool>,
    },
}

#[derive(Clone, Debug, Default)]
pub struct Route {
    pub pieces: Vec<Piece>,
    pub ext_in: Option<At>,
    pub ext_out: Option<At>,
    used: Vec<u32>,
}

const FREE: u16 = 0;
const WALL: u16 = 1;
/// Layers of the grid: the surface, belts and pipes underground each way, and pipe joints between tiles.
const SURF: usize = 0;
const BELT_H: usize = 1;
const PIPE_H: usize = 3;
const JOINT_H: usize = 5;
const LAYERS: usize = 7;

pub struct Router {
    pub w: i32,
    pub h: i32,
    pub belt_reach: i32,
    pub pipe_reach: i32,
    fixed: Vec<u16>,
    use_: Vec<u16>,
    hist: Vec<f32>,
    own: Vec<u32>,
    stamp: u32,
    press: f32,
    dist: Vec<f32>,
    seen: Vec<u32>,
    prev: Vec<(u32, u8)>,
    run: u32,
}

#[derive(PartialEq)]
struct Key(f32);
impl Eq for Key {}
impl PartialOrd for Key {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Key {
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        self.0.total_cmp(&o.0)
    }
}

struct Goal {
    ends: Vec<At>,
    edge: bool,
}

impl Router {
    pub fn new(w: i32, h: i32, belt_reach: i32, pipe_reach: i32) -> Router {
        let n = ((w + 1) * (h + 1)) as usize * LAYERS;
        let cells = (w * h * 4) as usize;
        Router {
            w,
            h,
            belt_reach,
            pipe_reach,
            fixed: vec![FREE; n],
            use_: vec![0; n],
            hist: vec![0.0; n],
            own: vec![0; n],
            stamp: 0,
            press: 0.5,
            dist: vec![0.0; cells],
            seen: vec![0; cells],
            prev: vec![(0, 0); cells],
            run: 0,
        }
    }

    fn res(&self, layer: usize, x: i32, y: i32) -> usize {
        layer * ((self.w + 1) * (self.h + 1)) as usize + (y * (self.w + 1) + x) as usize
    }

    /// The joint on side `d` of a tile.
    fn joint(&self, x: i32, y: i32, d: u8) -> usize {
        match d {
            N => self.res(JOINT_H + 1, x, y),
            S => self.res(JOINT_H + 1, x, y + 1),
            W => self.res(JOINT_H, x, y),
            _ => self.res(JOINT_H, x + 1, y),
        }
    }

    fn under(&self, pipe: bool, x: i32, y: i32, d: u8) -> usize {
        self.res(if pipe { PIPE_H } else { BELT_H } + (d == N || d == S) as usize, x, y)
    }

    fn inside(&self, x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && x < self.w && y < self.h
    }

    fn fix(&mut self, r: usize, net: Option<usize>) -> bool {
        let v = net.map_or(WALL, |n| n as u16 + 2);
        let ok = self.fixed[r] == FREE || self.fixed[r] == v;
        self.fixed[r] = v;
        ok
    }

    /// Reserves a tile for something already placed; false when it is taken.
    pub fn block(&mut self, x: i32, y: i32) -> bool {
        if !self.inside(x, y) {
            return false;
        }
        let r = self.res(SURF, x, y);
        let ok = self.fixed[r] == FREE;
        self.fix(r, None) && ok
    }

    pub fn block_under(&mut self, x: i32, y: i32, d: u8) -> bool {
        self.inside(x, y) && {
            let r = self.under(false, x, y, d);
            let ok = self.fixed[r] == FREE;
            self.fix(r, None) && ok
        }
    }

    /// A pipe outside the channel opens onto side `d` of this tile; only `net` may connect there.
    pub fn open_joint(&mut self, x: i32, y: i32, d: u8, net: Option<usize>) -> bool {
        let r = self.joint(x, y, d);
        self.fix(r, net)
    }

    fn price(&self, r: usize, net: usize, base: f32) -> f32 {
        let f = self.fixed[r];
        if f != FREE && f != net as u16 + 2 {
            return f32::INFINITY;
        }
        let over = self.use_[r] as f32;
        (base + self.hist[r]) * (1.0 + self.press * over) + self.press * over
    }

    /// Like `price`, but this net's own tiles cannot be reused.
    fn fresh(&self, r: usize, net: usize, base: f32) -> f32 {
        if self.own[r] == self.stamp {
            f32::INFINITY
        } else {
            self.price(r, net, base)
        }
    }

    fn joint_price(&self, r: usize, net: usize) -> f32 {
        if self.own[r] == self.stamp {
            0.0
        } else {
            self.price(r, net, 0.0)
        }
    }

    fn surface_price(&self, net: usize, pipe: bool, x: i32, y: i32) -> f32 {
        let mut c = self.fresh(self.res(SURF, x, y), net, 1.0);
        if pipe {
            for d in 0..4 {
                c += self.joint_price(self.joint(x, y, d), net);
            }
        }
        c
    }

    /// Cheapest path from any start (with its own cost) to a goal. `first_plain` keeps the first tile a plain pipe.
    fn path(
        &mut self,
        net: usize,
        pipe: bool,
        starts: &[(At, f32)],
        goal: &Goal,
        first_plain: bool,
        dive: f32,
    ) -> Option<(usize, Vec<Piece>, At)> {
        self.run += 1;
        let run = self.run;
        let reach = if pipe { self.pipe_reach } else { self.belt_reach };
        let rate = 0.3;
        let (gw, gh) = (self.w, self.h);
        let far = |x: i32, y: i32| -> f32 {
            let mut m = f32::INFINITY;
            for g in &goal.ends {
                m = m.min(((g.0 - x).abs() + (g.1 - y).abs()) as f32);
            }
            if goal.edge {
                m = m.min((y + 1).min(gh - y) as f32);
            }
            m * rate
        };
        let mut heap = BinaryHeap::new();
        // The best way to finish: cost, last state, its move, and the end reached.
        let mut best: (f32, u32, u8, At) = (f32::INFINITY, 0, 0, (0, 0, 0));
        let idx = |a: At| ((a.1 * gw + a.0) * 4 + a.2 as i32) as u32;
        let is_goal = |a: At| {
            goal.ends.contains(&a)
                || (goal.edge && a.0 >= 0 && a.0 < gw && ((a.1 == -1 && a.2 == N) || (a.1 == gh && a.2 == S)))
        };
        for (i, &(a, c)) in starts.iter().enumerate() {
            if !c.is_finite() || !self.inside(a.0, a.1) {
                // A splitter or a straight run can hand over to a consumer at once.
                if c.is_finite() && is_goal(a) && c < best.0 {
                    best = (c, u32::MAX - 1 - i as u32, 0, a);
                }
                continue;
            }
            let k = idx(a) as usize;
            if self.seen[k] != run || c < self.dist[k] {
                self.seen[k] = run;
                self.dist[k] = c;
                self.prev[k] = (u32::MAX - 1 - i as u32, 0);
                heap.push(Reverse((Key(c + far(a.0, a.1)), idx(a))));
            }
        }
        while let Some(Reverse((Key(f), k))) = heap.pop() {
            if f >= best.0 {
                break;
            }
            let (x, y, h) = ((k as i32 / 4) % self.w, k as i32 / 4 / self.w, (k % 4) as u8);
            let g = self.dist[k as usize];
            if f > g + far(x, y) + 1e-3 {
                continue;
            }
            let at_start = self.prev[k as usize].0 > u32::MAX / 2;
            let mut go = |s: &mut Self, a: At, c: f32, mv: u8, best: &mut (f32, u32, u8, At)| {
                if !c.is_finite() {
                    return;
                }
                if is_goal(a) {
                    if c < best.0 {
                        *best = (c, k, mv, a);
                    }
                } else if s.inside(a.0, a.1) {
                    let j = idx(a) as usize;
                    if s.seen[j] != run || c < s.dist[j] - 1e-6 {
                        s.seen[j] = run;
                        s.dist[j] = c;
                        s.prev[j] = (k, mv);
                        heap.push(Reverse((Key(c + far(a.0, a.1)), j as u32)));
                    }
                }
            };
            // A tile on the surface, going straight or turning.
            let c = g + self.surface_price(net, pipe, x, y);
            if c.is_finite() {
                for d in [h, (h + 1) % 4, (h + 3) % 4] {
                    let (dx, dy) = step(d);
                    go(self, (x + dx, y + dy, d), c, d, &mut best);
                }
            }
            if first_plain && at_start {
                continue;
            }
            // Underground, straight ahead.
            let (dx, dy) = step(h);
            let mut c =
                g + dive + self.fresh(self.res(SURF, x, y), net, 1.0) + self.fresh(self.under(pipe, x, y, h), net, 0.1);
            if pipe {
                c += self.joint_price(self.joint(x, y, opp(h)), net);
            }
            for n in 1..=reach {
                let (ex, ey) = (x + dx * n, y + dy * n);
                if !c.is_finite() || !self.inside(ex, ey) {
                    break;
                }
                c += self.fresh(self.under(pipe, ex, ey, h), net, 0.1);
                if n == 1 {
                    continue;
                }
                let mut e = c + self.fresh(self.res(SURF, ex, ey), net, 1.0);
                if pipe {
                    e += self.joint_price(self.joint(ex, ey, h), net);
                }
                go(self, (ex + dx, ey + dy, h), e, 4 + n as u8, &mut best);
            }
        }
        if !best.0.is_finite() {
            return None;
        }
        let mut pieces = Vec::new();
        let (mut k, mut mv) = (best.1, best.2);
        while k <= u32::MAX / 2 {
            let (x, y, h) = ((k as i32 / 4) % self.w, k as i32 / 4 / self.w, (k % 4) as u8);
            if mv < 4 {
                pieces.push(Piece::Belt { x, y, from: h, to: mv });
            } else {
                let (dx, dy) = step(h);
                let n = mv as i32 - 4;
                pieces.push(Piece::Under {
                    x: x + dx * n,
                    y: y + dy * n,
                    d: h,
                    enter: false,
                });
                pieces.push(Piece::Under {
                    x,
                    y,
                    d: h,
                    enter: true,
                });
            }
            (k, mv) = self.prev[k as usize];
        }
        pieces.reverse();
        Some(((u32::MAX - 1 - k) as usize, pieces, best.3))
    }

    /// Everything a piece occupies.
    fn spend(&self, pipe: bool, p: &Piece, out: &mut Vec<u32>) {
        match *p {
            Piece::Belt { x, y, .. } => {
                out.push(self.res(SURF, x, y) as u32);
                if pipe {
                    (0..4).for_each(|d| out.push(self.joint(x, y, d) as u32));
                }
            }
            Piece::Under { x, y, d, enter } => {
                out.push(self.res(SURF, x, y) as u32);
                if pipe {
                    out.push(self.joint(x, y, if enter { opp(d) } else { d }) as u32);
                }
            }
            Piece::Split { x, y, q, .. } => {
                out.push(self.res(SURF, x, y) as u32);
                out.push(self.res(SURF, q.0, q.1) as u32);
            }
        }
    }

    fn claim(&mut self, pipe: bool, pieces: &[Piece], route: &mut Route) -> bool {
        let mut got = Vec::new();
        for (i, p) in pieces.iter().enumerate() {
            self.spend(pipe, p, &mut got);
            if let (Piece::Under { x, y, d, enter: true }, Some(Piece::Under { x: ex, y: ey, .. })) =
                (*p, pieces.get(i + 1))
            {
                let (dx, dy) = step(d);
                for n in 0..=(ex - x).abs() + (ey - y).abs() {
                    got.push(self.under(pipe, x + dx * n, y + dy * n, d) as u32);
                }
            }
        }
        let mut ok = true;
        for r in got {
            if self.own[r as usize] == self.stamp {
                // Only joints between this net's own pipes may repeat.
                ok &= r as usize >= self.res(JOINT_H, 0, 0);
                continue;
            }
            self.own[r as usize] = self.stamp;
            route.used.push(r);
        }
        ok
    }

    /// Belts that branch need surface tiles for their splitters, so they pay more to go underground,
    /// and much more if the first try left nowhere to branch.
    fn route_net(&mut self, i: usize, net: &Net) -> Option<Route> {
        let branches = net.sinks.len() + net.ext_out as usize > 1;
        if net.pipe || !branches {
            return self.route_once(i, net, 0.8, None);
        }
        // An inlet comes in from the end that leaves it the shorter way to its last consumer.
        let (mut top, mut low) = (0, self.h);
        for s in &net.sinks {
            top = top.max(s.1);
            low = low.min(s.1);
        }
        let from_top = top <= self.h - low;
        let ends = if net.ext_in {
            vec![Some(from_top), Some(!from_top)]
        } else {
            vec![None]
        };
        for dive in [2.5, 8.0, 30.0] {
            for &end in &ends {
                if let Some(r) = self.route_once(i, net, dive, end) {
                    return Some(r);
                }
            }
        }
        None
    }

    fn route_once(&mut self, i: usize, net: &Net, dive: f32, from_top: Option<bool>) -> Option<Route> {
        self.stamp += 1;
        let mut route = Route::default();
        if net.starts.is_empty() && net.sinks.is_empty() {
            return Some(route); // goes straight out of its block
        }
        let mut starts: Vec<(At, f32)> = net.starts.iter().map(|&a| (a, 0.0)).collect();
        if net.pipe {
            // Connect all lines, and the outside, into one pipe system.
            let mut left = net.starts.clone();
            let mut edges = (net.ext_in || net.ext_out) as usize;
            let several = left.len() + edges > 2;
            starts = vec![(left.remove(0), 0.0)];
            loop {
                if left.is_empty() && edges == 0 {
                    return Some(route);
                }
                let goal = Goal {
                    ends: left
                        .iter()
                        .map(|&(x, y, d)| (x - step(d).0, y - step(d).1, opp(d)))
                        .collect(),
                    edge: edges > 0,
                };
                let first = several && route.pieces.is_empty();
                // Leave the way to the other lines open; whichever is reached first ends this path.
                let (_, pieces, end) = self.path(i, true, &starts, &goal, first, 0.8)?;
                if !self.claim(true, &pieces, &mut route) {
                    return None;
                }
                if goal.ends.contains(&end) {
                    left.retain(|&(x, y, d)| (x - step(d).0, y - step(d).1, opp(d)) != end);
                } else {
                    edges = 0;
                    let last = (end.0, end.1 - step(end.2).1, end.2);
                    *(if net.ext_in {
                        &mut route.ext_in
                    } else {
                        &mut route.ext_out
                    }) = Some(last);
                }
                route.pieces.extend(pieces);
                starts.clear();
                for p in &route.pieces {
                    if let Piece::Belt { x, y, .. } = *p {
                        for d in 0..4 {
                            let (dx, dy) = step(d);
                            starts.push(((x + dx, y + dy, d), 0.0));
                        }
                    }
                }
            }
        }
        if net.ext_in {
            for x in 0..self.w {
                if from_top != Some(false) {
                    starts.push(((x, 0, S), 0.0));
                }
                if from_top != Some(true) {
                    starts.push(((x, self.h - 1, N), 0.0));
                }
            }
        }
        // The trunk goes to the outside if anything does, else to the farthest consumer; the rest branch off.
        let mut sinks = net.sinks.clone();
        let from = net.starts.first().copied();
        sinks.sort_by_key(|s| {
            Reverse(match from {
                Some(f) => (f.0 - s.0).abs() + (f.1 - s.1).abs(),
                None if from_top == Some(true) => s.1,
                None => self.h - s.1,
            })
        });
        let mut trunk = 0;
        for n in 0..sinks.len() + net.ext_out as usize {
            let edge = net.ext_out && n == 0;
            let goal = Goal {
                ends: if edge {
                    vec![]
                } else {
                    vec![sinks[n - net.ext_out as usize]]
                },
                edge,
            };
            let mut taps = Vec::new();
            if n > 0 {
                starts.clear();
                for (k, p) in route.pieces.iter().enumerate() {
                    if let Piece::Belt { x, y, from, to } = *p {
                        // Ports stay plain belts, so there is one obvious tile to connect.
                        let port = (net.ext_in && k == 0) || (net.ext_out && k + 1 == trunk);
                        if from != to || port {
                            continue;
                        }
                        for right in [false, true] {
                            let (qx, qy) = step((to + if right { 1 } else { 3 }) % 4);
                            let q = (x + qx, y + qy);
                            if self.inside(q.0, q.1) {
                                let (dx, dy) = step(to);
                                starts.push((
                                    (q.0 + dx, q.1 + dy, to),
                                    1.5 + self.fresh(self.res(SURF, q.0, q.1), i, 1.0),
                                ));
                                taps.push((k, q, right));
                            }
                        }
                    }
                }
            }
            let dive = if n + 1 < sinks.len() + net.ext_out as usize {
                dive
            } else {
                0.8
            };
            // Keep clear of the tiles in front of consumers still to come, and never run a branch back
            // over the tile its own splitter takes.
            let mut held: Vec<usize> = Vec::new();
            let front = |s: &At| (s.0 - step(s.2).0, s.1 - step(s.2).1);
            let here = goal.ends.first().map(front);
            for s in &sinks[(n + 1 - net.ext_out as usize).min(sinks.len())..] {
                if Some(front(s)) != here {
                    let (x, y) = front(s);
                    let r = self.res(SURF, x, y);
                    if self.own[r] != self.stamp {
                        self.own[r] = self.stamp;
                        held.push(r);
                    }
                }
            }
            let found = loop {
                let Some(found) = self.path(i, false, &starts, &goal, false, dive) else {
                    break None;
                };
                let q = if n > 0 { taps[found.0].1 } else { break Some(found) };
                let over = found.1.iter().any(|p| match *p {
                    Piece::Belt { x, y, .. } | Piece::Under { x, y, .. } => (x, y) == q,
                    Piece::Split { .. } => false,
                });
                if !over {
                    break Some(found);
                }
                let r = self.res(SURF, q.0, q.1);
                if self.own[r] == self.stamp {
                    break None;
                }
                self.own[r] = self.stamp;
                held.push(r);
            };
            held.into_iter().for_each(|r| self.own[r] = 0);
            let (s, pieces, end) = found?;
            if n > 0 {
                let (k, q, right) = taps[s];
                if let Piece::Belt { x, y, to, .. } = route.pieces[k] {
                    // What leaves the factory must not starve what is used inside it.
                    let first = (net.ext_out && k < trunk).then_some(right);
                    let split = Piece::Split { x, y, d: to, q, first };
                    route.pieces[k] = split;
                    let r = self.res(SURF, q.0, q.1);
                    self.own[r] = self.stamp;
                    route.used.push(r as u32);
                }
            } else if net.ext_in {
                route.ext_in = Some(starts[s].0);
            }
            if !self.claim(false, &pieces, &mut route) {
                return None;
            }
            if edge {
                route.ext_out = Some((end.0, end.1 - step(end.2).1, end.2));
            }
            route.pieces.extend(pieces);
            if n == 0 {
                trunk = route.pieces.len();
            }
        }
        Some(route)
    }

    pub fn route(&mut self, nets: &[Net], rounds: usize) -> Option<Vec<Route>> {
        // The tile in front of each pin can only serve that pin, so nothing else may take it.
        for (i, net) in nets.iter().enumerate() {
            let before = net.sinks.iter().map(|&(x, y, d)| (x - step(d).0, y - step(d).1));
            for (x, y) in before.chain(net.starts.iter().map(|s| (s.0, s.1))) {
                if !self.inside(x, y) {
                    return None;
                }
                let r = self.res(SURF, x, y);
                if !self.fix(r, Some(i)) {
                    return None;
                }
            }
        }
        let mut routes: Vec<Route> = vec![Route::default(); nets.len()];
        for round in 0..rounds {
            let mut clean = true;
            for (i, net) in nets.iter().enumerate() {
                if round > 0 && routes[i].used.iter().all(|&r| self.use_[r as usize] < 2) {
                    continue;
                }
                clean = false;
                for &r in &routes[i].used {
                    self.use_[r as usize] -= 1;
                }
                routes[i].used.clear();
                let new = self.route_net(i, net)?;
                for &r in &new.used {
                    self.use_[r as usize] += 1;
                }
                routes[i] = new;
            }
            if clean {
                return Some(routes);
            }
            for r in 0..self.use_.len() {
                if self.use_[r] > 1 {
                    self.hist[r] += 0.6 * (self.use_[r] - 1) as f32;
                }
            }
            self.press = (self.press * 1.35).min(60.0);
        }
        routes
            .iter()
            .all(|r| r.used.iter().all(|&x| self.use_[x as usize] < 2))
            .then_some(routes)
    }
}
