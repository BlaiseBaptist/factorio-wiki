import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { ROOT, loadScript } from './helpers.mjs';

const C = loadScript('gen/calc.js'), B = loadScript('gen/blueprint.js');
const crate = path.join(ROOT, 'packages/blueprint');
execFileSync('cargo', ['build', '--release', '--quiet', '--target', 'wasm32-unknown-unknown', '--manifest-path', path.join(crate, 'Cargo.toml')], { stdio: 'inherit' });
const generate = await B.loadGenerator(fs.readFileSync(path.join(crate, 'target/wasm32-unknown-unknown/release/blueprint.wasm')));

const recipe = (n, cat, t, ins, out, o) => ({ n, cats: [cat], t, in: ins, out: [out], p: 0, o, en: 1, main: out[0] });
const belt = (name, rate, reach) => ({ n: name, belt: name, underground: name.replace('transport', 'underground'), splitter: name.replace('transport-belt', 'splitter'), rate, reach });
const machine = (n, s, cat, w = 0.1) => ({ n, s, slots: 2, w, cats: [cat], allowed: ['speed', 'quality'] });
const shape = (extra = {}) => ({ w: 3, h: 3, type: 'assembling-machine', electric: true, in: [], out: [], ...extra });
const data = {
  items: Object.fromEntries(['item:ore', 'item:plate', 'item:gear', 'item:coal', 'item:plastic', 'fluid:gas'].map(k => [k, { n: k.split(':')[1] }])),
  recipes: {
    plate: recipe('plate', 'smelting', 3.2, [['item:ore', 1]], ['item:plate', 1, 0], 1),
    gear: recipe('gear', 'crafting', 0.5, [['item:plate', 2]], ['item:gear', 1, 0], 2),
    plastic: recipe('plastic', 'chemistry', 1, [['item:coal', 1], ['fluid:gas', 20]], ['item:plastic', 2, 0], 3),
  },
  machines: { furnace: machine('furnace', 2, 'smelting'), stove: { ...machine('stove', 1, 'smelting', 90000), burner: 1 }, assembler: machine('assembler', 0.75, 'crafting'), chem: machine('chem', 1, 'chemistry') },
  modules: { quality: { n: 'quality', speed: 0, prod: 0, cons: 0, qual: 0.01 } },
  quality: [{ id: 'normal', level: 0 }],
  bp: {
    belts: [belt('transport-belt', 15, 5), belt('fast-transport-belt', 30, 7)],
    near: [{ name: 'inserter', rate: 0.75 }, { name: 'fast-inserter', rate: 2.1 }], far: [{ name: 'long-handed-inserter', rate: 1.05 }],
    pole: { name: 'medium-electric-pole', supply: 3, wire: 9 }, pipeReach: 10, pipeExtent: 280, where: {}, boxes: {}, parts: {}, spoils: [],
    machines: {
      furnace: shape({ type: 'furnace' }), stove: shape({ type: 'furnace', electric: false, fuel: { key: 'item:coal', value: 4e6 } }), assembler: shape(),
      chem: shape({ in: [{ x: 0, y: 0, d: 0 }, { x: 2, y: 0, d: 0 }], out: [{ x: 0, y: 2, d: 2 }, { x: 2, y: 2, d: 2 }] }),
    },
  },
};
const ask = (key, rate, more = {}) => B.buildRequests(C, data, { targets: [{ key, rate }], ...more }, [2, 1, 28], 60);
const make = (...a) => { const q = ask(...a); assert.equal(q.why, undefined); return { ...B.firstAnswer(generate, q.requests), notes: q.notes }; };
const decode = s => { assert.equal(s[0], '0'); return JSON.parse(zlib.inflateSync(Buffer.from(s.slice(1), 'base64'))).blueprint; };
const total = (a, role, key) => a.ports.filter(p => p.role === role && p.key === key).reduce((n, p) => n + p.rate, 0);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, b), `${a} != ${b}`);

for (const rate of [1, 12, 40]) test(`one blueprint makes all ${rate} gears/s and takes exactly what that needs`, () => {
  const a = make('item:gear', rate);
  assert.equal(a.why, undefined);
  close(total(a, 'out', 'item:gear'), rate);
  close(total(a, 'in', 'item:ore'), 2 * rate);
  const bp = decode(a.blueprint);
  assert.equal(bp.item, 'blueprint');
  assert.equal(bp.version, 2 * 2 ** 48 + 1 * 2 ** 32 + 28 * 2 ** 16);
  assert.equal(bp.entities.length, a.ents.length);
  const machines = n => bp.entities.filter(e => e.name === n);
  assert.ok(machines('assembler').length * 0.75 / 0.5 >= rate);
  assert.ok(machines('furnace').length * 2 / 3.2 >= 2 * rate);
  assert.ok(machines('assembler').every(e => e.recipe === 'gear'));
  assert.ok(machines('furnace').every(e => !e.recipe), 'furnaces pick their own recipe');
  // No belt is asked to carry more than it can.
  for (const p of a.ports) assert.ok(p.rate <= 30 + 1e-9, `${p.rate}/s on one belt`);
});

test('fluids come in through a pipe', () => {
  const a = make('item:plastic', 4);
  assert.equal(a.why, undefined);
  close(total(a, 'in', 'fluid:gas'), 40);
  close(total(a, 'in', 'item:coal'), 2);
  assert.ok(a.ents.some(([n]) => n.startsWith('pipe')));
});

test('a long row of fluid machines is folded so no pipeline outgrows the game limit', () => {
  const a = make('item:plastic', 250);
  assert.equal(a.why, undefined);
  close(total(a, 'out', 'item:plastic'), 250);
  assert.ok(a.w <= 400, `${a.w} tiles wide`);
});

test('supplied items are inlets, burners get fuel and the belt choice is kept', () => {
  const a = make('item:gear', 1, { raw: { 'item:plate': true } });
  close(total(a, 'in', 'item:plate'), 2);
  assert.ok(!a.ents.some(([n]) => n === 'furnace'));
  const b = make('item:plate', 2, { machines: { smelting: 'stove' } });
  close(total(b, 'in', 'item:coal'), 2 * 3.2 * 90000 / 4e6);
  assert.match(b.notes.join(), /stove burns coal/);
  const c = make('item:gear', 1, { belt: 1 });
  assert.equal(c.belt, 'fast-transport-belt');
  assert.ok(!c.ents.some(([n]) => n === 'transport-belt'));
});

const stacking = () => { const d = structuredClone(data); d.bp.stacker = { name: 'stack-inserter', rate: 2.16, max: 4, research: [] }; d.bp.small = {}; return d; };
const stackAsk = (d, key, rate, more = {}) => B.firstAnswer(generate, B.buildRequests(C, d, { targets: [{ key, rate }], ...more }, [2, 1, 28], 60).requests);

test('stacked belts carry several times as much, so fewer of them are needed', () => {
  const d = stacking(), solid = a => a.ports.filter(p => p.key.startsWith('item:'));
  const a = stackAsk(d, 'item:gear', 20, { belt: 0 }), flat = stackAsk(d, 'item:gear', 20, { belt: 0, stack: 1 });
  for (const x of [a, flat]) {
    assert.equal(x.why, undefined);
    close(total(x, 'out', 'item:gear'), 20);
    close(total(x, 'in', 'item:ore'), 40);
    for (const p of x.ports) assert.ok(p.rate <= 15 * p.stack + 1e-9, `${p.rate}/s stacked ${p.stack} high`);
  }
  assert.ok(solid(a).length < solid(flat).length, `${solid(a).length} belts, ${solid(flat).length} without stacking`);
  assert.equal(a.ports.find(p => p.role === 'out').stack, 4);
  assert.equal(a.ports.find(p => p.role === 'in').stack, 3, 'an inlet asks for no more stacking than it needs');
  const arms = x => decode(x.blueprint).entities.filter(e => e.name === 'stack-inserter');
  assert.ok(arms(a).length && arms(a).every(e => e.override_stack_size === 4));
  assert.equal(arms(flat).length, 0);
  assert.ok(flat.ports.every(p => p.stack === 1));
  // Automatic picks the slowest belt that is enough once stacked.
  assert.equal(stackAsk(d, 'item:gear', 20).belt, 'transport-belt');
  assert.equal(stackAsk(d, 'item:gear', 12, { stack: 1 }).belt, 'fast-transport-belt');
});

test('port labels match the belts: outlets as their inserters fill them, inlets never above the limit', () => {
  const d = stacking();
  // Few, fast machines: stack inserters save inserters here, though the belt would carry the rate without them.
  d.machines.assembler.s = 6;
  const a = stackAsk(d, 'item:gear', 5, { belt: 0, raw: { 'item:plate': true } });
  assert.ok(decode(a.blueprint).entities.some(e => e.name === 'stack-inserter'));
  assert.equal(a.ports.find(p => p.role === 'out').stack, 4);
  const b = stackAsk(d, 'item:gear', 30.00000002, { belt: 0, raw: { 'item:plate': true } });
  assert.ok(b.ports.every(p => p.stack <= 4));
});

test('stacking stops at the chosen height and at what an item allows', () => {
  const d = stacking(), two = stackAsk(d, 'item:gear', 12, { belt: 0, stack: 2 });
  assert.ok(decode(two.blueprint).entities.filter(e => e.name === 'stack-inserter').every(e => e.override_stack_size === 2));
  assert.ok(two.ports.every(p => p.stack <= 2) && two.ports.some(p => p.stack === 2));
  d.bp.small['item:gear'] = 1;
  const a = stackAsk(d, 'item:gear', 20, { belt: 0 }), outs = a.ports.filter(p => p.role === 'out');
  assert.equal(a.why, undefined);
  assert.ok(outs.length > 1 && outs.every(p => p.stack === 1 && p.rate <= 15));
});

test('byproducts leave through spare outlets instead of standing in for a recipe', () => {
  const d = structuredClone(data);
  d.items['item:mix'] = { n: 'mix' }; d.items['item:scrap'] = { n: 'scrap' };
  d.recipes.gear.out.push(['item:scrap', 1, 0]);
  d.recipes.scrap = recipe('scrap', 'crafting', 1, [['item:ore', 1]], ['item:scrap', 1, 0], 4);
  d.recipes.mix = recipe('mix', 'crafting', 1, [['item:gear', 1], ['item:scrap', 2]], ['item:mix', 1, 0], 5);
  assert.ok(C.solve(d, { targets: [{ key: 'item:mix', rate: 1 }] }).roots[0].children.some(c => c.reused > 0), 'the calculator reuses it');
  const q = B.buildRequests(C, d, { targets: [{ key: 'item:mix', rate: 1 }] }, [2, 1, 28], 60), a = B.firstAnswer(generate, q.requests);
  assert.equal(a.why, undefined);
  close(total(a, 'out', 'item:mix'), 1);
  close(total(a, 'in', 'item:ore'), 4);
  close(total(a, 'by', 'item:scrap'), 1);
  assert.match(q.notes.join(), /does not feed spare products back in/);
});

test('a recipe that uses its own product nets the asked rate, and one that gains nothing is refused', () => {
  const d = structuredClone(data);
  d.recipes.gear.in.push(['item:gear', 3]); d.recipes.gear.out[0][1] = 4;
  const run = () => B.buildRequests(C, d, { targets: [{ key: 'item:gear', rate: 1 }] }, [2, 1, 28], 60);
  const q = run(), a = B.firstAnswer(generate, q.requests);
  assert.equal(a.why, undefined);
  close(total(a, 'out', 'item:gear') - total(a, 'in', 'item:gear'), 1);
  assert.match(q.notes.join(), /send 180\/min of the gear that comes out back to its inlet/);
  d.recipes.gear.out[0][1] = 3;
  assert.match(run().why, /uses as much gear as it makes/);
});

test('setups that do not fit one working blueprint are refused with a reason', () => {
  assert.match(ask('item:gear', 1, { beacons: { count: 2, module: 'speed' } }).why, /beacons/);
  assert.match(ask('item:gear', 1, { module: 'quality' }).why, /quality/);
  assert.match(ask('item:ore', 1).why, /not crafted here/);
  assert.match(ask('item:gear', 1, { targets: [{ key: 'item:gear', rate: 1 }, { key: 'item:ore', rate: 1 }] }).why, /ore is not crafted here/);
  const d = structuredClone(data);
  d.bp.where = { 'recipe:gear': ['gleba'], 'machine:furnace': ['nauvis', 'gleba'] };
  const on = () => B.buildRequests(C, d, { targets: [{ key: 'item:gear', rate: 1 }] }, [2, 1, 28], 60).why;
  assert.equal(on(), undefined);
  d.bp.where['machine:furnace'] = ['nauvis'];
  assert.match(on(), /no planet can make all of this together; tick “supplied” for plate/);
  assert.match(B.buildRequests(C, d, { targets: ['item:gear', 'item:plate'].map(key => ({ key, rate: 1 })) }, [2, 1, 28], 60).why, /remove plate from the outputs/);
  assert.match(B.buildRequests(C, d, { targets: [{ key: 'item:gear', rate: 1 }, { key: 'item:plate', rate: 0 }] }, [2, 1, 28], 60).why, /tick “supplied” for plate/);
  const count = a => a.ents.filter(e => e[7] != null).length;
  for (const rate of [890, 925, 937.5]) { const a = B.firstAnswer(generate, ask('item:plate', rate).requests); assert.ok(a.why ? /more than one blueprint/.test(a.why) : count(a) <= 1500); }
  assert.match(B.firstAnswer(generate, ask('item:gear', 5000).requests).why, /machines, more than one blueprint can hold/);
  assert.match(generate({}).why, /bad request/);
});
