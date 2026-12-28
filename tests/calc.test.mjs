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

// ---- byproducts: hand-made oil and uranium data with the game's recipe numbers ----
const oil = () => {
  const d = structuredClone(data);
  const add = (id, inn, out) => { d.recipes[id] = { n: id, t: 5, cats: ['crafting'], in: inn, out: out.map(o => [...o, 0]), p: 0, mp: 3, o: 100, en: 1, main: null }; };
  add('adv', [['fluid:water', 50], ['fluid:crude', 100]], [['fluid:heavy', 25], ['fluid:light', 45], ['fluid:gas', 55]]);
  add('basic', [['fluid:crude', 100]], [['fluid:gas', 45]]);
  add('crack-heavy', [['fluid:water', 30], ['fluid:heavy', 40]], [['fluid:light', 30]]);
  add('crack-light', [['fluid:water', 30], ['fluid:light', 30]], [['fluid:gas', 20]]);
  return d;
};
const cracking = { 'fluid:heavy': 'adv', 'fluid:light': 'crack-heavy', 'fluid:gas': 'crack-light' };
const rateIn = (list, key) => list.find(x => x.key === key)?.rate ?? 0;
const crafts = (r, id) => r.recipes.find(x => x.recipe === id)?.crafts ?? 0;

test('cracking uses every refinery output', () => {
  const r = C.solve(oil(), { targets: [{ key: 'fluid:gas', rate: 97.5 }], recipes: cracking });
  close(rateIn(r.raw, 'fluid:crude'), 100, 1e-6);   // 55 + (45 + 25 * 3/4) * 2/3 = 97.5 gas per 100 crude
  close(crafts(r, 'adv'), 1, 1e-6);
  close(crafts(r, 'crack-heavy'), 25 / 40, 1e-6);
  close(crafts(r, 'crack-light'), 63.75 / 30, 1e-6);
  assert.equal(r.byproducts.length, 0);
  const sums = {}; (function walk(n) { if (n.recipe) sums[n.recipe] = (sums[n.recipe] || 0) + n.crafts; n.children.forEach(walk); })(r.roots[0]);
  for (const id of ['adv', 'crack-heavy', 'crack-light']) close(sums[id], crafts(r, id), 1e-6);   // the tree adds up to the totals
  close(r.roots[0].reused, 55, 1e-6);
});
test('byproducts nothing needs stay surplus and are not cracked for no reason', () => {
  const r = C.solve(oil(), { targets: [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:gas', rate: 10 }], recipes: cracking });
  close(crafts(r, 'adv'), 1, 1e-6);
  assert.equal(crafts(r, 'crack-light'), 0);
  close(rateIn(r.byproducts, 'fluid:gas'), 45, 1e-6);
  close(rateIn(r.byproducts, 'fluid:light'), 45, 1e-6);
});
test('a recipe chosen for one product is not overrun to replace another chosen recipe', () => {
  const r = C.solve(oil(), { targets: [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:gas', rate: 100 }], recipes: { 'fluid:heavy': 'adv', 'fluid:gas': 'basic' } });
  close(crafts(r, 'adv'), 1, 1e-6);
  close(crafts(r, 'basic'), 1, 1e-6);
});
test('self-feeding recipes use their net output; ones that make nothing need supply', () => {
  const d = structuredClone(data);
  d.recipes.kov = { n: 'kov', t: 60, cats: ['crafting'], in: [['item:u235', 40], ['item:u238', 5]], out: [['item:u235', 41, 0], ['item:u238', 2, 0]], p: 0, mp: 3, o: 100, en: 1, main: 'item:u235' };
  d.recipes.rod = { n: 'rod', t: 1, cats: ['crafting'], in: [['item:u235', 100]], out: [['item:rod', 1, 0]], p: 0, mp: 3, o: 101, en: 1, main: 'item:rod' };
  const r = C.solve(d, { targets: [{ key: 'item:u235', rate: 1 }], raw: { 'item:u238': true } });
  close(crafts(r, 'kov'), 1, 1e-6);
  close(rateIn(r.raw, 'item:u238'), 3, 1e-6);
  assert.equal(rateIn(r.raw, 'item:u235'), 0);
  d.recipes.kov.out[0][1] = 40;
  const s = C.solve(d, { targets: [{ key: 'item:u235', rate: 1 }], raw: { 'item:u238': true } });
  close(rateIn(s.raw, 'item:u235'), 1, 1e-6);
  assert.ok(s.roots[0].unmade);
  const u = C.solve(d, { targets: [{ key: 'item:rod', rate: 1 }], raw: { 'item:u238': true } });
  close(crafts(u, 'rod'), 1, 1e-6);   // the shortage lands on the loop, not on the finished item
  close(rateIn(u.raw, 'item:u235'), 100, 1e-6);
});
test('the tree agrees with the totals for shared recipes, returned ingredients and supplied items', () => {
  const both = C.solve(oil(), { targets: [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:light', rate: 45 }], recipes: { 'fluid:heavy': 'adv', 'fluid:light': 'adv' } });
  close(both.roots[0].crafts + both.roots[1].crafts, crafts(both, 'adv'), 1e-6);
  const d = structuredClone(data);
  d.recipes.kov = { n: 'kov', t: 60, cats: ['crafting'], in: [['item:u235', 40], ['item:u238', 5]], out: [['item:u235', 41, 0], ['item:u238', 2, 0]], p: 0, mp: 3, o: 100, en: 1, main: 'item:u235' };
  const k = C.solve(d, { targets: [{ key: 'item:u235', rate: 1 }], raw: { 'item:u238': true } });
  close(k.roots[0].children.find(c => c.key === 'item:u238').rate, 3, 1e-6);
  const s = C.solve(oil(), { targets: [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:gas', rate: 97.5 }], recipes: cracking, raw: { 'fluid:light': true } });
  const light = s.roots[1].children.find(c => c.key === 'fluid:light');
  close(light.reused, 45, 1e-6);
  close(light.rate - light.reused, rateIn(s.raw, 'fluid:light'), 1e-6);
});
test('surplus is cracked only as far as needed, before more oil is refined', () => {
  const r = C.solve(oil(), { targets: [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:gas', rate: 64 }], recipes: { ...cracking, 'fluid:light': 'adv' } });
  close(crafts(r, 'adv'), 1, 1e-6);
  close(crafts(r, 'crack-light'), 9 / 20, 1e-6);
  close(rateIn(r.byproducts, 'fluid:light'), 45 - 13.5, 1e-6);
});
test('the order of the outputs does not change the result', () => {
  const d = oil();
  d.recipes.liquefy = { n: 'liquefy', t: 5, cats: ['crafting'], in: [['item:coal', 10], ['fluid:heavy', 25]], out: [['fluid:heavy', 90, 0], ['fluid:light', 20, 0], ['fluid:gas', 10, 0]], p: 0, mp: 3, o: 101, en: 1, main: null };
  const targets = [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:light', rate: 35 }, { key: 'fluid:gas', rate: 15 }];
  for (const t of [targets, [...targets].reverse()]) {
    const r = C.solve(d, { targets: t, recipes: { 'fluid:heavy': 'adv', 'fluid:light': 'adv', 'fluid:gas': 'liquefy' } });
    close(crafts(r, 'adv'), 1, 1e-6);
    assert.equal(crafts(r, 'liquefy'), 0);
  }
  // Both ways run one recipe on 150 raw units: a tie.
  d.recipes.liquefy = { ...d.recipes.liquefy, in: [['item:coal', 10], ['fluid:heavy', 25], ['fluid:steam', 50]] };
  const tied = [{ key: 'fluid:heavy', rate: 25 }, { key: 'fluid:gas', rate: 25 }];
  const [a, b] = [tied, [...tied].reverse()].map(t => C.solve(d, { targets: t, recipes: { 'fluid:heavy': 'adv', 'fluid:gas': 'liquefy' } }));
  for (const id of ['adv', 'liquefy']) close(crafts(a, id), crafts(b, id), 1e-6);
});
