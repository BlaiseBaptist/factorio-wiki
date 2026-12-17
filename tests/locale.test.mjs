import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCfg, Locale, cleanText, resolveLocalised } from '../gen/locale.mjs';

const L = new Locale();
L.add('base', parseCfg(`# comment
[item-name]
iron-plate=Iron plate
[entity-name]
assembling-machine-2=Assembling machine 2
[recipe-name]
recycling=__1__ recycling
[item-description]
speed=Speed with __ENTITY__assembling-machine-2__, press __CONTROL__build__.\\nSecond line [color=red]red[/color] [item=iron-plate]
[modifier-description]
x=+__1__ [img=utility/x]
`));
L.add('space-age', parseCfg('[item-name]\nbiochamber=Biochamber\niron-plate=Overridden\n'));

test('parseCfg reads sections, keys with = in values, and skips comments', () => {
  const t = parseCfg('[a]\nk=v=w\n;skip\n#skip\n[b]\nz=1');
  assert.deepEqual(t, [['a', 'k', 'v=w'], ['b', 'z', '1']]);
});
test('Locale remembers the first mod that defined a key', () => {
  assert.equal(L.origin('item-name', 'iron-plate'), 'base');
  assert.equal(L.origin('item-name', 'biochamber'), 'space-age');
  assert.equal(L.get('item-name', 'iron-plate'), 'Overridden'); // later value wins
  assert.equal(L.get('item-name', 'nope'), null);
});
test('cleanText resolves references, controls, tags and newlines', () => {
  const t = cleanText(L.get('item-description', 'speed'), L);
  assert.equal(t, 'Speed with Assembling machine 2, press [Build].\nSecond line red Overridden');
});
test('resolveLocalised handles nested keys, params and concat arrays', () => {
  assert.equal(resolveLocalised(['recipe-name.recycling', ['item-name.iron-plate']], L), 'Overridden recycling');
  assert.equal(resolveLocalised(['', 'a ', ['item-name.biochamber']], L), 'a Biochamber');
  assert.equal(resolveLocalised(['item-name.missing'], L), null);
  assert.equal(resolveLocalised('plain', L), 'plain');
});
test('plural_for_parameter picks the matching branch', () => {
  assert.equal(cleanText('__1__ __plural_for_parameter_1_{1=item|rest=items}__', null, [1]), '1 item');
  assert.equal(cleanText('__1__ __plural_for_parameter_1_{1=item|rest=items}__', null, [3]), '3 items');
});
