//! Writes a layout as a Factorio blueprint string.

use crate::types::*;
use serde_json::{json, Map, Value};
use std::io::Write;

const COPPER: u8 = 5;
const MODULE_INVENTORY: u8 = 4;

pub fn blueprint(req: &Request, l: &Layout) -> Value {
    let mut entities = Vec::new();
    for (i, e) in l.ents.iter().enumerate() {
        let mut o = Map::new();
        o.insert("entity_number".into(), json!(i + 1));
        o.insert("name".into(), json!(e.name));
        o.insert(
            "position".into(),
            json!({ "x": e.x as f64 + e.w as f64 / 2.0, "y": e.y as f64 + e.h as f64 / 2.0 }),
        );
        if e.d != N && e.kind != Kind::Pipe {
            o.insert("direction".into(), json!(e.d * 4));
        }
        match &e.kind {
            Kind::Machine { stage } => {
                let st = &req.stages[*stage];
                if !st.auto {
                    o.insert("recipe".into(), json!(st.recipe));
                    o.insert("recipe_quality".into(), json!("normal"));
                }
                if let Some(q) = &st.quality {
                    o.insert("quality".into(), json!(q));
                }
                if let Some((name, n)) = &st.module {
                    let slots: Vec<Value> = (0..*n)
                        .map(|s| json!({ "inventory": MODULE_INVENTORY, "stack": s }))
                        .collect();
                    o.insert(
                        "items".into(),
                        json!([{ "id": { "name": name }, "items": { "in_inventory": slots } }]),
                    );
                }
            }
            Kind::Inserter { filter, hand } => {
                if let Some(f) = filter {
                    o.insert("use_filters".into(), json!(true));
                    o.insert(
                        "filters".into(),
                        json!([{ "index": 1, "name": f, "quality": "normal", "comparator": "=" }]),
                    );
                }
                if let Some(n) = hand {
                    o.insert("override_stack_size".into(), json!(n));
                }
            }
            Kind::Under(enter) => {
                o.insert("type".into(), json!(if *enter { "input" } else { "output" }));
            }
            Kind::Splitter(Some(right)) => {
                o.insert("output_priority".into(), json!(if *right { "right" } else { "left" }));
            }
            _ => {}
        }
        entities.push(Value::Object(o));
    }
    let icons: Vec<Value> = req
        .icons
        .iter()
        .take(4)
        .enumerate()
        .map(|(i, k)| match k.strip_prefix("fluid:") {
            Some(f) => json!({ "signal": { "type": "fluid", "name": f }, "index": i + 1 }),
            None => json!({ "signal": { "name": k.trim_start_matches("item:") }, "index": i + 1 }),
        })
        .collect();
    let wires: Vec<Value> = l
        .wires
        .iter()
        .map(|&(a, b)| json!([a + 1, COPPER, b + 1, COPPER]))
        .collect();
    let [major, minor, patch] = req.version;
    json!({ "blueprint": {
        "icons": icons,
        "entities": entities,
        "wires": wires,
        "item": "blueprint",
        "label": req.label,
        "description": req.description,
        "version": (major << 48) | (minor << 32) | (patch << 16),
    } })
}

pub fn encode(v: &Value) -> String {
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
    z.write_all(v.to_string().as_bytes()).expect("writing to memory");
    format!("0{}", base64(&z.finish().expect("writing to memory")))
}

fn base64(bytes: &[u8]) -> String {
    const SET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len() * 4 / 3 + 4);
    for c in bytes.chunks(3) {
        let v = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() {
                SET[(v >> (18 - 6 * i)) as usize & 63] as char
            } else {
                '='
            });
        }
    }
    out
}
