import test from 'node:test';
import assert from 'node:assert/strict';
import { Locale, parseCfg } from '../gen/locale.mjs';
import { buildModel, parseEnergy, fmtSI, expectedAmount, recipeCategories, evalFormula, techCost } from '../gen/model.mjs';
import { computeStats } from '../gen/stats.mjs';
import { rawFixture } from './helpers.mjs';

const L = new Locale();
L.add('base', parseCfg('[item-name]\niron-plate=Iron plate\n[technology-name]\nmining-productivity=Mining productivity\nautomation=Automation\n'));
const build = () => { const M = buildModel(rawFixture(), L); computeStats(M); return M; };

test('energy and formula helpers', () => {
  assert.equal(parseEnergy('375kW'), 375000);
  assert.equal(parseEnergy('1.5MJ'), 1.5e6);
  assert.equal(fmtSI(900000, 'W'), '900 kW');
  assert.equal(evalFormula('2^(L-1)*100', 3), 400);
  assert.equal(evalFormula('process.exit()', 1), null);
  assert.equal(expectedAmount({ amount_min: 2, amount_max: 4, probability: 0.5 }), 1.5);
  assert.equal(expectedAmount({ amount: 4, independent_probability: 0.25 }), 1);
  assert.equal(expectedAmount({ amount: 2, shared_probability: { min: 0.25, max: 1 } }), 1.5);
  assert.deepEqual(recipeCategories({ category: 'chemistry', additional_categories: ['organic'] }), ['chemistry', 'organic']);
  assert.deepEqual(recipeCategories({ categories: ['crafting', 'electromagnetics'] }), ['crafting', 'electromagnetics']);
});
test('items skip hidden, titles come from locale', () => {
  const M = build();
  assert.ok(!M.items.has('hidden-thing'));
  assert.equal(M.items.get('iron-plate').title, 'Iron plate');
  assert.equal(M.items.get('iron-gear-wheel').title, 'Iron gear wheel'); // titleized fallback
});
test('recipe relations: produced by, consumed by, machines, unlocked by', () => {
  const M = build();
  assert.deepEqual(M.items.get('iron-plate').recipes, ['iron-plate']);
  assert.deepEqual(M.items.get('iron-plate').usedIn, ['iron-gear-wheel']);
  assert.deepEqual(M.recipes.get('iron-plate').machines, ['electric-furnace']);
  assert.deepEqual(M.recipes.get('iron-gear-wheel').machines, ['assembling-machine-2']);
  assert.deepEqual(M.recipes.get('iron-gear-wheel').unlockedBy, ['automation']);
  assert.deepEqual(M.items.get('iron-gear-wheel').unlockedBy, ['automation']);
  assert.equal(M.items.get('iron-plate').startsEnabled, true);
});
test('entities are grouped by kind and get stats', () => {
  const M = build();
  const am = M.entities.get('assembling-machine-2');
  assert.equal(M.kinds.get('assembling-machines').entities[0], am);
  assert.equal(am.f.craftSpeed, 0.75); assert.equal(am.f.power, 150000); assert.deepEqual(am.f.size, [3, 3]); assert.equal(am.item, 'assembling-machine-2');
  assert.equal(M.entities.get('electric-mining-drill').f.area[0], 5);
  assert.ok(M.entities.get('iron-ore'), 'resources are entities too');
});
test('technologies: prerequisites, dependents, depth and level cost', () => {
  const M = build();
  const t = M.techs.get('mining-productivity-2');
  assert.equal(t.title, 'Mining productivity 2');
  assert.deepEqual(t.prerequisites, ['automation']);
  assert.deepEqual(M.techs.get('automation').dependents, ['mining-productivity-2']);
  assert.equal(t.depth, 1);
  assert.equal(techCost(t).count, 200); // 2^(2-1)*100
  assert.equal(techCost(t).seconds, 6000);
  assert.deepEqual(techCost(M.techs.get('automation')).total, [{ name: 'iron-plate', amount: 10 }]);
});
