import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraire } from '../src/extracteur.js';
import { construireContexte, resoudre, zonesAlternatives, RAISONS_REJET } from '../src/elargissement.js';
import { creerJugeFactice } from '../src/juge.js';

const DOC = [
  '# Rapport annuel',
  '## 1. Introduction',
  'Texte introductif sans rapport.',
  '## 2. Ambitions',
  'Notre ambition pour 2030 est de transformer le groupe.',
  'Paragraphe neutre A.',
  'Paragraphe neutre B.',
  'Net sales of €44–60bn are expected.',
  'Paragraphe après.',
  '(1) Note : hors acquisitions.',
  '## 3. Autre section',
  'Texte final de la section 3.',
].join('\n\n');

test('étapes et bornes de section', () => {
  const { blocs, candidats } = extraire(DOC, { dateDocument: '2025-03-01', seuil: 0 });
  const c = candidats.find((x) => x.valeur_min === 44);
  assert.ok(c);
  const idx = c.position.bloc;
  const e0 = construireContexte(blocs, c, 0);
  assert.deepEqual(e0.indices, [idx]);
  const e1 = construireContexte(blocs, c, 1);
  assert.deepEqual([e1.nb_avant, e1.nb_apres], [1, 0]);
  const e2 = construireContexte(blocs, c, 2);
  assert.deepEqual([e2.nb_avant, e2.nb_apres], [1, 1]);
  const e3 = construireContexte(blocs, c, 3);
  assert.equal(e3.nb_avant, 3);
  assert.ok(e3.titres);
  assert.ok(e3.texte.includes('2. Ambitions'));
  assert.ok(!e3.texte.includes('Texte introductif'), 'ne franchit pas le début de section');
  const e4 = construireContexte(blocs, c, 4);
  assert.ok(e4.notes);
  assert.ok(e4.texte.includes('hors acquisitions'));
  assert.ok(!e4.texte.includes('Texte final'), 'borné par la fin de section');
});

test('l’année est trouvée en élargissant (contexte insuffisant n’est pas un rejet)', async () => {
  const { blocs, candidats } = extraire(DOC, { dateDocument: '2025-03-01', seuil: 0 });
  const c = candidats.find((x) => x.valeur_min === 44);
  // le candidat prétend viser 2030 (année issue du titre) mais l'extrait seul ne la contient pas
  const cand = { ...c, annee_cible: 2030, horizon: null, extrait: 'Net sales target' };
  const juge = creerJugeFactice();
  const r = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: '2025-03-01' });
  assert.equal(r.decision, 'valide');
  assert.ok(r.etape_max >= 1);
  assert.equal(r.etapes[0].verdict, 'contexte_insuffisant');
  assert.ok(r.etapes.every((e) => e.verdict !== 'rejete'));
});

test('jamais de contexte : statut incertain après élargissement et recherche ailleurs (max 5 zones)', async () => {
  const { blocs, candidats } = extraire('Net sales of €44–60bn.\n\nAutre : margin of 30 %.', { dateDocument: '2025-03-01', seuil: -10 });
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'contexte_insuffisant', raison: 'aucune' }) });
  const faux = Array.from({ length: 8 }, (_, i) => ({ ...candidats[0], id: 'z' + i, score: i, position: { bloc: 1, debut: 0, fin: 1 } }));
  const r = await resoudre({ blocs, candidat: candidats[0], candidats: [...candidats, ...faux], juge });
  assert.equal(r.decision, 'incertain');
  assert.ok(r.ailleurs.length <= 5);
});

test('rejet sans raison de la liste fermée = contexte insuffisant, pas un rejet', async () => {
  const { blocs, candidats } = extraire(DOC, { dateDocument: '2025-03-01', seuil: 0 });
  const c = candidats.find((x) => x.valeur_min === 44);
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'rejete', raison: 'aucune' }) });
  const r = await resoudre({ blocs, candidat: c, candidats, juge });
  assert.equal(r.decision, 'incertain');
  assert.ok(r.etapes.some((e) => e.note));
});

test('rejet motivé (liste fermée) est définitif', async () => {
  const { blocs, candidats } = extraire(DOC, { dateDocument: '2025-03-01', seuil: 0 });
  const c = candidats.find((x) => x.valeur_min === 44);
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'rejete', raison: 'hypothese_scenario' }) });
  const r = await resoudre({ blocs, candidat: c, candidats, juge });
  assert.equal(r.decision, 'rejete');
  assert.equal(r.raison, 'hypothese_scenario');
  assert.ok(RAISONS_REJET.includes(r.raison));
  assert.equal(juge.appels.length, 1);
});

test('zonesAlternatives : au plus 5, triées par score', () => {
  const cur = { id: 'a', metrique: 'm', position: { bloc: 0 }, score: 1 };
  const autres = Array.from({ length: 9 }, (_, i) => ({ id: 'b' + i, metrique: 'm', position: { bloc: i + 1 }, score: i }));
  const z = zonesAlternatives([cur, ...autres], cur, { indices: [0] });
  assert.equal(z.length, 5);
  assert.equal(z[0].score, 8);
});
