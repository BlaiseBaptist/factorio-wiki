//! Turns a placement into a finished layout: draws every block's lines, routes the channel, places the
//! last poles and strings the wires.

use crate::block::{lines_of, Block, Choice, Load};
use crate::place::{net_lines, Placement};
use crate::route::{Net as RNet, Piece, Route, Router};
use crate::types::*;
use crate::units::{Net, Plan};
use std::collections::VecDeque;

struct Canvas<'a> {
    req: &'a Request,
    p: &'a Placement,
    ch: i32,
    ents: Vec<Ent>,
    ports: Vec<Port>,
}

/// Where the channel can meet a line.
enum Pin {
    Start(i32, i32, u8),
    /// One goal per item: two when both lanes are filled separately.
    Goals(Vec<(i32, i32, u8)>),
}

impl Canvas<'_> {
    fn x(&self, left: bool, u: i32, w: i32) -> i32 {
        if left {
            self.p.left_w - u - w
        } else {
            self.p.left_w + self.ch + u
        }
    }

    /// Channel column `k` tiles from a side's blocks (1 is next to them), in channel coordinates.
    fn depth(&self, left: bool, k: i32) -> i32 {
        if left {
            k - 1
        } else {
            self.ch - k
        }
    }

    fn put(&mut self, name: &str, x: i32, y: i32, d: u8, kind: Kind) {
        self.ents.push(Ent {
            name: name.into(),
            x,
            y,
            w: 1,
            h: 1,
            d,
            kind,
        });
    }

    fn pipe(&mut self, x: i32, y: i32) {
        self.put("pipe", x, y, N, Kind::Pipe);
    }

    /// Joins two tiles just outside `a..=b` with as few surface pipes as possible.
    fn pipe_run(&mut self, a: i32, b: i32, y: i32) {
        let mut a = a;
        while a <= b {
            let n = (b - a + 1).min(self.req.pipe_reach + 1);
            if n == 1 {
                self.pipe(a, y);
            } else {
                self.put("pipe-to-ground", a, y, W, Kind::PipeUnder);
                self.put("pipe-to-ground", a + n - 1, y, E, Kind::PipeUnder);
            }
            a += n;
        }
    }

    fn draw_piece(&mut self, pipe: bool, p: Piece, dx: i32) {
        let b = &self.req.belt;
        let (belt, under, split) = (b.belt.clone(), b.underground.clone(), b.splitter.clone());
        match p {
            Piece::Belt { x, y, .. } if pipe => self.pipe(x + dx, y),
            Piece::Belt { x, y, to, .. } => self.put(&belt, x + dx, y, to, Kind::Belt),
            Piece::Under { x, y, d, enter } if pipe => self.put(
                "pipe-to-ground",
                x + dx,
                y,
                if enter { opp(d) } else { d },
                Kind::PipeUnder,
            ),
            Piece::Under { x, y, d, enter } => self.put(&under, x + dx, y, d, Kind::Under(enter)),
            Piece::Split { x, y, d, q, first } => {
                let upright = d == N || d == S;
                self.ents.push(Ent {
                    name: split,
                    x: x.min(q.0) + dx,
                    y: y.min(q.1),
                    w: if upright { 2 } else { 1 },
                    h: if upright { 1 } else { 2 },
                    d,
                    kind: Kind::Splitter(first),
                });
            }
        }
    }
}

/// Everything `finish` needs to know about a line once the nets are assigned.
struct Hook {
    nets: Vec<usize>,
    direct: bool,
}

pub fn finish(
    req: &Request,
    plan: &Plan,
    choices: &[Vec<Choice>],
    p: &Placement,
    ch: i32,
    rounds: usize,
) -> Option<Layout> {
    let block = |u: usize| -> &Block { choices[u][p.spots[u].choice].on(p.spots[u].left) };
    let mut c = Canvas {
        req,
        p,
        ch,
        ents: vec![],
        ports: vec![],
    };
    let mut router = Router::new(ch, p.h, req.belt.reach, req.pipe_reach);

    let mut hooks: Vec<Vec<Hook>> = (0..plan.units.len())
        .map(|u| {
            block(u)
                .lines
                .iter()
                .map(|_| Hook {
                    nets: vec![],
                    direct: false,
                })
                .collect()
        })
        .collect();
    for (n, net) in plan.nets.iter().enumerate() {
        let (lines, direct) = net_lines(net, &block);
        for (u, l) in lines {
            hooks[u][l].nets.push(n);
            hooks[u][l].direct = direct;
        }
    }

    let mut wants: Vec<RNet> = plan
        .nets
        .iter()
        .map(|n| RNet {
            pipe: n.fluid,
            ext_in: n.ext_in > 0.0,
            ext_out: n.ext_out > 0.0,
            ..RNet::default()
        })
        .collect();
    let role = |n: &Net| match (n.ext_in > 0.0, n.byproduct) {
        (true, _) => Role::In,
        (_, true) => Role::By,
        _ => Role::Out,
    };
    let stack = |n: &Net| match n.sources.first() {
        Some(&io) if !n.fluid => {
            let b = block(io.0);
            lines_of(b, false, io).find_map(|l| b.lines[l].stack).unwrap_or(1)
        }
        _ => n.stack,
    };
    // Mean height of a net's lines, to choose which lane each item takes.
    let mean = |n: usize| {
        let (l, _) = net_lines(&plan.nets[n], &block);
        l.iter()
            .map(|&(u, l)| (p.spots[u].y + block(u).lines[l].row) as f64)
            .sum::<f64>()
            / l.len() as f64
    };

    for u in 0..plan.units.len() {
        let (b, spot) = (block(u), &p.spots[u]);
        let left = spot.left;
        let side_w = if left { p.left_w } else { p.right_w };
        let turn = |d: u8| if left && (d == E || d == W) { opp(d) } else { d };
        for e in &b.ents {
            let mut e = e.clone();
            e.x = c.x(left, e.x, e.w);
            e.y += spot.y;
            if matches!(e.kind, Kind::PipeUnder) {
                e.d = turn(e.d);
            }
            c.ents.push(e);
        }
        for (l, line) in b.lines.iter().enumerate() {
            let hook = &hooks[u][l];
            let y = spot.y + line.row;
            let (lo, hi) = (*line.cols.first()?, *line.cols.last()?);
            let far = side_w - 1;
            let inward = matches!(line.load, Load::Out(_)) != hook.direct;
            let edge_port = |c: &mut Canvas| {
                let net = &plan.nets[hook.nets[0]];
                let rate = net.ext_in + net.ext_out;
                let x = c.x(left, far, 1);
                c.ports.push(Port {
                    role: role(net),
                    key: net.key.clone(),
                    rate,
                    stack: stack(net),
                    x,
                    y,
                    side: turn(E),
                });
            };
            if let Load::PipeIn(_) | Load::PipeOut(_) = line.load {
                for w in line.cols.windows(2) {
                    let (a, z) = (c.x(left, w[0], 1), c.x(left, w[1], 1));
                    c.pipe_run(a.min(z) + 1, a.max(z) - 1, y);
                }
                for &u in &line.cols {
                    let x = c.x(left, u, 1);
                    c.pipe(x, y);
                }
                let (a, z) = if hook.direct { (hi + 1, far) } else { (0, lo - 1) };
                if a <= z {
                    let (a, z) = (c.x(left, a, 1), c.x(left, z, 1));
                    c.pipe_run(a.min(z), a.max(z), y);
                }
                if hook.direct {
                    edge_port(&mut c);
                } else {
                    let d = turn(W);
                    wants[hook.nets[0]].starts.push((c.depth(left, 1), y, d));
                }
                continue;
            }
            let d = turn(if inward { W } else { E });
            if hook.direct {
                for u in lo..=far {
                    let x = c.x(left, u, 1);
                    c.put(&req.belt.belt, x, y, d, Kind::Belt);
                }
                edge_port(&mut c);
                continue;
            }
            // A belt merging two lanes starts in the channel, one item joining from each side. A second
            // belt right beside it passes below that junction.
            let merges = |l: usize| matches!(&b.lines[l].load, Load::In(v) if v.len() > 1);
            let beside = (0..b.lines.len()).find(|&o| {
                (b.lines[o].row - line.row).abs() == 1
                    && matches!(b.lines[o].load, Load::In(_) | Load::Out(_))
                    && !hooks[u][o].direct
            });
            let ducks = beside.is_some_and(|o| merges(o) && (!merges(l) || o < l));
            let mut first = 0;
            let mut k = 1;
            if ducks {
                let x = c.x(left, 0, 1);
                c.put(&req.belt.underground, x, y, d, Kind::Under(inward));
                let x = c.depth(left, 2);
                if !router.block(x, y) || !router.block_under(x, y, d) || !router.block_under(c.depth(left, 1), y, d) {
                    return None;
                }
                c.put(&req.belt.underground, p.left_w + x, y, d, Kind::Under(!inward));
                first = 1;
                k = 3;
            }
            for u in first..=hi {
                let x = c.x(left, u, 1);
                c.put(&req.belt.belt, x, y, d, Kind::Belt);
            }
            let pin = if merges(l) {
                let x = c.depth(left, k);
                if !router.block(x, y) {
                    return None;
                }
                c.put(&req.belt.belt, p.left_w + x, y, d, Kind::Belt);
                Pin::Goals(vec![(x, y, S), (x, y, N)])
            } else if inward {
                Pin::Start(c.depth(left, k), y, d)
            } else {
                Pin::Goals(vec![(c.depth(left, k - 1), y, d)])
            };
            match pin {
                Pin::Start(x, y, d) => wants[hook.nets[0]].starts.push((x, y, d)),
                Pin::Goals(g) => {
                    let mut nets = hook.nets.clone();
                    nets.sort_by(|&a, &b| mean(a).total_cmp(&mean(b)));
                    for (n, g) in nets.into_iter().zip(g) {
                        wants[n].sinks.push(g);
                    }
                }
            }
        }
    }

    // Pipes at a block's inner edge open into the channel; only their own net may meet them.
    if ch > 0 {
        for e in &c.ents {
            let open = |d: u8| matches!(e.kind, Kind::Pipe) || (matches!(e.kind, Kind::PipeUnder) && e.d == d);
            for (x, tile, out, side) in [(p.left_w - 1, 0, E, W), (p.left_w + ch, ch - 1, W, E)] {
                if e.x == x && open(out) {
                    let net = wants
                        .iter()
                        .position(|w| w.pipe && w.starts.contains(&(tile, e.y, out)));
                    router.open_joint(tile, e.y, side, net);
                }
            }
        }
    }

    let routes: Vec<Route> = if ch == 0 { vec![] } else { router.route(&wants, rounds)? };
    for (n, r) in routes.iter().enumerate() {
        let net = &plan.nets[n];
        for &piece in &r.pieces {
            c.draw_piece(net.fluid, piece, p.left_w);
        }
        for at in [r.ext_in, r.ext_out].into_iter().flatten() {
            let side = if r.ext_in.is_some() && !net.fluid {
                opp(at.2)
            } else {
                at.2
            };
            let rate = net.ext_in + net.ext_out;
            c.ports.push(Port {
                role: role(net),
                key: net.key.clone(),
                rate,
                stack: stack(net),
                x: p.left_w + at.0,
                y: at.1,
                side,
            });
        }
    }

    let (w, h) = (p.left_w + ch + p.right_w, p.h);
    let mut ents = c.ents;
    let ports = c.ports;
    let wires = wire(req, &mut ents, w, h)?;
    Some(Layout {
        w,
        h,
        ents,
        ports,
        wires,
    })
}

const MAX_WIRES: usize = 5;

/// Connects all poles into one grid, adding poles on free tiles where a gap is too wide.
fn wire(req: &Request, ents: &mut Vec<Ent>, w: i32, h: i32) -> Option<Vec<(usize, usize)>> {
    let reach2 = req.pole.wire * req.pole.wire + 1e-9;
    let near = |a: (i32, i32), b: (i32, i32)| {
        let (dx, dy) = ((a.0 - b.0) as f64, (a.1 - b.1) as f64);
        dx * dx + dy * dy <= reach2
    };
    let mut free = vec![true; (w * h) as usize];
    for e in ents.iter() {
        for y in e.y..e.y + e.h {
            for x in e.x..e.x + e.w {
                *free.get_mut((y * w + x) as usize)? = false;
            }
        }
    }
    loop {
        let poles: Vec<usize> = (0..ents.len()).filter(|&i| ents[i].kind == Kind::Pole).collect();
        let at = |i: usize| (ents[poles[i]].x, ents[poles[i]].y);
        let mut edges = Vec::new();
        for i in 0..poles.len() {
            for j in 0..i {
                if near(at(i), at(j)) {
                    let (a, b) = (at(i), at(j));
                    edges.push(((a.0 - b.0).pow(2) + (a.1 - b.1).pow(2), j, i));
                }
            }
        }
        edges.sort();
        let mut group: Vec<usize> = (0..poles.len()).collect();
        let mut degree = vec![0; poles.len()];
        let mut wires = Vec::new();
        for (_, i, j) in edges {
            let (a, b) = (group[i], group[j]);
            if a != b && degree[i] < MAX_WIRES && degree[j] < MAX_WIRES {
                group.iter_mut().filter(|g| **g == b).for_each(|g| *g = a);
                degree[i] += 1;
                degree[j] += 1;
                wires.push((poles[i], poles[j]));
            }
        }
        let Some(&root) = group.first() else { return Some(wires) };
        if group.iter().all(|&g| g == root) {
            return Some(wires);
        }
        // Fewest extra poles from the first group to any other.
        let mut from = vec![usize::MAX; free.len()];
        let mut queue: VecDeque<((i32, i32), usize)> = (0..poles.len())
            .filter(|&i| group[i] == root)
            .map(|i| (at(i), usize::MAX - 1))
            .collect();
        let r = req.pole.wire as i32;
        let mut last = None;
        while let Some((a, me)) = queue.pop_front() {
            if (0..poles.len()).any(|i| group[i] != root && near(a, at(i))) {
                last = Some(me);
                break;
            }
            for y in (a.1 - r).max(0)..=(a.1 + r).min(h - 1) {
                for x in (a.0 - r).max(0)..=(a.0 + r).min(w - 1) {
                    let i = (y * w + x) as usize;
                    if free[i] && from[i] == usize::MAX && near(a, (x, y)) {
                        from[i] = me;
                        queue.push_back(((x, y), i));
                    }
                }
            }
        }
        let mut i = last?;
        if i >= usize::MAX - 1 {
            return None; // in reach, but every pole there is full
        }
        while i < usize::MAX - 1 {
            free[i] = false;
            ents.push(Ent {
                name: req.pole.name.clone(),
                x: i as i32 % w,
                y: i as i32 / w,
                w: 1,
                h: 1,
                d: N,
                kind: Kind::Pole,
            });
            i = from[i];
        }
    }
}
