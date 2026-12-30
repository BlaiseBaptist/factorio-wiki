//! Builds one unit as a block: one or two rows of machines with belts and pipes running alongside.
//!
//! ```text
//!   side A (belts, pipes)      side A
//!   machines                   machines
//!   side B                     side B, shared by both rows
//!                              machines (turned around)
//!                              side A again
//! ```
//!
//! Coordinates are local: `u` counts tiles away from the channel, `row` counts down.
//! East means away from the channel; placing the block on the left mirrors it.

use crate::types::*;
use crate::units::{Io, Yield};

/// What a line of belt or pipe carries, as flow indices of the unit.
#[derive(Clone, Debug, PartialEq)]
pub enum Load {
    /// One input, or two with a lane each.
    In(Vec<usize>),
    Out(usize),
    PipeIn(usize),
    PipeOut(usize),
}

#[derive(Clone, Debug)]
pub struct Line {
    pub row: i32,
    pub load: Load,
    /// How high every inserter that fills this line stacks.
    pub stack: Option<u32>,
    /// Columns that must touch this line.
    pub cols: Vec<i32>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Rim {
    Machine,
    Belt,
    Pipe,
}

#[derive(Clone, Debug)]
pub struct Block {
    pub w: i32,
    pub h: i32,
    pub ents: Vec<Ent>,
    pub lines: Vec<Line>,
    pub top: Rim,
    pub bottom: Rim,
    pub machines: usize,
}

#[derive(Clone, Debug)]
struct Fluid {
    out: bool,
    idx: usize,
    conn: usize,
}

#[derive(Clone, Debug, Default)]
struct Side {
    /// Nearest to the first row of machines first.
    belts: Vec<Load>,
    fluids: Vec<Fluid>,
}

#[derive(Clone, Debug)]
struct Config {
    double: bool,
    rot: u8,
    a: Side,
    b: Side,
    /// Machines between gap columns: 0 for no gaps.
    gap: i32,
    /// Flanks fluids enter through (0 to 2), each taking a gap column beside every machine.
    flank: i32,
}

#[derive(Clone, Copy, Debug)]
enum Row {
    Slot,
    Belt,
    Exit(usize),
    Line(usize),
}

pub fn rotate(c: Conn, m: &Machine, rot: u8) -> Conn {
    let (mut c, mut w, mut h) = (c, m.w, m.h);
    for _ in 0..rot {
        c = Conn {
            x: h - 1 - c.y,
            y: c.x,
            d: (c.d + 1) % 4,
        };
        std::mem::swap(&mut w, &mut h);
    }
    c
}

fn flow<'a>(st: &'a Stage, f: &Fluid) -> &'a Flow {
    if f.out {
        &st.outputs[f.idx]
    } else {
        &st.inputs[f.idx]
    }
}

/// Every way to order `items` onto side A and side B, at most two belts each.
fn splits(items: &[Load]) -> Vec<(Vec<Load>, Vec<Load>)> {
    fn perms(items: &[Load]) -> Vec<Vec<Load>> {
        if items.is_empty() {
            return vec![vec![]];
        }
        let mut out = Vec::new();
        for i in 0..items.len() {
            let mut rest = items.to_vec();
            let x = rest.remove(i);
            for mut p in perms(&rest) {
                p.insert(0, x.clone());
                out.push(p);
            }
        }
        out
    }
    let mut out = Vec::new();
    for p in perms(items) {
        for k in 0..=p.len() {
            if k <= 2 && p.len() - k <= 2 {
                out.push((p[..k].to_vec(), p[k..].to_vec()));
            }
        }
    }
    out
}

fn configs(req: &Request, st: &Stage, pairs: &[(usize, usize)]) -> Vec<Config> {
    let m = &req.machines[&st.machine];
    let paired = |i: usize| pairs.iter().any(|&(a, b)| a == i || b == i);
    let mut loads: Vec<Load> = pairs.iter().map(|&(a, b)| Load::In(vec![a, b])).collect();
    loads.extend(
        (0..st.inputs.len())
            .filter(|&i| !st.inputs[i].fluid() && !paired(i))
            .map(|i| Load::In(vec![i])),
    );
    loads.extend((0..st.outputs.len()).filter(|&i| !st.outputs[i].fluid()).map(Load::Out));
    let fluids: Vec<(bool, usize)> = (0..st.inputs.len())
        .filter(|&i| st.inputs[i].fluid())
        .map(|i| (false, i))
        .chain(
            (0..st.outputs.len())
                .filter(|&i| st.outputs[i].fluid())
                .map(|i| (true, i)),
        )
        .collect();
    let rots: &[u8] = if fluids.is_empty() {
        &[0]
    } else if m.w == m.h {
        &[0, 1, 2, 3]
    } else {
        &[0, 2]
    };
    let belts = splits(&loads);
    let mut out = Vec::new();
    for &rot in rots {
        // For every fluid: the sides it can reach, and through which connection.
        let mut ways: Vec<(Vec<Fluid>, Vec<Fluid>, Vec<u8>)> = vec![(vec![], vec![], vec![])];
        for &(is_out, idx) in &fluids {
            let ports = if is_out {
                &st.outputs[idx].ports
            } else {
                &st.inputs[idx].ports
            };
            let find = |d: &[u8]| ports.iter().position(|&c| d.contains(&rotate(c, m, rot).d));
            let (n, s, f) = (find(&[N]), find(&[S]), find(&[E, W]));
            let mut next = Vec::new();
            for (a, b, flank) in &ways {
                for side_a in [true, false] {
                    let direct = if side_a { n } else { s };
                    let conn = if direct.is_some() {
                        direct
                    } else if n.is_none() && s.is_none() {
                        f
                    } else {
                        None
                    };
                    if let Some(conn) = conn {
                        let (mut a, mut b) = (a.clone(), b.clone());
                        (if side_a { &mut a } else { &mut b }).push(Fluid { out: is_out, idx, conn });
                        let mut flank = flank.clone();
                        let d = rotate(ports[conn], m, rot).d;
                        if (d == E || d == W) && !flank.contains(&d) {
                            flank.push(d);
                        }
                        next.push((a, b, flank));
                    }
                }
            }
            ways = next;
        }
        // Side by side, ports facing each other across a gap would join different fluids.
        let flanks = |d: u8| {
            let all = st
                .inputs
                .iter()
                .chain(&st.outputs)
                .flat_map(|f| f.ports.iter().map(move |&c| (f, rotate(c, m, rot))));
            all.filter(move |(_, c)| c.d == d)
                .map(|(f, c)| (&f.key, c.y))
                .collect::<Vec<_>>()
        };
        let west = flanks(W);
        if flanks(E).iter().any(|e| west.iter().any(|w| w.1 == e.1 && w.0 != e.0)) {
            continue;
        }
        for (fa, fb, flank) in &ways {
            for (ba, bb) in &belts {
                for double in [false, true] {
                    if double {
                        // Side B serves both rows, and every solid product must leave there.
                        let solid_out_on_a = ba.iter().any(|l| matches!(l, Load::Out(_)));
                        let shareable = fb.is_empty() || (fb.len() == 1 && bb.is_empty() && flank.is_empty());
                        if solid_out_on_a || !shareable {
                            continue;
                        }
                    }
                    out.push(Config {
                        double,
                        rot,
                        a: Side {
                            belts: ba.clone(),
                            fluids: fa.clone(),
                        },
                        b: Side {
                            belts: bb.clone(),
                            fluids: fb.clone(),
                        },
                        gap: 0,
                        flank: flank.len() as i32,
                    });
                }
            }
        }
    }
    out
}

fn side_rows(s: &Side, flank: i32) -> Vec<Row> {
    let direct = flank == 0 && s.belts.is_empty();
    if direct && s.fluids.len() == 1 {
        return vec![Row::Line(0)];
    }
    if s.belts.is_empty() && s.fluids.is_empty() {
        return vec![];
    }
    let mut rows = vec![Row::Slot];
    rows.extend(s.belts.iter().map(|_| Row::Belt));
    for f in 0..s.fluids.len() {
        if !(f == 0 && direct) {
            rows.push(Row::Exit(f));
        }
        rows.push(Row::Line(f));
    }
    rows
}

/// Items one machine moves over a belt per craft.
fn demand(st: &Stage, l: &Load) -> f64 {
    match l {
        Load::In(v) => v.iter().map(|&i| st.inputs[i].amount).sum(),
        Load::Out(i) => st.outputs[*i].amount,
        _ => 0.0,
    }
}

/// One kind of inserter beside a machine: its name, how many, and the hand size to set.
type Arms = (String, usize, Option<u32>);

/// The inserters a machine needs on one side, or `None` when they do not fit.
/// `belts` is nearest first; `n` machines share `crafts`.
fn arms(req: &Request, st: &Stage, belts: &[Load], room: usize, crafts: f64, n: usize) -> Option<Vec<Arms>> {
    let mut left = room;
    let mut out = Vec::new();
    for (i, l) in belts.iter().enumerate() {
        let need = demand(st, l) * (crafts / n as f64);
        let kinds = if i == 0 { &req.near } else { &req.far };
        let count = |rate: f64| (need / rate - 1e-9).ceil().max(1.0) as usize;
        let must = must_stack(req, st, l, crafts);
        let plain = kinds.iter().map(|a| (a.name.clone(), count(a.rate), None));
        // It waits for a full hand of one item, so it cannot serve a belt that carries two.
        let stacker = match (&req.stacker, l) {
            (Some(a), Load::Out(f)) if i == 0 => Some((a, req.height(&st.outputs[*f]))),
            (Some(a), Load::In(v)) if i == 0 && v.len() == 1 => Some((a, req.height(&st.inputs[v[0]]))),
            _ => None,
        };
        let stacker = stacker
            .filter(|s| s.1 > 1)
            .map(|(a, h)| (a.name.clone(), count(a.rate * h as f64), Some(h)));
        let best = plain.filter(|_| !must).chain(stacker).min_by_key(|a| a.1)?;
        if best.1 > left {
            return None;
        }
        left -= best.1;
        out.push(best);
    }
    Some(out)
}

/// Whether a line is a product that has to be stacked to fit on its belt.
fn must_stack(req: &Request, st: &Stage, l: &Load, crafts: f64) -> bool {
    matches!(l, Load::Out(i) if req.stacked(&st.outputs[*i], st.outputs[*i].amount * crafts))
}

/// Whether every row of machines has this product's belt next to it, where inserters can stack.
fn beside(cfg: &Config, l: &Load) -> bool {
    cfg.a.belts.first() == Some(l) || (cfg.b.belts.first() == Some(l) && (!cfg.double || cfg.b.belts.len() == 1))
}

/// Free columns for inserters on one side of a machine.
fn room(st: &Stage, m: &Machine, side: &Side, cfg: &Config) -> usize {
    match side_rows(side, cfg.flank).first() {
        Some(Row::Slot) => m.w as usize - pipe_cols(st, m, side, cfg.rot).len(),
        _ => 0,
    }
}

struct Draft {
    cfg: Config,
    n: usize,
    w: i32,
    h: i32,
    lines: usize,
}

fn columns(cfg: &Config, w: i32, i: i32) -> i32 {
    match cfg.gap {
        _ if cfg.flank > 0 => 1 + i * (w + cfg.flank),
        0 => i * w,
        1 => i * (w + 1),
        _ => i * w + (i + 1) / 2,
    }
}

fn width(cfg: &Config, w: i32, m: i32) -> i32 {
    let end = columns(cfg, w, m - 1) + w;
    end + (cfg.flank > 0 || cfg.gap == 1 || (cfg.gap == 2 && m % 2 == 1)) as i32
}

/// Columns of a side taken by pipes, for a machine turned by `rot`.
fn pipe_cols(st: &Stage, m: &Machine, side: &Side, rot: u8) -> Vec<i32> {
    let mut v: Vec<i32> = side
        .fluids
        .iter()
        .map(|f| rotate(flow(st, f).ports[f.conn], m, rot))
        .filter(|c| c.d == N || c.d == S)
        .map(|c| c.x)
        .collect();
    v.dedup();
    v
}

fn reversed(b: &[Load]) -> Vec<Load> {
    b.iter().rev().cloned().collect()
}

/// Sizes a configuration without building it.
fn draft(req: &Request, st: &Stage, crafts: f64, cfg: Config) -> Option<Draft> {
    let m = &req.machines[&st.machine];
    let belts = || cfg.a.belts.iter().chain(&cfg.b.belts);
    if belts().any(|l| must_stack(req, st, l, crafts) && !beside(&cfg, l)) {
        return None;
    }
    let (room_a, room_b) = (room(st, m, &cfg.a, &cfg), room(st, m, &cfg.b, &cfg));
    let fits = |n: usize| {
        arms(req, st, &cfg.a.belts, room_a, crafts, n).is_some()
            && arms(req, st, &cfg.b.belts, room_b, crafts, n).is_some()
            && (!cfg.double || arms(req, st, &reversed(&cfg.b.belts), room_b, crafts, n).is_some())
    };
    let mut n = (crafts / st.speed - 1e-9)
        .ceil()
        .max(if cfg.double { 2.0 } else { 1.0 }) as usize;
    while !fits(n) {
        n += 1;
        if n > 2000 {
            return None;
        }
    }
    // Inserters fill only the far lane, so each row of machines gets one lane of the output belt.
    for l in belts() {
        if let Load::Out(i) = l {
            let rate = demand(st, l) * crafts;
            let high = if must_stack(req, st, l, crafts) {
                req.height(&st.outputs[*i])
            } else {
                1
            };
            let lane = req.belt.lane() * high as f64 * (1.0 + 1e-9);
            if !cfg.double && rate > lane {
                return None;
            }
            if cfg.double && rate * n.div_ceil(2) as f64 / n as f64 > lane {
                n += n % 2;
            }
        }
    }
    let per_row = if cfg.double { n.div_ceil(2) } else { n } as i32;
    let (ra, rb) = (
        side_rows(&cfg.a, cfg.flank).len() as i32,
        side_rows(&cfg.b, cfg.flank).len() as i32,
    );
    let h = if cfg.double {
        2 * (ra + m.h) + rb + (!cfg.b.belts.is_empty()) as i32
    } else {
        ra + m.h + rb
    };
    let lines = (cfg.a.belts.len() + cfg.a.fluids.len()) * if cfg.double { 2 } else { 1 };
    Some(Draft {
        n,
        w: width(&cfg, m.w, per_row),
        h,
        lines,
        cfg,
    })
}

struct Builder<'a> {
    req: &'a Request,
    st: &'a Stage,
    m: &'a Machine,
    cfg: &'a Config,
    left: bool,
    ents: Vec<Ent>,
    lines: Vec<Line>,
}

impl Builder<'_> {
    fn put(&mut self, name: &str, u: i32, row: i32, d: u8, kind: Kind) {
        self.ents.push(Ent {
            name: name.into(),
            x: u,
            y: row,
            w: 1,
            h: 1,
            d,
            kind,
        });
    }

    fn line(&mut self, row: i32, load: Load) -> usize {
        match self.lines.iter().position(|l| l.row == row) {
            Some(i) => i,
            None => {
                self.lines.push(Line {
                    row,
                    load,
                    stack: None,
                    cols: vec![],
                });
                self.lines.len() - 1
            }
        }
    }

    /// Inserters and pipes on one side of a row of machines starting at `edge`, going `dir` (N or S).
    fn side(
        &mut self,
        side: &Side,
        belts: &[Load],
        dir: u8,
        edge: i32,
        us: &[i32],
        rot: u8,
        share: (f64, usize),
    ) -> Option<()> {
        let rows = side_rows(side, self.cfg.flank);
        let at = |i: usize| edge + if dir == N { -1 - i as i32 } else { i as i32 };
        let find = |want: &dyn Fn(&Row) -> bool| rows.iter().position(want).map(at);
        let (w, h) = (self.m.w, self.m.h);
        let left = self.left;
        let col = |c: Conn| if left { w - 1 - c.x } else { c.x };
        let mut taken = Vec::new();
        for (fi, f) in side.fluids.iter().enumerate() {
            let c = rotate(flow(self.st, f).ports[f.conn], self.m, rot);
            let line_row = find(&|r| matches!(r, Row::Line(x) if *x == fi))?;
            let exit = find(&|r| matches!(r, Row::Exit(x) if *x == fi));
            let load = if f.out {
                Load::PipeOut(f.idx)
            } else {
                Load::PipeIn(f.idx)
            };
            let line = self.line(line_row, load);
            for &u0 in us {
                let u;
                // Where the pipe leaves the machine; pipes go underground from there to beyond the belts.
                let start;
                if c.d == N || c.d == S {
                    u = u0 + col(c);
                    start = at(0);
                    if rows.len() > 1 && exit.is_none() {
                        self.put("pipe", u, start, N, Kind::Pipe);
                    }
                } else {
                    let east = (c.d == E) != left;
                    u = if east { u0 + w } else { u0 - 1 };
                    let top = if dir == N { edge } else { edge - h };
                    self.put("pipe", u, top + c.y, N, Kind::Pipe);
                    start = top + c.y + if dir == N { -1 } else { 1 };
                }
                if let Some(exit) = exit {
                    if (exit - start).abs() > self.req.pipe_reach || exit == start {
                        return None;
                    }
                    self.put("pipe-to-ground", u, start, opp(dir), Kind::PipeUnder);
                    self.put("pipe-to-ground", u, exit, dir, Kind::PipeUnder);
                }
                self.lines[line].cols.push(u);
            }
            if c.d == N || c.d == S {
                taken.push(col(c));
            }
        }
        if belts.is_empty() {
            return Some(());
        }
        let free: Vec<i32> = (0..w).rev().filter(|c| !taken.contains(c)).collect();
        let arms = arms(self.req, self.st, belts, free.len(), share.0, share.1)?;
        let filter = self.st.outputs.iter().filter(|o| !o.fluid()).count() > 1;
        let mut slot = 0;
        for (i, (name, count, hand)) in arms.iter().enumerate() {
            let row = at(1 + i);
            let line = self.line(row, belts[i].clone());
            let high = hand.unwrap_or(1);
            self.lines[line].stack = Some(self.lines[line].stack.map_or(high, |s| s.min(high)));
            for _ in 0..*count {
                for &u0 in us {
                    let u = u0 + free[slot];
                    let (d, f) = match &belts[i] {
                        Load::Out(o) => (opp(dir), filter.then(|| self.st.outputs[*o].key[5..].to_string())),
                        _ => (dir, None),
                    };
                    self.put(name, u, at(0), d, Kind::Inserter { filter: f, hand: *hand });
                    self.lines[line].cols.push(u);
                }
                slot += 1;
            }
        }
        Some(())
    }
}

fn build(req: &Request, st: &Stage, stage: usize, crafts: f64, d: &Draft, left: bool) -> Option<Block> {
    let m = &req.machines[&st.machine];
    let cfg = &d.cfg;
    let mut b = Builder {
        req,
        st,
        m,
        cfg,
        left,
        ents: vec![],
        lines: vec![],
    };
    let v = (crafts, d.n);
    let (ra, rb) = (
        side_rows(&cfg.a, cfg.flank).len() as i32,
        side_rows(&cfg.b, cfg.flank).len() as i32,
    );
    let rows: Vec<(i32, usize)> = if cfg.double {
        let gap = rb + (!cfg.b.belts.is_empty()) as i32;
        vec![(ra, d.n.div_ceil(2)), (ra + m.h + gap, d.n / 2)]
    } else {
        vec![(ra, d.n)]
    };
    for (i, &(top, count)) in rows.iter().enumerate() {
        let us: Vec<i32> = (0..count as i32).map(|k| columns(cfg, m.w, k)).collect();
        let rot = (cfg.rot + if i == 1 { 2 } else { 0 }) % 4;
        for &u in &us {
            let kind = Kind::Machine { stage };
            b.ents.push(Ent {
                name: st.machine.clone(),
                x: u,
                y: top,
                w: m.w,
                h: m.h,
                d: rot,
                kind,
            });
        }
        if i == 0 {
            b.side(&cfg.a, &cfg.a.belts, N, top, &us, rot, v)?;
            b.side(&cfg.b, &cfg.b.belts, S, top + m.h, &us, rot, v)?;
        } else {
            b.side(&cfg.b, &reversed(&cfg.b.belts), N, top, &us, rot, v)?;
            b.side(&cfg.a, &cfg.a.belts, S, top + m.h, &us, rot, v)?;
        }
    }
    let (mut ents, mut lines) = (b.ents, b.lines);
    let mut w = d.w;
    // Room at the channel for lane merging, and to keep a dead-end belt from pushing into the channel.
    let merges = lines.iter().any(|l| matches!(&l.load, Load::In(v) if v.len() > 1));
    let dead_end = lines.iter().any(|l| {
        matches!(&l.load, Load::In(v) if v.iter().all(|&i| st.inputs[i].from.is_none())) && l.cols.contains(&0)
    });
    if merges || dead_end {
        w += 1;
        ents.iter_mut().for_each(|e| e.x += 1);
        lines.iter_mut().for_each(|l| l.cols.iter_mut().for_each(|c| *c += 1));
    }
    for l in &mut lines {
        l.cols.sort();
        l.cols.dedup();
    }
    power(req, m, &mut ents, &lines, w, d.h)?;
    let rim = |s: &Side| match side_rows(s, cfg.flank).last() {
        None => Rim::Machine,
        Some(Row::Line(_)) => Rim::Pipe,
        Some(_) => Rim::Belt,
    };
    let bottom = if cfg.double { rim(&cfg.a) } else { rim(&cfg.b) };
    Some(Block {
        w,
        h: d.h,
        ents,
        lines,
        top: rim(&cfg.a),
        bottom,
        machines: d.n,
    })
}

/// Places poles on free tiles until every machine and inserter is powered.
fn power(req: &Request, m: &Machine, ents: &mut Vec<Ent>, lines: &[Line], w: i32, h: i32) -> Option<()> {
    let reach = req.pole.supply;
    let on_line = |y: i32| lines.iter().any(|l| l.row == y);
    let mut busy = vec![false; (w * h) as usize];
    for l in lines {
        (0..w).for_each(|u| busy[(l.row * w + u) as usize] = true);
    }
    for e in ents.iter() {
        for y in e.y..e.y + e.h {
            for x in e.x..e.x + e.w {
                if std::mem::replace(&mut busy[(y * w + x) as usize], true)
                    && !matches!(e.kind, Kind::Pole)
                    && !on_line(y)
                {
                    return None; // two pipes want the same tile
                }
            }
        }
    }
    let covers = |x: i32, y: i32, e: &Ent| {
        x + reach >= e.x && x - reach < e.x + e.w && y + reach >= e.y && y - reach < e.y + e.h
    };
    let mut todo: Vec<Ent> = ents
        .iter()
        .filter(|e| match e.kind {
            Kind::Machine { .. } => m.electric,
            Kind::Inserter { .. } => true,
            _ => false,
        })
        .cloned()
        .collect();
    todo.sort_by_key(|e| (e.x + e.w, e.y));
    while let Some(first) = todo.first().cloned() {
        let mut best: Option<(usize, i32, i32)> = None;
        for y in (first.y - reach).max(0)..(first.y + first.h + reach).min(h) {
            for x in (first.x - reach).max(0)..(first.x + first.w + reach).min(w) {
                if busy[(y * w + x) as usize] || !covers(x, y, &first) {
                    continue;
                }
                // Sorted by right edge, so nothing after the first one out of reach matters.
                let n = todo
                    .iter()
                    .take_while(|e| e.x <= x + reach + 1)
                    .filter(|e| covers(x, y, e))
                    .count();
                if best.is_none_or(|b| (n, x) > (b.0, b.1)) {
                    best = Some((n, x, y));
                }
            }
        }
        let (_, x, y) = best?;
        busy[(y * w + x) as usize] = true;
        ents.push(Ent {
            name: req.pole.name.clone(),
            x,
            y,
            w: 1,
            h: 1,
            d: N,
            kind: Kind::Pole,
        });
        todo.retain(|e| !covers(x, y, e));
    }
    Some(())
}

/// A unit's possible blocks, each built for both sides of the channel.
pub struct Choice {
    pub right: Block,
    pub left: Block,
}

impl Choice {
    pub fn on(&self, left: bool) -> &Block {
        if left {
            &self.left
        } else {
            &self.right
        }
    }
}

/// Smaller blocks first; none that is beaten on width, height and number of lines at once.
pub fn choices(req: &Request, stage: usize, crafts: f64, pairs: &[(usize, usize)], most: usize) -> Vec<Choice> {
    let st = &req.stages[stage];
    let mut drafts: Vec<Draft> = Vec::new();
    for cfg in configs(req, st, pairs) {
        for gap in if cfg.flank > 0 { &[1][..] } else { &[0, 2, 1][..] } {
            drafts.extend(draft(
                req,
                st,
                crafts,
                Config {
                    gap: *gap,
                    ..cfg.clone()
                },
            ));
        }
    }
    drafts.sort_by_key(|d| (d.w * d.h, d.lines, d.h, d.cfg.gap));
    let mut kept: Vec<(i32, i32, usize)> = Vec::new();
    let mut out = Vec::new();
    for d in &drafts {
        if out.len() >= most {
            break;
        }
        if kept.iter().any(|k| k.0 <= d.w && k.1 <= d.h && k.2 <= d.lines) {
            continue;
        }
        let made = (
            build(req, st, stage, crafts, d, false),
            build(req, st, stage, crafts, d, true),
        );
        if let (Some(right), Some(left)) = made {
            kept.push((d.w, d.h, d.lines));
            out.push(Choice { right, left });
        }
    }
    out
}

/// What a stage's blocks can put on its output belts. Two rows of machines fill both lanes.
pub fn yields(req: &Request, stage: usize, pairs: &[(usize, usize)]) -> Yield {
    let st = &req.stages[stage];
    let m = &req.machines[&st.machine];
    let mut best = Yield::default();
    for cfg in configs(req, st, pairs) {
        best.both_lanes |= cfg.double;
        let fits = |s: &Side| s.belts.len() <= room(st, m, s, &cfg);
        if req.stacker.is_some() && !(fits(&cfg.a) && fits(&cfg.b)) {
            continue;
        }
        let lanes = if cfg.double { 2.0 } else { 1.0 };
        let mut crafts = f64::INFINITY;
        for l in cfg.a.belts.iter().chain(&cfg.b.belts) {
            let Load::Out(i) = l else { continue };
            let f = &st.outputs[*i];
            let lanes = match req.height(f) {
                1 => lanes,
                h if beside(&cfg, l) => lanes * h as f64,
                _ => 1.0,
            };
            crafts = crafts.min(req.belt.lane() * lanes / f.amount);
        }
        best.crafts = best.crafts.max(crafts);
    }
    if best.crafts == 0.0 {
        best.crafts = req.belt.lane() / st.outputs.iter().map(|f| f.amount).fold(1e-9, f64::max);
    }
    best
}

/// The lines of a block carrying a unit's flow.
pub fn lines_of(b: &Block, input: bool, io: Io) -> impl Iterator<Item = usize> + '_ {
    b.lines
        .iter()
        .enumerate()
        .filter(move |(_, l)| match &l.load {
            Load::In(v) => input && v.contains(&io.1),
            Load::PipeIn(i) => input && *i == io.1,
            Load::Out(i) | Load::PipeOut(i) => !input && *i == io.1,
        })
        .map(|(i, _)| i)
}
