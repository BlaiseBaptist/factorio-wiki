//! Checks a finished layout from its entities alone, knowing nothing about how it was made: nothing
//! overlaps, every belt carries only what its machines take, pipes never mix, and everything has power.

use crate::block::rotate;
use crate::types::*;
use std::collections::{BTreeSet, HashMap};

/// More room between the machines never helps with this one.
pub const TOO_LONG: &str = "a pipeline is too long to work";

pub fn check(req: &Request, l: &Layout) -> Result<(), String> {
    let mut grid: HashMap<(i32, i32), usize> = HashMap::new();
    for (i, e) in l.ents.iter().enumerate() {
        for y in e.y..e.y + e.h {
            for x in e.x..e.x + e.w {
                if x < 0 || y < 0 || x >= l.w || y >= l.h {
                    return Err(format!("{} at {x},{y} is out of bounds", e.name));
                }
                if let Some(o) = grid.insert((x, y), i) {
                    return Err(format!("{} and {} overlap at {x},{y}", e.name, l.ents[o].name));
                }
            }
        }
    }
    belts(req, l, &grid)?;
    pipes(req, l)?;
    power(req, l)
}

fn belts(req: &Request, l: &Layout, grid: &HashMap<(i32, i32), usize>) -> Result<(), String> {
    let at = |x: i32, y: i32| grid.get(&(x, y)).copied();
    let is_belt = |i: usize| matches!(l.ents[i].kind, Kind::Belt | Kind::Under(_) | Kind::Splitter(_));
    // Where each belt hands its items on.
    let mut next: Vec<Vec<usize>> = vec![vec![]; l.ents.len()];
    for (i, e) in l.ents.iter().enumerate() {
        let (dx, dy) = step(e.d);
        if let Kind::Under(true) = e.kind {
            let exit = (1..=req.belt.reach).find_map(|n| {
                let j = at(e.x + dx * n, e.y + dy * n)?;
                let o = &l.ents[j];
                (matches!(o.kind, Kind::Under(_)) && (o.d == e.d || o.d == opp(e.d))).then_some(j)
            });
            match exit {
                Some(j) if l.ents[j].kind == Kind::Under(false) && l.ents[j].d == e.d => next[i].push(j),
                _ => return Err(format!("underground belt at {},{} has no exit", e.x, e.y)),
            }
        } else if is_belt(i) {
            for y in e.y..e.y + e.h {
                for x in e.x..e.x + e.w {
                    if let Some(j) = at(x + dx, y + dy).filter(|&j| is_belt(j)) {
                        let o = &l.ents[j];
                        let head_on = o.d == opp(e.d);
                        let into_side = o.d != e.d && !matches!(o.kind, Kind::Belt);
                        if head_on || into_side || (o.kind == Kind::Under(false) && o.d == e.d) {
                            return Err(format!("belt at {x},{y} runs into another"));
                        }
                        next[i].push(j);
                    }
                }
            }
        }
    }
    // Follow every item from where it appears.
    let mut carries: Vec<BTreeSet<String>> = vec![BTreeSet::new(); l.ents.len()];
    let mut work: Vec<(usize, String)> = Vec::new();
    let find = |x: i32, y: i32, what: &str| {
        at(x, y)
            .filter(|&i| is_belt(i))
            .ok_or_else(|| format!("no belt for {what} at {x},{y}"))
    };
    let solid = |f: &&Flow| !f.fluid();
    let mut fed: Vec<Vec<usize>> = vec![vec![]; l.ents.len()];
    let mut emptied: Vec<BTreeSet<String>> = vec![BTreeSet::new(); l.ents.len()];
    // Belts that receive items one at a time, from an inserter that does not stack.
    let mut loose: Vec<usize> = Vec::new();
    for p in l
        .ports
        .iter()
        .filter(|p| p.role == Role::In && !p.key.starts_with("fluid:"))
    {
        work.push((find(p.x, p.y, &p.key)?, p.key.clone()));
    }
    for e in &l.ents {
        let Kind::Inserter { filter, .. } = &e.kind else {
            continue;
        };
        let far = if req.far.iter().any(|a| a.name == e.name) { 2 } else { 1 };
        let (dx, dy) = step(e.d);
        let from = at(e.x + dx * far, e.y + dy * far).ok_or("inserter picks up from nothing")?;
        let to = at(e.x - dx * far, e.y - dy * far).ok_or("inserter drops onto nothing")?;
        match (&l.ents[from].kind, &l.ents[to].kind) {
            (Kind::Machine { stage }, _) if is_belt(to) => {
                let outs: Vec<&Flow> = req.stages[*stage].outputs.iter().filter(solid).collect();
                let key = match filter {
                    Some(f) => format!("item:{f}"),
                    None if outs.len() == 1 => outs[0].key.clone(),
                    None => return Err("unfiltered inserter on a machine with several products".into()),
                };
                emptied[from].insert(key.clone());
                if req.stacker.as_ref().is_none_or(|a| a.name != e.name) {
                    loose.push(to);
                }
                work.push((to, key));
            }
            (_, Kind::Machine { .. }) if is_belt(from) => fed[to].push(from),
            _ => return Err(format!("inserter at {},{} connects nothing useful", e.x, e.y)),
        }
    }
    while let Some((i, key)) = work.pop() {
        if carries[i].insert(key.clone()) {
            work.extend(next[i].iter().map(|&j| (j, key.clone())));
        }
    }
    let mut flat = vec![false; l.ents.len()];
    while let Some(i) = loose.pop() {
        if !std::mem::replace(&mut flat[i], true) {
            loose.extend(&next[i]);
        }
    }
    for p in l.ports.iter().filter(|p| !p.key.starts_with("fluid:")) {
        if p.rate > req.belt.rate * p.stack as f64 * (1.0 + 1e-6) {
            return Err(format!("{} is more than its belt carries", p.key));
        }
    }
    for (i, e) in l.ents.iter().enumerate() {
        let Kind::Machine { stage } = e.kind else { continue };
        let st = &req.stages[stage];
        let need: BTreeSet<String> = st.inputs.iter().filter(solid).map(|f| f.key.clone()).collect();
        let got: BTreeSet<String> = fed[i].iter().flat_map(|&b| carries[b].iter().cloned()).collect();
        if need != got {
            return Err(format!(
                "{} at {},{} needs {need:?} but its belts carry {got:?}",
                e.name, e.x, e.y
            ));
        }
        let made: BTreeSet<String> = st.outputs.iter().filter(solid).map(|f| f.key.clone()).collect();
        if made != emptied[i] {
            return Err(format!(
                "{} at {},{} makes {made:?} but {:?} is taken out",
                e.name, e.x, e.y, emptied[i]
            ));
        }
    }
    for p in l
        .ports
        .iter()
        .filter(|p| p.role != Role::In && !p.key.starts_with("fluid:"))
    {
        let i = find(p.x, p.y, &p.key)?;
        if carries[i].len() != 1 || !carries[i].contains(&p.key) || l.ents[i].d != p.side {
            return Err(format!("outlet for {} carries {:?}", p.key, carries[i]));
        }
        if p.stack > 1 && flat[i] {
            return Err(format!("some of the {} is not stacked", p.key));
        }
    }
    Ok(())
}

fn pipes(req: &Request, l: &Layout) -> Result<(), String> {
    // Every fluid connection: its node, tile, open side and, for machines, the fluid.
    let mut nodes: Vec<Option<String>> = Vec::new();
    let mut open: HashMap<(i32, i32, u8), usize> = HashMap::new();
    let mut under: Vec<(usize, i32, i32, u8)> = Vec::new();
    for e in &l.ents {
        match &e.kind {
            Kind::Pipe => {
                (0..4).for_each(|d| {
                    open.insert((e.x, e.y, d), nodes.len());
                });
                nodes.push(None);
            }
            Kind::PipeUnder => {
                open.insert((e.x, e.y, e.d), nodes.len());
                under.push((nodes.len(), e.x, e.y, e.d));
                nodes.push(None);
            }
            Kind::Machine { stage } => {
                let st = &req.stages[*stage];
                for f in st.inputs.iter().chain(&st.outputs).filter(|f| f.fluid()) {
                    for &c in &f.ports {
                        let c = rotate(c, &req.machines[&st.machine], e.d);
                        open.insert((e.x + c.x, e.y + c.y, c.d), nodes.len());
                    }
                    nodes.push(Some(f.key.clone()));
                }
            }
            _ => {}
        }
    }
    let mut group: Vec<usize> = (0..nodes.len()).collect();
    fn root(g: &mut [usize], mut i: usize) -> usize {
        while g[i] != i {
            g[i] = g[g[i]];
            i = g[i];
        }
        i
    }
    for (&(x, y, d), &a) in &open {
        let (dx, dy) = step(d);
        if let Some(&b) = open.get(&(x + dx, y + dy, opp(d))) {
            let (a, b) = (root(&mut group, a), root(&mut group, b));
            group[a] = b;
        }
    }
    for &(a, x, y, d) in &under {
        let (dx, dy) = step(opp(d));
        let other = (1..=req.pipe_reach).find_map(|n| {
            let t = (x + dx * n, y + dy * n);
            let &(b, .., bd) = under.iter().find(|u| (u.1, u.2) == t)?;
            (bd == d || bd == opp(d)).then_some((b, bd))
        });
        match other {
            Some((b, bd)) if bd == opp(d) => {
                let (a, b) = (root(&mut group, a), root(&mut group, b));
                group[a] = b;
            }
            _ => return Err(format!("pipe to ground at {x},{y} has no other end")),
        }
    }
    let mut span: HashMap<usize, [i32; 4]> = HashMap::new();
    for (&(x, y, _), &i) in &open {
        let s = span.entry(root(&mut group, i)).or_insert([x, y, x, y]);
        *s = [s[0].min(x), s[1].min(y), s[2].max(x), s[3].max(y)];
    }
    if span.values().any(|s| (s[2] - s[0]).max(s[3] - s[1]) >= req.pipe_extent) {
        return Err(TOO_LONG.into());
    }
    let mut fluids: HashMap<usize, BTreeSet<String>> = HashMap::new();
    let mut parts: HashMap<usize, usize> = HashMap::new();
    for i in 0..nodes.len() {
        let g = root(&mut group, i);
        fluids.entry(g).or_default().extend(nodes[i].clone());
        *parts.entry(g).or_default() += 1;
    }
    for p in l.ports.iter().filter(|p| p.key.starts_with("fluid:")) {
        let &i = open
            .get(&(p.x, p.y, p.side))
            .ok_or_else(|| format!("no open pipe for {}", p.key))?;
        let g = root(&mut group, i);
        fluids.entry(g).or_default().insert(p.key.clone());
        *parts.entry(g).or_default() += 1;
    }
    if let Some((_, f)) = fluids.iter().find(|(_, f)| f.len() != 1) {
        return Err(format!("a pipe carries {f:?}"));
    }
    if parts.values().any(|&n| n < 2) {
        return Err("a fluid connection leads nowhere".into());
    }
    Ok(())
}

fn power(req: &Request, l: &Layout) -> Result<(), String> {
    let r = req.pole.supply;
    let poles: Vec<&Ent> = l.ents.iter().filter(|e| e.kind == Kind::Pole).collect();
    for e in &l.ents {
        let needs = match e.kind {
            Kind::Machine { .. } => req.machines[&e.name].electric,
            Kind::Inserter { .. } => true,
            _ => false,
        };
        let on = |p: &&Ent| p.x + r >= e.x && p.x - r < e.x + e.w && p.y + r >= e.y && p.y - r < e.y + e.h;
        if needs && !poles.iter().any(on) {
            return Err(format!("{} at {},{} has no power", e.name, e.x, e.y));
        }
    }
    if poles.len() > 1 && l.wires.len() + 1 != poles.len() {
        return Err("the poles are not all connected".into());
    }
    for &(a, b) in &l.wires {
        let (a, b) = (&l.ents[a], &l.ents[b]);
        if (((a.x - b.x).pow(2) + (a.y - b.y).pow(2)) as f64).sqrt() > req.pole.wire + 1e-9 {
            return Err("a wire is too long".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Ore to plates to gears, with a gas the gear machines also take.
    fn request() -> Request {
        let gas = json!({"key": "fluid:gas", "amount": 5, "ports": [{"x": 1, "y": 0, "d": 0}]});
        serde_json::from_value(json!({
            "version": [2, 1, 28], "label": "gears", "pipe_reach": 10, "pipe_extent": 280,
            "belt": {"belt": "belt", "underground": "under", "splitter": "splitter", "rate": 15, "reach": 5},
            "near": [{"name": "inserter", "rate": 0.75}, {"name": "fast", "rate": 2.1}],
            "far": [{"name": "long", "rate": 1.05}],
            "pole": {"name": "pole", "supply": 3, "wire": 9},
            "machines": {"furnace": {"w": 3, "h": 3, "electric": true}, "maker": {"w": 3, "h": 3, "electric": true}},
            "stages": [
                {"recipe": "gear", "machine": "maker", "crafts": 4, "speed": 1.5, "outputs": [{"key": "item:gear", "amount": 1}],
                 "inputs": [{"key": "item:plate", "amount": 2, "from": 1}, gas]},
                {"recipe": "plate", "machine": "furnace", "crafts": 8, "speed": 0.625, "outputs": [{"key": "item:plate", "amount": 1}],
                 "inputs": [{"key": "item:ore", "amount": 1}]}
            ],
            "targets": [{"stage": 0, "rate": 4}]
        }))
        .unwrap()
    }

    #[test]
    fn accepts_a_generated_layout_and_rejects_every_kind_of_damage() {
        let req = request();
        let good = crate::solve(&req).unwrap();
        assert_eq!(check(&req, &good), Ok(()));
        let broken = |damage: &dyn Fn(&mut Layout)| {
            let mut l = crate::solve(&req).unwrap();
            damage(&mut l);
            check(&req, &l).is_err()
        };
        let find = |k: fn(&Kind) -> bool| good.ents.iter().position(|e| k(&e.kind)).unwrap();
        let (machine, arm, pipe) = (
            find(|k| matches!(k, Kind::Machine { .. })),
            find(|k| matches!(k, Kind::Inserter { .. })),
            find(|k| matches!(k, Kind::Pipe | Kind::PipeUnder)),
        );
        assert!(broken(&|l| l.ents[machine].x += 1), "overlap");
        assert!(broken(&|l| l.ents[arm].d = opp(l.ents[arm].d)), "inserter turned round");
        assert!(broken(&|l| l.ents[pipe].x = -1), "out of bounds");
        assert!(broken(&|l| l.ents.retain(|e| e.kind != Kind::Pole)), "no power");
        assert!(broken(&|l| l.wires.clear()), "poles apart");
        assert!(broken(&|l| l.ports[0].x += 2), "port off its belt");
        assert!(
            check(
                &Request {
                    pipe_extent: 3,
                    ..req.clone()
                },
                &good
            )
            .is_err(),
            "pipeline too long"
        );
        assert!(
            broken(&|l| l
                .ports
                .iter_mut()
                .filter(|p| p.key == "item:gear")
                .for_each(|p| p.rate = 16.0)),
            "more than a belt carries"
        );
        // Taking away any one belt leaves something without its items, or an outlet dry.
        let at_end = |e: &Ent| good.ports.iter().any(|p| (p.x, p.y) == (e.x, e.y));
        for i in (0..good.ents.len()).filter(|&i| matches!(good.ents[i].kind, Kind::Under(_)) || at_end(&good.ents[i]))
        {
            assert!(broken(&|l| l.ents[i].kind = Kind::Pole), "belt {i} missing");
        }
    }

    #[test]
    fn rejects_a_stacked_outlet_with_one_inserter_that_does_not_stack() {
        let mut req = request();
        req.stacker = Some(Arm {
            name: "stacker".into(),
            rate: 2.16,
        });
        for st in &mut req.stages {
            st.crafts *= 5.0;
            st.inputs.iter_mut().chain(&mut st.outputs).for_each(|f| f.stack = 4);
        }
        req.targets[0].rate *= 5.0;
        let mut l = crate::solve(&req).unwrap();
        assert_eq!(check(&req, &l), Ok(()));
        assert!(l.ports.iter().any(|p| p.role == Role::Out && p.stack == 4));
        let machine_at = |x: i32, y: i32| {
            let inside = |e: &&Ent| x >= e.x && x < e.x + e.w && y >= e.y && y < e.y + e.h;
            l.ents
                .iter()
                .find(inside)
                .is_some_and(|e| matches!(e.kind, Kind::Machine { stage: 0 }))
        };
        let arm = l.ents.iter().position(|e| {
            let (dx, dy) = step(e.d);
            e.name == "stacker" && machine_at(e.x + dx, e.y + dy)
        });
        l.ents[arm.unwrap()].name = "fast".into();
        assert!(check(&req, &l).unwrap_err().contains("not stacked"));
    }
}
