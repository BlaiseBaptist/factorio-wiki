import test from 'node:test';
import assert from 'node:assert/strict';
import { rebaseText } from '../gen/rebase.mjs';

const names = ['item', 'assets', 'search.json', 'index.html'];
test('rewrites root-relative links to own entries', () => {
  assert.equal(rebaseText('<a href="/item/x/">', '/factorio', names), '<a href="/factorio/item/x/">');
  assert.equal(rebaseText("fetch('/search.json')", '/factorio', names), "fetch('/factorio/search.json')");
  assert.equal(rebaseText('{"u":"/item/wood/"}', '/factorio', names), '{"u":"/factorio/item/wood/"}');
  assert.equal(rebaseText('<a href="/">home</a>', '/factorio', names), '<a href="/factorio/">home</a>');
  assert.equal(rebaseText('Allow: /\n', '/factorio', names), 'Allow: /factorio/\n');
});
test('leaves external, protocol-relative and unknown paths alone', () => {
  for (const s of ['<a href="https://x.net/item/">', '<a href="//cdn/item/">', "key === '/'", '"/other/"', '"/itemize/"'])
    assert.equal(rebaseText(s, '/factorio', names), s);
});
test('no base, no change', () => assert.equal(rebaseText('<a href="/item/">', '', names), '<a href="/item/">'));
