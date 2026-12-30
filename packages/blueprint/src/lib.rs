//! Lays out a whole production chain as one Factorio blueprint that meets the requested rates.
//!
//! 1. [`units`] splits each recipe into units whose product fits on one belt.
//! 2. [`block`] builds each unit as one or two rows of machines with belts and pipes alongside.
//! 3. [`place`] arranges the blocks on both sides of a channel.
//! 4. [`route`] runs belts and pipes through the channel; [`assemble`] draws everything.
//! 5. [`check`] verifies the result from its entities alone, and [`encode`] writes the string.
//!
//! The search is a heuristic: it aims for a small working layout, not the smallest one.

pub mod assemble;
pub mod block;
pub mod check;
pub mod encode;
pub mod place;
pub mod route;
pub mod types;
pub mod units;
mod wasm;

use serde_json::{json, Value};
use std::collections::BTreeMap;
use types::*;

/// Beyond this many machines a blueprint is unwieldy and slow to search for.
pub const MAX_MACHINES: usize = 1500;

fn too_big(machines: f64) -> Result<(), String> {
    if machines <= MAX_MACHINES as f64 {
        return Ok(());
    }
    Err(format!(
        "it needs about {machines} machines, more than one blueprint can hold ({MAX_MACHINES})"
    ))
}

pub fn solve(req: &Request) -> Result<Layout, String> {
    for st in &req.stages {
        let m = req
            .machines
            .get(&st.machine)
            .ok_or_else(|| format!("unknown machine {}", st.machine))?;
        let sane = st.crafts.is_finite() && st.crafts >= 0.0 && st.speed.is_finite() && st.speed > 0.0;
        if !sane || st.outputs.is_empty() || m.w < 1 || m.h < 1 {
            return Err(format!("{} has no usable recipe data", st.recipe));
        }
        if st
            .inputs
            .iter()
            .chain(&st.outputs)
            .any(|f| f.fluid() && f.ports.is_empty())
        {
            return Err(format!("{} has no fluid connection for one of its fluids", st.machine));
        }
    }
    let machines: f64 = req.stages.iter().map(|s| (s.crafts / s.speed).ceil()).sum();
    too_big(machines)?;
    let yields: Vec<units::Yield> = (0..req.stages.len())
        .map(|s| {
            // `plan` refuses a stage with too many ingredients, so its yield does not matter.
            units::lane_pairs(&req.stages[s]).map_or(units::Yield::default(), |p| block::yields(req, s, &p))
        })
        .collect();
    let first = arrange(req, &yields, f64::INFINITY);
    // Long rows leave gaps beside short ones and can outgrow a pipeline, so then try shorter rows.
    let row = match &first {
        Ok(l) if l.w <= l.h * 3 / 2 => return first,
        Ok(l) => ((l.w * l.h) as f64).sqrt(),
        Err(_) => 100.0,
    };
    match (first, arrange(req, &yields, row)) {
        (Ok(a), Ok(b)) => Ok(if b.w * b.h < a.w * a.h { b } else { a }),
        (Err(_), Ok(b)) => Ok(b),
        (first, _) => first,
    }
}

fn arrange(req: &Request, yields: &[units::Yield], row: f64) -> Result<Layout, String> {
    let plan = units::plan(req, yields, row)?;
    if plan.units.is_empty() {
        return Err("there is nothing to build".into());
    }
    let mut cache: BTreeMap<(usize, u64), usize> = BTreeMap::new();
    let mut choices: Vec<Vec<block::Choice>> = Vec::new();
    for (i, u) in plan.units.iter().enumerate() {
        let key = (u.stage, u.crafts.to_bits());
        let made = match cache.get(&key) {
            Some(&j) => choices[j]
                .iter()
                .map(|c| block::Choice {
                    right: c.right.clone(),
                    left: c.left.clone(),
                })
                .collect(),
            None => block::choices(req, u.stage, u.crafts, &plan.pairs[u.stage], 8),
        };
        if made.is_empty() {
            return Err(format!(
                "no row of machines fits the belts and pipes {} needs",
                req.stages[u.stage].recipe
            ));
        }
        cache.insert(key, i);
        choices.push(made);
    }

    let n = plan.units.len();
    let effort = if req.effort == 0 { 2500 } else { req.effort as usize };
    let steps = (effort * n).clamp(200, 60_000);
    let runs = if n == 1 { 1 } else { 6 };
    let mut best: Option<Layout> = None;
    let mut fault = String::new();
    let spots = place::place(&plan, &choices, runs, steps);
    for p in spots {
        let area = |ch: i32| (p.left_w + p.right_w + ch) * p.h;
        let least = if p.channel == 0 { 0 } else { (p.channel * 2 / 3).max(1) };
        for ch in least..=if p.channel == 0 { 0 } else { p.channel * 2 + 8 } {
            if best.as_ref().is_some_and(|b| area(ch) >= b.w * b.h) {
                break;
            }
            if let Some(l) = assemble::finish(req, &plan, &choices, &p, ch, 45) {
                match check::check(req, &l) {
                    Ok(()) => {
                        best = Some(l);
                        break;
                    }
                    Err(e) => {
                        fault = e;
                        if fault == check::TOO_LONG {
                            break;
                        }
                    }
                }
            }
        }
    }
    let best = best.ok_or_else(|| match fault.as_str() {
        "" => "the belts and pipes between the machines could not be routed".into(),
        f => format!("no layout passed the final check ({f})"),
    })?;
    // Splitting into units and rows adds machines to the estimate.
    too_big(
        best.ents
            .iter()
            .filter(|e| matches!(e.kind, Kind::Machine { .. }))
            .count() as f64,
    )?;
    Ok(best)
}

/// The JSON answer for the page: the blueprint string, what to draw and where everything enters and leaves.
pub fn answer(input: &str) -> Value {
    let req: Request = match serde_json::from_str(input) {
        Ok(r) => r,
        Err(e) => return json!({ "why": format!("bad request: {e}") }),
    };
    match solve(&req) {
        Err(why) => json!({ "why": why }),
        Ok(l) => {
            let ents: Vec<Value> = l
                .ents
                .iter()
                .map(|e| {
                    let enter = matches!(e.kind, Kind::Under(true)) as u8;
                    let stage = if let Kind::Machine { stage } = e.kind {
                        Some(stage)
                    } else {
                        None
                    };
                    json!([e.name, e.x, e.y, e.w, e.h, e.d, enter, stage])
                })
                .collect();
            json!({
                "blueprint": encode::encode(&encode::blueprint(&req, &l)),
                "w": l.w, "h": l.h, "ents": ents, "ports": l.ports, "wires": l.wires,
            })
        }
    }
}
