import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validerResultats, urlAutorisee, longueurOctets } from '../src/valider-resultats.js';
import { construireResultats, ecrireResultats } from '../src/resultats.js';

const obj = (o = {}) => ({
  metrique: 'chiffre_affaires', valeur_min: 44, valeur_max: 60, unite: 'Md', devise: 'EUR', annee_cible: 2030,
  statut: 'confirme', source: { type: '20-F', date: '2025-02-01', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm' },
  extrait: 'By 2030, net sales of €44–60bn.', ...o,
});
const doc = (o = {}) => ({ version: 1, symbole: 'ASML', genere_le: '2025-03-01T10:00:00Z', objectifs: [obj()], ...o });

test('contrat valide', () => {
  assert.deepEqual(validerResultats(doc()), { ok: true, erreurs: [] });
  assert.ok(validerResultats(JSON.stringify(doc())).ok);
});

test('URL javascript: / http / autre domaine refusées', () => {
  for (const u of ['javascript:alert(1)', 'http://www.sec.gov/a', 'https://evil.com/a', 'https://www.sec.gov.evil.com/a', 'https://www.sec.gov@evil.com/a', 'https://www.sec.gov/a b', 'data:text/html,x']) {
    const r = validerResultats(doc({ objectifs: [obj({ source: { type: '20-F', date: '2025-02-01', url: u } })] }));
    assert.equal(r.ok, false, u);
  }
  assert.ok(urlAutorisee('https://filings.xbrl.org/abc/rapport.xhtml'));
});

test('version, symbole, date, clés inconnues', () => {
  assert.equal(validerResultats(doc({ version: 2 })).ok, false);
  assert.equal(validerResultats(doc({ symbole: 'a b' })).ok, false);
  assert.equal(validerResultats(doc({ genere_le: 'hier' })).ok, false);
  assert.equal(validerResultats(doc({ extra: 1 })).ok, false);
  assert.equal(validerResultats(doc({ objectifs: [obj({ bonus: 1 })] })).ok, false);
  assert.equal(validerResultats('{pas json').ok, false);
});

test('extrait : longueur, HTML, contrôle', () => {
  assert.equal(validerResultats(doc({ objectifs: [obj({ extrait: 'x'.repeat(401) })] })).ok, false);
  assert.equal(validerResultats(doc({ objectifs: [obj({ extrait: '<script>alert(1)</script>' })] })).ok, false);
  assert.equal(validerResultats(doc({ objectifs: [obj({ extrait: 'a\u0000b' })] })).ok, false);
  assert.ok(validerResultats(doc({ objectifs: [obj({ extrait: 'marge <35 % en 2030' })] })).ok);
});

test('valeurs : min>max, unité, année/horizon exclusifs', () => {
  assert.equal(validerResultats(doc({ objectifs: [obj({ valeur_min: 70 })] })).ok, false);
  assert.equal(validerResultats(doc({ objectifs: [obj({ unite: 'kg' })] })).ok, false);
  assert.equal(validerResultats(doc({ objectifs: [obj({ horizon: 'mid-term' })] })).ok, false);
  const { annee_cible, ...sans } = obj();
  assert.equal(validerResultats(doc({ objectifs: [sans] })).ok, false);
  assert.ok(validerResultats(doc({ objectifs: [{ ...sans, horizon: 'mid-term' }] })).ok);
  assert.equal(validerResultats(doc({ objectifs: [obj({ valeur_min: NaN })] })).ok, false);
});

test('taille max 64 Ko', () => {
  const rembourre = JSON.stringify(doc()) + ' '.repeat(70 * 1024);
  const r = validerResultats(rembourre);
  assert.equal(r.ok, false);
  assert.deepEqual(r.erreurs, ['taille > 64 Ko']);
  assert.equal(longueurOctets('é€😀'), 2 + 3 + 4);
  assert.equal(validerResultats(doc({ objectifs: Array.from({ length: 61 }, () => obj()) })).ok, false);
});

test('construire + écrire resultats/<SYM>.json', () => {
  const d = mkdtempSync(join(tmpdir(), 'res-'));
  const r = construireResultats('ASML', [{ ...obj(), extrait: 'x <b>y</b>   z' }, { ...obj({ statut: 'incertain', valeur_min: 1, valeur_max: 2 }) }], { genereLe: '2025-03-01T10:00:00.123Z' });
  assert.equal(r.genere_le, '2025-03-01T10:00:00Z');
  assert.ok(!/<b>/.test(r.objectifs[0].extrait));
  const chemin = ecrireResultats(d, r);
  assert.ok(validerResultats(readFileSync(chemin, 'utf8')).ok);
  assert.throws(() => ecrireResultats(d, { ...r, version: 3 }));
});
