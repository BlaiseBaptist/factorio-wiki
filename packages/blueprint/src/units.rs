//! Splits every stage into units. Each unit is one block of machines whose solid product leaves on a
//! single belt, so no net ever has to merge two belts. Working back from the targets, the consumers of
//! an item are packed into groups that one producer unit can feed; a flow too big for one belt simply
//! gets more units.

use crate::types::*;

#[derive(Clone, Debug)]
pub struct Unit {
    pub stage: usize,
    pub crafts: f64,
}

/// A unit's input or output: `(unit, index)`.
pub type Io = (usize, usize);

#[derive(Clone, Debug)]
pub struct Net {
    pub key: String,
    pub fluid: bool,
    /// Producing outputs. Solids have at most one.
    pub sources: Vec<Io>,
    pub sinks: Vec<Io>,
    /// Rate supplied from outside, or delivered to it.
    pub ext_in: f64,
    pub ext_out: f64,
    pub byproduct: bool,
    /// How high items must be stacked (from outside) or are stacked (from inside).
    pub stack: u32,
}

/// What a stage's blocks can put on its output belts.
#[derive(Clone, Copy, Debug, Default)]
pub struct Yield {
    /// Two rows of machines, one for each lane.
    pub both_lanes: bool,
    /// The most crafts per second whose products fit.
    pub crafts: f64,
}

pub struct Plan {
    pub units: Vec<Unit>,
    pub nets: Vec<Net>,
    /// Inputs of each stage that share a belt, one lane each.
    pub pairs: Vec<Vec<(usize, usize)>>,
}

/// Belts next to one row of machines: two on each side.
pub const ROW_BELTS: usize = 4;

fn solids(flows: &[Flow]) -> Vec<usize> {
    (0..flows.len()).filter(|&i| !flows[i].fluid()).collect()
}

/// Inputs that must share a belt when a recipe has more items than belts fit: the smallest ones.
pub fn lane_pairs(st: &Stage) -> Option<Vec<(usize, usize)>> {
    let mut ins = solids(&st.inputs);
    let outs = solids(&st.outputs).len();
    let extra = (ins.len() + outs).saturating_sub(ROW_BELTS);
    if extra * 2 > ins.len() {
        return None;
    }
    ins.sort_by(|&a, &b| st.inputs[a].amount.total_cmp(&st.inputs[b].amount).then(a.cmp(&b)));
    // The smallest with the largest of the shared ones, so both lanes of each belt stay moderate.
    Some((0..extra).map(|i| (ins[i], ins[extra * 2 - 1 - i])).collect())
}

/// Consumers first.
fn order(req: &Request) -> Result<Vec<usize>, String> {
    fn visit(req: &Request, s: usize, mark: &mut [u8], out: &mut Vec<usize>) -> Result<(), String> {
        match mark[s] {
            1 => return Err("this chain feeds back into itself".into()),
            2 => return Ok(()),
            _ => {}
        }
        mark[s] = 1;
        for f in &req.stages[s].inputs {
            if let Some(p) = f.from {
                visit(req, p, mark, out)?;
            }
        }
        mark[s] = 2;
        out.push(s);
        Ok(())
    }
    let (mut mark, mut out) = (vec![0; req.stages.len()], Vec::new());
    for s in 0..req.stages.len() {
        visit(req, s, &mut mark, &mut out)?;
    }
    out.reverse();
    Ok(out)
}

/// `yields[s]`: what a stage's blocks can put on its output belts.
/// `row`: the longest row of machines wanted, in tiles. Units get smaller to keep to it where they can.
pub fn plan(req: &Request, yields: &[Yield], row: f64) -> Result<Plan, String> {
    let belt = req.belt.rate;
    let order = order(req)?;
    let mut pairs = Vec::new();
    for st in &req.stages {
        pairs.push(
            lane_pairs(st).ok_or_else(|| format!("{} has too many ingredients for one row of machines", st.recipe))?,
        );
    }
    // The most crafts per second one unit of each stage can run, producers first.
    let mut cap = vec![f64::INFINITY; req.stages.len()];
    for &s in order.iter().rev() {
        let st = &req.stages[s];
        let mut c = f64::INFINITY;
        for i in solids(&st.inputs) {
            let f = &st.inputs[i];
            let paired = pairs[s].iter().any(|&(a, b)| a == i || b == i);
            let mut line = belt * req.height(f) as f64 / if paired { 2.0 } else { 1.0 };
            if let Some(p) = f.from {
                line = line.min(cap[p] * req.stages[p].outputs[0].amount);
            }
            c = c.min(line / f.amount);
        }
        cap[s] = c.min(yields[s].crafts);
    }

    let mut units: Vec<Unit> = Vec::new();
    let mut nets: Vec<Net> = Vec::new();
    let net = |key: &str| Net {
        key: key.into(),
        fluid: key.starts_with("fluid:"),
        sources: vec![],
        sinks: vec![],
        ext_in: 0.0,
        ext_out: 0.0,
        byproduct: false,
        stack: 1,
    };
    let made_stack = |f: &Flow, rate: f64| if req.stacked(f, rate) { req.height(f) } else { 1 };
    // Consumers waiting for each stage's product: a unit input, or part of a target.
    let mut wants: Vec<Vec<(Option<Io>, f64)>> = vec![Vec::new(); req.stages.len()];
    let mut outside: Vec<(String, Vec<(Io, f64)>)> = Vec::new();
    for t in &req.targets {
        let out = &req.stages[t.stage].outputs[0];
        let most = if out.fluid() {
            f64::INFINITY
        } else {
            cap[t.stage] * out.amount
        };
        let k = (t.rate / most - 1e-9).ceil().max(1.0);
        for _ in 0..k as usize {
            wants[t.stage].push((None, t.rate / k));
        }
    }
    for &s in &order {
        let st = &req.stages[s];
        let out = &st.outputs[0];
        let need = std::mem::take(&mut wants[s]);
        let total: f64 = need.iter().map(|w| w.1).sum();
        if total <= 0.0 {
            continue;
        }
        let machine = &req.machines[&st.machine];
        let short = row / machine.w as f64 * if yields[s].both_lanes { 2.0 } else { 1.0 } * st.speed;
        // Groups of consumers, each fed by one unit.
        let mut groups: Vec<(f64, Vec<Option<Io>>, f64)> = Vec::new();
        if out.fluid() {
            let k = (total / out.amount / cap[s].min(short) - 1e-9).ceil().max(1.0) as usize;
            groups = vec![(total / k as f64, vec![], 0.0); k];
        } else {
            let mut need = need.clone();
            need.sort_by(|a, b| b.1.total_cmp(&a.1));
            let most = cap[s].min(short.max(need[0].1 / out.amount)) * out.amount * (1.0 + 1e-9);
            for (io, r) in need {
                // Two outlets for the same product stay apart: each is as full as a belt gets.
                let g = groups
                    .iter()
                    .position(|g| g.0 + r <= most && !(io.is_none() && g.2 > 0.0));
                let g = g.unwrap_or_else(|| {
                    groups.push((0.0, vec![], 0.0));
                    groups.len() - 1
                });
                groups[g].0 += r;
                match io {
                    Some(_) => groups[g].1.push(io),
                    None => groups[g].2 += r,
                }
            }
        }
        let first = units.len();
        for g in &groups {
            let u = units.len();
            units.push(Unit {
                stage: s,
                crafts: g.0 / out.amount,
            });
            for (i, f) in st.inputs.iter().enumerate() {
                let rate = g.0 / out.amount * f.amount;
                match f.from {
                    Some(p) => wants[p].push((Some((u, i)), rate)),
                    None => {
                        let list = match outside.iter_mut().find(|o| o.0 == f.key) {
                            Some(o) => &mut o.1,
                            None => {
                                outside.push((f.key.clone(), vec![]));
                                &mut outside.last_mut().unwrap().1
                            }
                        };
                        list.push(((u, i), rate));
                    }
                }
            }
            if !out.fluid() {
                nets.push(Net {
                    sources: vec![(u, 0)],
                    sinks: g.1.iter().flatten().copied().collect(),
                    ext_out: g.2,
                    stack: made_stack(out, g.0),
                    ..net(&out.key)
                });
            }
        }
        let made: Vec<usize> = (first..units.len()).collect();
        if out.fluid() {
            nets.push(Net {
                sources: made.iter().map(|&u| (u, 0)).collect(),
                sinks: need.iter().filter_map(|w| w.0).collect(),
                ext_out: need.iter().filter(|w| w.0.is_none()).map(|w| w.1).sum(),
                ..net(&out.key)
            });
        }
        for (i, f) in st.outputs.iter().enumerate().skip(1) {
            let rate = |u: usize| units[u].crafts * f.amount;
            let by = |us: &[usize]| Net {
                sources: us.iter().map(|&u| (u, i)).collect(),
                ext_out: us.iter().map(|&u| rate(u)).sum(),
                byproduct: true,
                stack: us.iter().map(|&u| made_stack(f, rate(u))).max().unwrap_or(1),
                ..net(&f.key)
            };
            if f.fluid() {
                nets.push(by(&made));
            } else {
                made.iter().for_each(|&u| nets.push(by(&[u])));
            }
        }
    }
    // One inlet per outside item where a belt can carry it, else as few as fit.
    for (key, mut sinks) in outside {
        if key.starts_with("fluid:") {
            nets.push(Net {
                ext_in: sinks.iter().map(|s| s.1).sum(),
                sinks: sinks.iter().map(|s| s.0).collect(),
                ..net(&key)
            });
            continue;
        }
        sinks.sort_by(|a, b| b.1.total_cmp(&a.1));
        let first = nets.len();
        for (io, r) in sinks {
            let s = units[io.0].stage;
            let most = belt * req.height(&req.stages[s].inputs[io.1]) as f64;
            let n = match (first..nets.len()).find(|&n| nets[n].ext_in + r <= most * (1.0 + 1e-9)) {
                Some(n) => n,
                None => {
                    nets.push(net(&key));
                    nets.len() - 1
                }
            };
            nets[n].ext_in += r;
            // What shares a belt has one lane of it.
            let paired = pairs[s].iter().any(|&(a, b)| a == io.1 || b == io.1);
            let high = |rate: f64, room: f64| (rate / room - 1e-9).ceil() as u32;
            let own = if paired { high(r, belt / 2.0) } else { 1 };
            nets[n].stack = nets[n].stack.max(own).max(high(nets[n].ext_in, belt));
            nets[n].sinks.push(io);
        }
    }
    Ok(Plan { units, nets, pairs })
}
