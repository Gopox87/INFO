import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraireValeurs, parserNombre, nombresPresents, cleNombre } from '../src/nombres.js';

const un = (t) => {
  const r = extraireValeurs(t);
  assert.equal(r.length, 1, 'une valeur attendue dans : ' + t + ' -> ' + JSON.stringify(r));
  return r[0];
};

test('€44–60bn', () => {
  const v = un('€44–60bn');
  assert.deepEqual([v.min, v.max, v.unite, v.devise], [44, 60, 'Md', 'EUR']);
});
test('44 billion to 60 billion', () => {
  const v = un('44 billion to 60 billion');
  assert.deepEqual([v.min, v.max, v.unite], [44, 60, 'Md']);
});
test('séparateurs 1.234,56 et 1,234.56', () => {
  assert.equal(parserNombre('1.234,56'), 1234.56);
  assert.equal(parserNombre('1,234.56'), 1234.56);
  assert.equal(parserNombre('12,5'), 12.5);
  assert.equal(parserNombre('1 234,5'), 1234.5);
  assert.equal(parserNombre('1,234'), 1234);
  assert.equal(parserNombre('abc'), null);
});
test('50 Mrd. €', () => {
  const v = un('50 Mrd. €');
  assert.deepEqual([v.min, v.max, v.unite, v.devise], [50, 50, 'Md', 'EUR']);
});
test('12,5 %', () => {
  const v = un('12,5 %');
  assert.deepEqual([v.min, v.max, v.unite], [12.5, 12.5, '%']);
});
test('mid-30s => 34–36 %', () => {
  const v = un('operating margin in the mid-30s');
  assert.deepEqual([v.min, v.max, v.unite, v.approx], [34, 36, '%', true]);
});
test('>35%', () => {
  const v = un('a margin >35% by 2030');
  assert.deepEqual([v.min, v.max, v.operateur, v.unite], [35, null, '>', '%']);
});
test('approximately 85.95%', () => {
  const v = un('approximately 85.95% of sales');
  assert.deepEqual([v.min, v.max, v.approx], [85.95, 85.95, true]);
});
test('$80bn', () => {
  const v = un('$80bn');
  assert.deepEqual([v.min, v.unite, v.devise], [80, 'Md', 'USD']);
});
test('EUR 1.2 billion', () => {
  const v = un('EUR 1.2 billion');
  assert.deepEqual([v.min, v.unite, v.devise], [1.2, 'Md', 'EUR']);
});
test('4-6 % CAGR', () => {
  const v = un('4-6 % CAGR');
  assert.deepEqual([v.min, v.max, v.unite], [4, 6, '%']);
});
test('une année après « to » n’est pas une borne de fourchette', () => {
  const r = extraireValeurs('from €44bn to 2030');
  assert.equal(r.length, 1);
  assert.equal(r[0].max, 44);
});
test('classes accentuées : Milliarden, millones', () => {
  const v = un('Umsatz von 12 Milliarden €');
  assert.deepEqual([v.min, v.unite, v.devise], [12, 'Md', 'EUR']);
  const w = un('ingresos de 3,5 millones EUR');
  assert.deepEqual([w.min, w.unite], [3.5, 'M']);
});
test('nombresPresents contient valeurs dérivées', () => {
  const s = nombresPresents('mid-30s et 1.234,56 et 2030');
  for (const n of [34, 36, 1234.56, 2030]) assert.ok(s.has(cleNombre(n)), String(n));
  assert.ok(!s.has(cleNombre(999)));
});
