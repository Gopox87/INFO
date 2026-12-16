import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { traiterEntreprise, lancerPipeline, analyserSymboles } from '../src/pipeline.js';
import { creerJugeFactice } from '../src/juge.js';
import { validerResultats } from '../src/valider-resultats.js';

const DOCS = [
  { type: '8-K', date: '2025-02-10', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm', texte: '# Ambitions\n\nBy 2030, we aim to reach net sales of €44–60bn.\n\nIn 2023 revenue was €27.6 billion.' },
];

test('pipeline complet avec documents synthétiques et juge factice', async () => {
  const dr = mkdtempSync(join(tmpdir(), 'r-'));
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const journaux = await lancerPipeline(['TEST'], [{ symbole: 'TEST', nom: 'Test', cik: '1', lei: null }], {
    client: null, juge: creerJugeFactice(), dossierResultats: dr, dossierJournaux: dj, documents: DOCS, genereLe: '2025-03-01T00:00:00Z',
  });
  assert.equal(journaux.length, 1);
  const res = JSON.parse(readFileSync(join(dr, 'TEST.json'), 'utf8'));
  assert.ok(validerResultats(res).ok);
  assert.equal(res.objectifs.length, 1);
  assert.deepEqual([res.objectifs[0].valeur_min, res.objectifs[0].valeur_max, res.objectifs[0].annee_cible, res.objectifs[0].statut], [44, 60, 2030, 'confirme']);
  assert.ok(existsSync(join(dj, 'TEST.md')) && existsSync(join(dj, 'TEST.json')) && existsSync(join(dj, 'RESUME.md')));
});

test('entreprise sans identifiant : rien écrit dans resultats', async () => {
  const dr = mkdtempSync(join(tmpdir(), 'r-'));
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'NONE', nom: null, cik: null, lei: null }, { client: null, juge: creerJugeFactice(), dossierResultats: dr, dossierJournaux: dj });
  assert.equal(r.ecrit, false);
  assert.ok(!existsSync(join(dr, 'NONE.json')));
});

test('symboles : regex ^[A-Z0-9.,-]{1,200}$', () => {
  assert.deepEqual(analyserSymboles('ASML,MSFT,HEXA-B'), ['ASML', 'MSFT', 'HEXA-B']);
  for (const s of ['asml', 'A;rm -rf', 'A B', '', 'A'.repeat(201), '$(x)']) assert.throws(() => analyserSymboles(s), s);
});
