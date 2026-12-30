#!/usr/bin/env node
// Runs generated blueprints in the real game: node tests/blueprint-sim/run.mjs [all | item[,item…]@rate[:{options}] …]
// STACK is how high the simulated research stacks belts (1 to 4); blueprints are asked for the same.
// Needs ./build.sh first (the game in vendor/, the site and the generator) and docker (colima on a Mac).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, loadScript } from '../helpers.mjs';

const C = loadScript('gen/calc.js'), B = loadScript('gen/blueprint.js');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/site/calc-data.json')));
const generate = await B.loadGenerator(fs.readFileSync(path.join(ROOT, 'packages/blueprint/target/wasm32-unknown-unknown/release/blueprint.wasm')));
const version = fs.readFileSync(path.join(ROOT, 'vendor/VERSION'), 'utf8').trim().split('.').map(Number);
const { WARM = 36000, MEASURE = 7200, JOBS = 8, SHARE = 0.97, STACK = 4 } = process.env;

// A spread of chains, sizes, machines, modules and belts. The ones that hold a lot of fluid need WARM=216000 to settle.
const DEFAULT = [
  'iron-gear-wheel@1', 'electronic-circuit@1', 'electronic-circuit@10', 'advanced-circuit@1', 'processing-unit@0.5', 'steel-plate@2', 'iron-plate@30',
  'automation-science-pack@1', 'logistic-science-pack@1', 'military-science-pack@1', 'chemical-science-pack@1', 'production-science-pack@0.5', 'utility-science-pack@0.5',
  'plastic-bar@2', 'fluid:sulfuric-acid@50', 'battery@1', 'fluid:petroleum-gas@50', 'low-density-structure@0.5', 'rocket-fuel@0.5', 'flying-robot-frame@0.5',
  'uranium-238@1', 'electronic-circuit,iron-gear-wheel@1', 'supercapacitor@1', 'electromagnetic-science-pack@0.5', 'metallurgic-science-pack@0.5', 'cryogenic-science-pack@0.5', 'power-armor@0.05',
  'electronic-circuit@2:{"module":"productivity-module-3"}', 'electronic-circuit@3:{"module":"speed-module-3","quality":5}', 'steel-plate@1:{"machines":{"smelting":"stone-furnace"}}', 'iron-gear-wheel@20:{"belt":0}',
  // Spare products, and recipes that use their own product.
  'uranium-fuel-cell@0.2', 'superconductor@1',
  'fluid:petroleum-gas@20:{"recipes":{"fluid:petroleum-gas":"light-oil-cracking","fluid:light-oil":"heavy-oil-cracking","fluid:heavy-oil":"advanced-oil-processing"}}',
  'uranium-235@0.05:{"recipes":{"item:uranium-235":"kovarex-enrichment-process"},"raw":{"item:uranium-238":true}}',
];

let specs = process.argv.slice(2);
if (!specs.length) specs = DEFAULT;
if (specs[0] === 'all') specs = Object.keys(data.items).filter(k => C.recipesFor(data, k).length).map(k => `${k}@${specs[1] || 0.5}`);

/** What the chain has to make of each item, per second. */
const needs = q => { const o = {}; for (const s of q.stages) for (const f of s.outputs) { const n = f.key.split(':')[1]; o[n] = (o[n] || 0) + f.amount * s.crafts; } return o; };
const cases = [], refused = [];
for (const spec of specs) {
  const [, keys, rate, extra] = spec.match(/^([^@]+)@([\d.]+)(?::(.*))?$/);
  const targets = keys.split(',').map(k => ({ key: k.includes(':') ? k : `item:${k}`, rate: +rate }));
  const asked = B.buildRequests(C, data, { targets, stack: +STACK, ...(extra ? JSON.parse(extra) : {}) }, version, 60);
  const t0 = Date.now();
  const a = asked.why ? asked : B.firstAnswer(generate, asked.requests);
  if (a.why) { refused.push([spec, a.why]); continue; }
  const split = p => { const [t, n] = p.key.split(':'); return { ...p, fluid: t === 'fluid', name: n }; };
  const ports = a.ports.map(split).map(p => ({ ...p, meter: p.role === 'out' && (p.fluid || targets.length > 1) }));
  cases.push({ name: spec, bp: a.blueprint, w: a.w, h: a.h, count: a.ents.length, ports, targets, ms: Date.now() - t0, needs: needs(asked.requests[0]), batch: Object.fromEntries(asked.requests[0].stages.map(s => [s.outputs[0].key, s.outputs[0].amount])) });
}

const lua = v => Array.isArray(v) ? `{${v.map(lua).join(',')}}` : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `[${JSON.stringify(k)}]=${lua(x)}`).join(',')}}` : v == null ? 'nil' : typeof v === 'string' ? `"${v.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n')}"` : String(v);
const dir = path.join(ROOT, 'build/blueprint-sim', String(process.pid));
fs.rmSync(dir, { recursive: true, force: true });

async function run(list, n) {
  const mods = path.join(dir, String(n), 'mods'), out = path.join(dir, String(n), 'out');
  fs.mkdirSync(path.join(mods, 'bpsim_1.0.0'), { recursive: true });
  fs.mkdirSync(out);
  for (const f of ['info.json', 'control.lua']) fs.copyFileSync(path.join(ROOT, 'tests/blueprint-sim', f), path.join(mods, 'bpsim_1.0.0', f));
  fs.writeFileSync(path.join(mods, 'bpsim_1.0.0/cases.lua'), `return {warm=${WARM},measure=${MEASURE},stack=${STACK},list=${lua(list.map(({ name, bp, w, h, count, ports }) => ({ name, bp, w, h, count, ports })))}}`);
  fs.writeFileSync(path.join(mods, 'mod-list.json'), JSON.stringify({ mods: ['base', 'elevated-rails', 'quality', 'recycler', 'space-age', 'bpsim'].map(name => ({ name, enabled: true })) }));
  const sh = `mkdir -p /tmp/w && printf '[path]\\nread-data=/factorio/data\\nwrite-data=/tmp/w\\n' > /tmp/c.ini
F="/factorio/bin/x64/factorio -c /tmp/c.ini --mod-directory /mods"
$F --create /tmp/w/m.zip > /out/log 2>&1; $F --benchmark /tmp/w/m.zip --benchmark-ticks ${+WARM + +MEASURE + 10} >> /out/log 2>&1
cp /tmp/w/script-output/results.json /out/`;
  await new Promise(done => spawn('docker', [...(process.platform === 'darwin' ? ['--context', 'colima'] : []), 'run', '--rm', '--platform', 'linux/amd64', '-v', `${ROOT}/vendor/factorio:/factorio:ro`, '-v', `${mods}:/mods`, '-v', `${out}:/out`, 'debian:stable-slim', 'sh', '-c', sh], { stdio: 'inherit' }).on('exit', done));
  if (!fs.existsSync(path.join(out, 'results.json'))) throw new Error(`the game wrote no results:\n${fs.readFileSync(path.join(out, 'log'), 'utf8').split('\n').slice(-25).join('\n')}`);
  return JSON.parse(fs.readFileSync(path.join(out, 'results.json')));
}

// Spread big factories over the jobs.
const jobs = Array.from({ length: Math.min(+JOBS, cases.length) }, () => ({ list: [], n: 0 }));
for (const c of [...cases].sort((a, b) => b.count - a.count)) { const j = jobs.reduce((a, b) => (b.n < a.n ? b : a)); j.list.push(c); j.n += c.count + 200; }
const results = (await Promise.all(jobs.map((j, i) => run(j.list, i)))).flat();

let bad = 0;
for (const c of cases) {
  const r = results.find(x => x.name === c.name), errors = [...Object.values(r.errors || {})], ports = Object.values(r.ports || {});
  for (const p of ports) if (p.wrong) errors.push(`${p.wrong} came out of the ${p.name} outlet`);
  const rates = c.targets.map(t => {
    const got = ports.filter(p => p.role === 'out' && t.key.endsWith(':' + p.name)).reduce((a, p) => a + p.got, 0);
    const due = c.ports.filter(p => p.role === 'out' && p.key === t.key).reduce((a, p) => a + p.rate, 0);
    if (due < t.rate * 0.999) errors.push(`${t.key} has outlets for ${due}/s of ${t.rate}/s`);
    // A craft more or less in the measured window is not a shortfall.
    const crafts = 1.5 * (c.batch[t.key] ?? 1) * 60 / MEASURE;
    if (got < due * SHARE - crafts) errors.push(`${t.key} ${got.toFixed(3)}/s of ${due}/s`);
    return `${(100 * got / due).toFixed(0)}%`;
  });
  if (errors.length) bad++;
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${c.name}  ${c.w}×${c.h}, ${c.count} entities, ${c.ms} ms, ${rates.join(' ')}${errors.length ? `\n     ${errors.join('; ')}\n     ${Object.entries(r.states || {}).map(([k, n]) => `${n}× ${k}`).join(', ')}\n     made ${Object.entries(c.needs).map(([k, n]) => `${k} ${(r.made?.[k] ?? 0).toFixed(2)}/${n.toFixed(2)}`).join(', ')}\n     ${ports.map(p => `${p.role} ${p.name} ${p.got.toFixed(2)}/${p.rate.toFixed(2)}`).join(', ')}` : ''}`);
}
for (const [s, why] of refused) console.log(`none ${s}  ${why}`);
console.log(`${cases.length - bad} of ${cases.length} blueprints reached their rate; ${refused.length} requests refused`);
process.exit(bad ? 1 : 0);
