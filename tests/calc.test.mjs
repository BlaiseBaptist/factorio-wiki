import test from 'node:test';
import assert from 'node:assert/strict';
import { Locale } from '../gen/locale.mjs';
import { buildModel } from '../gen/model.mjs';
import { computeStats } from '../gen/stats.mjs';
import { buildCalcData } from '../gen/calcdata.mjs';
import { rawFixture, loadCalc } from './helpers.mjs';

const M = buildModel(rawFixture(), new Locale()); computeStats(M);
const data = buildCalcData(M);
const C = loadCalc();
const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const gear = 'item:iron-gear-wheel';

test('default recipe, machine and raw detection', () => {
  assert.equal(C.defaultRecipe(data, gear), 'iron-gear-wheel');
  assert.equal(C.machineFor(data, 'iron-gear-wheel'), 'assembling-machine-2');
  assert.equal(C.machineFor(data, 'iron-plate'), 'electric-furnace');
  assert.ok(C.isRawDefault(data, 'item:iron-ore'));
  assert.ok(!C.isRawDefault(data, gear));
});
test('machine counts and raw inputs for 1 gear/s', () => {
  const r = C.solve(data, { targets: [{ key: gear, rate: 1 }] });
  const g = r.recipes.find(x => x.recipe === 'iron-gear-wheel'), p = r.recipes.find(x => x.recipe === 'iron-plate');
  close(g.exact, 0.5 / 0.75);            // 0.5 s craft at speed 0.75
  close(p.exact, 2 * 3.2 / 2);           // 2 plates/s, 3.2 s at speed 2
  assert.equal(p.count, 4);
  close(r.raw[0].rate, 2);               // 2 ore/s
  close(r.raw[0].drills, 2 * 1 / 0.5);   // mining time 1, drill speed 0.5
  assert.equal(r.machineTotals['electric-furnace'], 4);
  close(r.power, 100000 + 576000 + 360000, 1);
});
test('productivity reduces inputs but not ingredient amounts per craft', () => {
  const d = structuredClone(data);
  d.modules = { 'prod': { n: 'prod', prod: 0.1, speed: -0.15, cons: 0.8, cat: 'productivity', tier: 1 } };
  const r = C.solve(d, { targets: [{ key: gear, rate: 1 }], module: 'prod' });
  const g = r.recipes.find(x => x.recipe === 'iron-gear-wheel');
  close(g.crafts, 1 / 1.2);              // two modules => +20% output
  assert.ok(g.exact > 0.5 / 0.75, 'speed penalty needs more machines per craft/s');
});
test('beacons use sqrt-like profile and quality scales speed', () => {
  const d = structuredClone(data);
  d.modules.s3 = { n: 's3', speed: 0.5, cons: 0.7, prod: 0, cat: 'speed', tier: 3 };
  d.beacon = { eff: 1.5, slots: 2, profile: [1, 0.7071, 0.5773, 0.5] };
  const base = C.effects(d, 'assembling-machine-2', d.recipes['iron-gear-wheel'], {});
  close(base.speed, 0.75);
  const b = C.effects(d, 'assembling-machine-2', d.recipes['iron-gear-wheel'], { beacons: { count: 4, module: 's3' } });
  close(b.speed, 0.75 * (1 + 4 * 0.5 * 1.5 * 2 * 0.5));   // 4 beacons * profile .5 * eff 1.5 * 2 slots * +50%
  const q = C.effects(d, 'assembling-machine-2', d.recipes['iron-gear-wheel'], { quality: 5 });
  close(q.speed, 0.75 * 2.5);
});
test('machine override, alternative recipe choice and loops do not blow up', () => {
  const d = structuredClone(data);
  d.recipes['gear-loop'] = { n: 'loop', t: 1, cats: ['crafting'], in: [[gear, 1]], out: [[gear, 2, 0]], p: 0, mp: 3, o: 99, en: 1, main: gear };
  const r = C.solve(d, { targets: [{ key: gear, rate: 1 }], recipes: { [gear]: 'gear-loop' } });
  assert.ok(JSON.stringify(r.roots).includes('"loop":true'));
  const o = C.solve(data, { targets: [{ key: gear, rate: 1 }], recipeMachine: { 'iron-plate': 'electric-furnace' } });
  assert.ok(o.recipes.length === 2);
});
