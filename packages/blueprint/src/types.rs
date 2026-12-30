//! The request the calculator sends and the blueprint it gets back. Rates are per second.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Compass directions; y grows downward, as in the game.
pub const N: u8 = 0;
pub const E: u8 = 1;
pub const S: u8 = 2;
pub const W: u8 = 3;

pub fn step(d: u8) -> (i32, i32) {
    [(0, -1), (1, 0), (0, 1), (-1, 0)][d as usize]
}

pub fn opp(d: u8) -> u8 {
    (d + 2) % 4
}

#[derive(Deserialize, Clone, Debug)]
pub struct Request {
    /// Game version (major, minor, patch) written into the blueprint.
    pub version: [u64; 3],
    pub label: String,
    #[serde(default)]
    pub description: String,
    /// Item or fluid keys (`item:x`) shown as the blueprint's icons.
    #[serde(default)]
    pub icons: Vec<String>,
    pub belt: BeltTier,
    /// Inserters reaching the near belt, slowest first, and the far belt.
    pub near: Vec<Arm>,
    pub far: Vec<Arm>,
    /// The inserter that stacks items on belts; absent when nothing is stacked. Its `rate` is in swings.
    #[serde(default)]
    pub stacker: Option<Arm>,
    pub pole: Pole,
    /// Tiles from one end of a pipe-to-ground pair to the other.
    pub pipe_reach: i32,
    /// Longest side of the area one connected pipeline may span.
    pub pipe_extent: i32,
    pub machines: BTreeMap<String, Machine>,
    pub stages: Vec<Stage>,
    pub targets: Vec<Target>,
    /// Search effort: placement attempts per unit (0 picks the default).
    #[serde(default)]
    pub effort: u32,
}

#[derive(Deserialize, Clone, Debug)]
pub struct BeltTier {
    pub belt: String,
    pub underground: String,
    pub splitter: String,
    /// Items per second on a full belt (both lanes).
    pub rate: f64,
    /// Tiles from an underground entrance to its exit.
    pub reach: i32,
}

/// Inserters leave small gaps, so an output lane is not planned to its limit.
pub const FILL: f64 = 0.95;

impl BeltTier {
    /// Items per second inserters can put on one lane without stacking.
    pub fn lane(&self) -> f64 {
        self.rate / 2.0 * FILL
    }
}

impl Request {
    /// How high a flow can be stacked on a belt.
    pub fn height(&self, f: &Flow) -> u32 {
        if self.stacker.is_some() {
            f.stack.max(1)
        } else {
            1
        }
    }

    /// Whether a product made at this rate must leave stacked. A belt that is not stacked never holds more
    /// than one lane's worth, so it can also be squeezed onto one lane further on.
    pub fn stacked(&self, f: &Flow, rate: f64) -> bool {
        self.height(f) > 1 && rate > self.belt.lane() * (1.0 + 1e-9)
    }
}

#[derive(Deserialize, Clone, Debug)]
pub struct Arm {
    pub name: String,
    pub rate: f64,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Pole {
    pub name: String,
    /// Tiles from the pole to the farthest tile it powers.
    pub supply: i32,
    pub wire: f64,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Machine {
    pub w: i32,
    pub h: i32,
    #[serde(default)]
    pub electric: bool,
}

/// One recipe making one product for the rest of the chain.
#[derive(Deserialize, Clone, Debug)]
pub struct Stage {
    pub recipe: String,
    pub machine: String,
    /// Furnaces pick their recipe from what they are fed, so it is not written down.
    #[serde(default)]
    pub auto: bool,
    #[serde(default)]
    pub quality: Option<String>,
    #[serde(default)]
    pub module: Option<(String, u32)>,
    /// Crafts per second needed, and crafts per second of one machine.
    pub crafts: f64,
    pub speed: f64,
    pub inputs: Vec<Flow>,
    /// The first output is the product; the others are byproducts.
    pub outputs: Vec<Flow>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Flow {
    pub key: String,
    /// Amount per craft.
    pub amount: f64,
    /// Stage that makes this input; absent when it comes from outside.
    #[serde(default)]
    pub from: Option<usize>,
    /// Fluid connections of the unrotated machine for this flow.
    #[serde(default)]
    pub ports: Vec<Conn>,
    /// How many of this item fit in one place on a belt.
    #[serde(default)]
    pub stack: u32,
}

impl Flow {
    pub fn fluid(&self) -> bool {
        self.key.starts_with("fluid:")
    }
}

/// A fluid connection: the machine cell it sits in and the side it opens to.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Conn {
    pub x: i32,
    pub y: i32,
    pub d: u8,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Target {
    pub stage: usize,
    pub rate: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub enum Kind {
    Machine {
        stage: usize,
    },
    Inserter {
        filter: Option<String>,
        /// Hand size to set, for inserters that stack.
        hand: Option<u32>,
    },
    Belt,
    /// `true` for the entrance.
    Under(bool),
    /// Output priority: `Some(true)` for right, `Some(false)` for left.
    Splitter(Option<bool>),
    Pipe,
    PipeUnder,
    Pole,
}

/// A placed entity; `x`, `y` is its top-left tile.
/// `d` is the travel direction of belts, the pickup side of inserters and the open side of pipe ends.
#[derive(Serialize, Clone, Debug)]
pub struct Ent {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub d: u8,
    pub kind: Kind,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    In,
    Out,
    By,
}

#[derive(Serialize, Clone, Debug)]
pub struct Port {
    pub role: Role,
    pub key: String,
    pub rate: f64,
    /// For an inlet, how high items must be stacked for the belt to carry the rate; for an outlet, how
    /// high they come out.
    pub stack: u32,
    pub x: i32,
    pub y: i32,
    /// Side of the blueprint the port opens to.
    pub side: u8,
}

pub struct Layout {
    pub w: i32,
    pub h: i32,
    pub ents: Vec<Ent>,
    pub ports: Vec<Port>,
    pub wires: Vec<(usize, usize)>,
}
