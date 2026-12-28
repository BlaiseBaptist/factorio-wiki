import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** A tiny hand-made data.raw so tests run without the 100 MB vendor dump. */
export const rawFixture = () => ({
  item: {
    'iron-ore': { type: 'item', name: 'iron-ore', stack_size: 50, subgroup: 'raw-resource' },
    'iron-plate': { type: 'item', name: 'iron-plate', stack_size: 100, subgroup: 'raw-material' },
    'iron-gear-wheel': { type: 'item', name: 'iron-gear-wheel', stack_size: 100, subgroup: 'intermediate-product' },
    'assembling-machine-2': { type: 'item', name: 'assembling-machine-2', stack_size: 50, place_result: 'assembling-machine-2', subgroup: 'production-machine' },
    'electric-furnace': { type: 'item', name: 'electric-furnace', stack_size: 50, place_result: 'electric-furnace' },
    'electric-mining-drill': { type: 'item', name: 'electric-mining-drill', stack_size: 50, place_result: 'electric-mining-drill' },
    'hidden-thing': { type: 'item', name: 'hidden-thing', stack_size: 1, hidden: true },
  },
  recipe: {
    'iron-plate': { type: 'recipe', name: 'iron-plate', categories: ['smelting'], energy_required: 3.2, ingredients: [{ type: 'item', name: 'iron-ore', amount: 1 }], results: [{ type: 'item', name: 'iron-plate', amount: 1 }], allow_productivity: true },
    'iron-gear-wheel': { type: 'recipe', name: 'iron-gear-wheel', ingredients: [{ type: 'item', name: 'iron-plate', amount: 2 }], results: [{ type: 'item', name: 'iron-gear-wheel', amount: 1 }], energy_required: 0.5, enabled: false, allow_productivity: true },
  },
  'assembling-machine': { 'assembling-machine-2': { type: 'assembling-machine', name: 'assembling-machine-2', crafting_categories: ['crafting'], crafting_speed: 0.75, energy_usage: '150kW', module_slots: 2, energy_source: { type: 'electric' }, allowed_effects: ['speed', 'consumption', 'productivity', 'pollution', 'quality'], collision_box: [[-1.2, -1.2], [1.2, 1.2]] } },
  furnace: { 'electric-furnace': { type: 'furnace', name: 'electric-furnace', crafting_categories: ['smelting'], crafting_speed: 2, energy_usage: '180kW', module_slots: 2, energy_source: { type: 'electric' }, collision_box: [[-1.2, -1.2], [1.2, 1.2]] } },
  'mining-drill': { 'electric-mining-drill': { type: 'mining-drill', name: 'electric-mining-drill', mining_speed: 0.5, resource_categories: ['basic-solid'], energy_usage: '90kW', resource_searching_radius: 2.49, energy_source: { type: 'electric' } } },
  resource: { 'iron-ore': { type: 'resource', name: 'iron-ore', category: 'basic-solid', minable: { mining_time: 1, result: 'iron-ore' } } },
  technology: {
    automation: { type: 'technology', name: 'automation', effects: [{ type: 'unlock-recipe', recipe: 'iron-gear-wheel' }], prerequisites: [], unit: { count: 10, ingredients: [['iron-plate', 1]], time: 10 } },
    'mining-productivity-2': { type: 'technology', name: 'mining-productivity-2', prerequisites: ['automation'], effects: [], unit: { count_formula: '2^(L-1)*100', ingredients: [['iron-plate', 1]], time: 30 } },
  },
  fluid: {}, 'recipe-category': { crafting: {}, smelting: {} }, 'item-group': {}, 'item-subgroup': {}, 'surface-property': {}, planet: {}, 'space-connection': {}, quality: {}, 'asteroid-chunk': {}, asteroid: {},
});
/** Runs a browser script that also exports for node. */
export function loadScript(file) {
  const ctx = { module: { exports: {} }, TextEncoder, TextDecoder, WebAssembly }; ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx);
  return ctx.module.exports;
}
export const loadCalc = () => loadScript('gen/calc.js');
