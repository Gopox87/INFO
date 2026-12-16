import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraire, decouperBlocs } from '../src/extracteur.js';

const DATE = '2025-02-10';

test('paragraphe avec objectif 2030', () => {
  const t = 'Notre stratégie\n\nBy 2030, we aim to reach net sales of €44–60bn, with a gross margin of 56–60 %.';
  const { candidats } = extraire(t, { dateDocument: DATE });
  const ca = candidats.find((c) => c.metrique === 'chiffre_affaires');
  assert.ok(ca);
  assert.deepEqual([ca.valeur_min, ca.valeur_max, ca.unite, ca.devise, ca.annee_cible], [44, 60, 'Md', 'EUR', 2030]);
  assert.ok(ca.score >= 5);
  assert.ok(ca.extrait.length <= 400);
  const m = candidats.find((c) => c.metrique === 'marge_brute');
  assert.deepEqual([m.valeur_min, m.valeur_max, m.unite], [56, 60, '%']);
  assert.equal(ca.contexte.date_document, DATE);
  assert.equal(typeof ca.position.bloc, 'number');
});

test('chiffre historique ignoré', () => {
  const t = 'In 2023, revenue was €27.6 billion and net sales increased by 10 % compared to 2022.';
  const { candidats } = extraire(t, { dateDocument: DATE });
  assert.equal(candidats.length, 0);
});

test('tableau : en-tête avec année cible', () => {
  const t = '## Cibles\n\n| Métrique | 2025 | Cible 2030 |\n| Marge brute | 52 % | 56-60 % |';
  const { candidats, blocs } = extraire(t, { dateDocument: DATE });
  assert.ok(blocs.some((b) => b.type === 'ligne_tableau'));
  const c = candidats.find((x) => x.metrique === 'marge_brute' && x.annee_cible === 2030);
  assert.ok(c, JSON.stringify(candidats));
  assert.deepEqual([c.valeur_min, c.valeur_max], [56, 60]);
  assert.ok(c.contexte.en_tetes.length >= 3);
});

test('horizon sans année (mid-term)', () => {
  const t = 'We target a mid-term EBIT margin of 20-22 %.';
  const { candidats } = extraire(t, { dateDocument: DATE });
  assert.equal(candidats[0].metrique, 'marge_operationnelle');
  assert.ok(candidats[0].horizon);
});

test('découpage en blocs : titres, paragraphes, tableau', () => {
  const t = '# Titre\n\nUn paragraphe\nsur deux lignes.\n\na | b\nc | d';
  const b = decouperBlocs(t);
  assert.deepEqual(b.map((x) => x.type), ['titre', 'paragraphe', 'ligne_tableau', 'ligne_tableau']);
  assert.equal(b[1].texte, 'Un paragraphe sur deux lignes.');
});

test('texte multilingue (accents) : marge brute / Umsatz', () => {
  const t = "D'ici 2030, nous visons une marge brute de 56 à 60 %.\n\nBis 2030 streben wir einen Umsatz von 12 Mrd. € an.";
  const { candidats } = extraire(t, { dateDocument: DATE });
  assert.ok(candidats.find((c) => c.metrique === 'marge_brute'));
  assert.ok(candidats.find((c) => c.metrique === 'chiffre_affaires' && c.valeur_min === 12));
});
