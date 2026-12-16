import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const interdits = [
  ['Intl', /\bIntl\b/],
  ['toLocaleString', /toLocaleString/],
  ['normalize(', /normalize\(/],
  ['\\p{', /\\p\{/],
  ['localeCompare', /localeCompare/],
  ['\\P{', /\\P\{/],
];

for (const f of ['extracteur.js', 'nombres.js', 'valider-resultats.js']) {
  test('compatible Node 18 sans ICU : ' + f, () => {
    const t = readFileSync(join(src, f), 'utf8');
    for (const [nom, re] of interdits) assert.ok(!re.test(t), f + ' contient ' + nom);
    // aucune dépendance autre que ./nombres.js
    const imports = [...t.matchAll(/^\s*import\s[^;]*from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const i of imports) assert.ok(i === './nombres.js', f + ' importe ' + i);
  });
}
