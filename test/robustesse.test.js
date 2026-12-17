// Robustesse : documents pathologiques (extraction linéaire), isolation par worker_threads, plafond de taille, progression.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraire, decouperPhrases, decouperBlocs, TAILLE_MAX_BLOC } from '../src/extracteur.js';
import { extraireValeurs } from '../src/nombres.js';
import { htmlVersTexte } from '../src/registres.js';
import { plafonnerTexte, MAX_TEXTE_ANALYSE } from '../src/plafond.js';
import { executerDansWorker, analyserDocument, analyserDirect, RAISON_DELAI_ANALYSE } from '../src/analyse.js';
import { estDelai, ErreurDelai } from '../src/delai.js';
import { traiterEntreprise } from '../src/pipeline.js';
import { creerJugeFactice } from '../src/juge.js';

const repeter = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const duree = (f) => {
  const t = Date.now();
  const r = f();
  return [Date.now() - t, r];
};

// Entrées pathologiques de plusieurs Mo (une avant-correction : 50 Ko du premier cas prenaient plus d'une minute).
const MO = 3_000_000;
const CAS = {
  'tableau aplati (AZN) sans saut de ligne': repeter('Other Europe3 $71.7bn 11.8% Japan $66.7bn 0.9% China $159.9bn 2.6% Oceania $18.1bn 3.3% revenue growth 2030 ', MO),
  'phrases très longues avec objectifs': repeter('Our revenue ambition is 50% by 2030, and margin 20%, ', MO),
  'suite de pourcentages': repeter('12.5% 13.5% 14% ', MO),
  'milliers de virgules': repeter('1,2,3,4,5,6,7,8,9,', MO),
  'chiffres séparés par des espaces': repeter('1 234 567 ', MO),
  'une seule ligne sans espace': 'x'.repeat(MO),
  'ponctuation': repeter('.. ; , . ', MO),
  'points sans espace': '.'.repeat(MO),
  'lignes de tableau': repeter('Revenue | 12.5% | 13.5% | 2030\n', MO),
};
for (const [nom, texte] of Object.entries(CAS)) {
  test('performance : extraction < 5 s sur « ' + nom + ' » (' + (texte.length / 1e6).toFixed(0) + ' Mo)', () => {
    const [ms, ex] = duree(() => extraire(texte, { dateDocument: '2026-01-01' }));
    assert.ok(ms < 5000, nom + ' : ' + ms + ' ms');
    assert.ok(ex.blocs.every((b) => b.texte.length <= TAILLE_MAX_BLOC + 200), 'blocs bornés');
  });
}

test('performance : htmlVersTexte linéaire sur balises pathologiques (« < » sans « > », ouvrants non fermés, imbrications)', () => {
  const N = 2_000_000;
  for (const html of [
    '<'.repeat(N),
    repeter('<h1>titre ', N),
    repeter('<style a ', N),
    repeter('<!-- x ', N),
    repeter('<script>x', N),
    '<div>'.repeat(N / 5),
    repeter('<<<< a ', N),
    repeter('<tr><td>Revenue</td><td>$71.7bn</td><td>11.8%</td></tr>', N),
  ]) {
    const [ms] = duree(() => htmlVersTexte(html));
    assert.ok(ms < 3000, html.slice(0, 12) + ' : ' + ms + ' ms');
  }
});

test('performance : découpage en phrases linéaire (suites de ponctuation, mots très longs)', () => {
  for (const t of ['.'.repeat(3_000_000), repeter('Revenue target 5% by 2030. We expect growth. ', 3_000_000), repeter('a'.repeat(5000) + '. B ', 3_000_000)]) {
    const [ms] = duree(() => decouperPhrases(t));
    assert.ok(ms < 2000, ms + ' ms');
  }
});

test('extraction : résultats inchangés pour un paragraphe normal ; un objectif noyé dans un tableau aplati est retrouvé', () => {
  const objectif = 'By 2030, we target net sales of €50 billion.';
  const bruit = repeter('Other Europe3 $71.7bn 11.8% Japan $66.7bn 0.9% China $159.9bn 2.6% ', 600_000);
  const ex = extraire(bruit + '\n\n' + objectif + '\n\n' + bruit, { dateDocument: '2026-01-01' });
  const c = ex.candidats.find((x) => x.valeur_min === 50 && x.unite === 'Md');
  assert.ok(c, 'objectif retrouvé');
  assert.equal(c.annee_cible, 2030);
  // une phrase aplatie énorme : la valeur reste attachée à sa métrique locale, l'extrait contient la valeur
  const aplati = repeter('plain words ', 300_000) + ' our revenue target is €70 billion by 2031 ' + repeter('plain words ', 300_000);
  const e2 = extraire(aplati, { dateDocument: '2026-01-01' });
  const c2 = e2.candidats.find((x) => x.valeur_min === 70);
  assert.ok(c2 && c2.annee_cible === 2031 && /€70 billion/.test(c2.extrait));
});

test('plafond : texte > 3 Mo ramené au plafond, début conservé, passage d’objectif conservé, aucun changement en dessous', () => {
  const bruit = repeter('lorem ipsum dolor sit amet consectetur ', 5_000_000) + '\n';
  const cible = 'In 2031 we target an operating margin of 33% and revenue growth of 8% CAGR (ambition).';
  const t = 'DEBUT-CONSERVE ' + bruit.slice(0, 4_000_000) + '\n\n' + cible + '\n\n' + bruit.slice(4_000_000);
  const p = plafonnerTexte(t);
  assert.equal(p.plafonne, true);
  assert.ok(p.texte.length <= MAX_TEXTE_ANALYSE, String(p.texte.length));
  assert.ok(p.texte.startsWith('DEBUT-CONSERVE') && p.texte.includes(cible));
  assert.equal(p.longueur_originale, t.length);
  const court = plafonnerTexte('petit texte');
  assert.deepEqual(court, { texte: 'petit texte', plafonne: false, longueur_originale: 11 });
});

// ------------------------------------------------------------------------------------------------ worker
const FIXTURE = new URL('./fixtures/worker-bloque.js', import.meta.url);

test('worker : une boucle synchrone infinie est terminée au délai (terminate), erreur de délai reconnaissable', async () => {
  const t = Date.now();
  await assert.rejects(
    executerDansWorker(FIXTURE, { mode: 'bloque' }, { delaiMs: 400 }),
    (e) => estDelai(e) && e instanceof ErreurDelai && e.message.includes(RAISON_DELAI_ANALYSE)
  );
  const ms = Date.now() - t;
  assert.ok(ms >= 380 && ms < 4000, 'arrêt au délai : ' + ms + ' ms');
});

test('worker : une tâche rapide renvoie son résultat', async () => {
  assert.deepEqual(await executerDansWorker(FIXTURE, { mode: 'rapide' }, { delaiMs: 10_000 }), { ok: true });
});

test('analyse : le worker réel convertit (HTML) et extrait ; même résultat qu’en direct ; plafond appliqué', async () => {
  const html = '<h2>Ambitions</h2><p>By 2030, we aim to reach net sales of €44–60bn.</p><p>In 2023 revenue was €27.6 billion.</p>';
  const entree = { genre: 'html', contenu: html, dateDocument: '2025-02-10', typeDocument: '8-K' };
  const r = await analyserDocument(entree, { delaiMs: 20_000 });
  const d = await analyserDirect(entree);
  assert.deepEqual(r.candidats, d.candidats);
  assert.ok(r.candidats.some((c) => c.valeur_min === 44 && c.valeur_max === 60 && c.annee_cible === 2030));
  assert.equal(r.plafonne, false);
  const p = await analyserDocument({ genre: 'texte', contenu: repeter('lorem ipsum ', 400), dateDocument: '2025-02-10', maxCaracteres: 100 }, { delaiMs: 20_000 });
  assert.equal(p.plafonne, true);
  assert.ok(p.nb_caracteres <= 100 + 2 && p.nb_caracteres_convertis === 400);
});

// ------------------------------------------------------------------------------------------------ pipeline
const DOC = (n, texte) => ({ type: '8-K', date: '2025-02-10', url: 'https://www.sec.gov/Archives/edgar/data/1/2/doc' + n + '.htm', texte });
const TEXTE_OK = '# Ambitions\n\nBy 2030, we aim to reach net sales of €44–60bn.';

test('pipeline : un document dont l’analyse dépasse le délai est ignoré et journalisé, l’entreprise continue', async () => {
  const lignes = [];
  const analyseur = (entree, opts) =>
    entree.contenu.includes('BLOQUE') ? executerDansWorker(FIXTURE, { mode: 'bloque' }, { delaiMs: 300 }) : analyserDocument(entree, opts);
  const r = await traiterEntreprise(
    { symbole: 'TEST', nom: 'Test', cik: '1' },
    { client: null, juge: creerJugeFactice(), documents: [DOC(1, 'BLOQUE'), DOC(2, TEXTE_OK)], dateReference: '2026-12-17', analyseur, progression: (l) => lignes.push(l) }
  );
  assert.deepEqual(r.objectifs.map((x) => [x.valeur_min, x.valeur_max, x.annee_cible]), [[44, 60, 2030]]);
  const d = r.journal.donnees;
  assert.match(d.documents[0].erreur, /délai d’analyse dépassé/);
  assert.ok(d.notes.some((n) => /Document ignoré.*doc1\.htm.*délai d’analyse dépassé/.test(n)));
  assert.equal(d.documents[1].erreur, null);
});

test('pipeline : une ligne de progression par document et par groupe jugé, sans adresse e-mail', async () => {
  const lignes = [];
  const r = await traiterEntreprise(
    { symbole: 'TEST', nom: 'Test', cik: '1' },
    { client: null, juge: creerJugeFactice(), documents: [DOC(1, TEXTE_OK + ' contact@example.org')], dateReference: '2026-12-17', progression: (l) => lignes.push(l) }
  );
  assert.equal(r.objectifs.length, 1);
  const docs = lignes.filter((l) => /document 1\/1 8-K 2025-02-10 doc1\.htm/.test(l));
  assert.equal(docs.length, 1);
  assert.match(docs[0], /caractères -> \d+ caractères, \d+ candidat\(s\) extrait\(s\), \d+ retenu\(s\) après règles, lecture [\d.]+ s, analyse [\d.]+ s/);
  assert.ok(lignes.some((l) => /juge groupe 1\/1 démarrage/.test(l)));
  assert.ok(lignes.some((l) => /juge groupe 1\/1 terminé en [\d.]+ s/.test(l)));
  assert.ok(lignes.every((l) => l.startsWith('[TEST] ') && !/@/.test(l)));
});

test('plafond + extraction (analyserDirect) : une ambition rédigée après ~5 Mo de tableaux denses est conservée', async () => {
  const dense = repeter('Other Europe3 $71.7bn 11.8% Japan $66.7bn 0.9% China $159.9bn 2.6% revenue growth 2030 sales 2031 EBITDA margin 2032 ', 2_600_000);
  const ambition = 'By 2030, we aim to reach net sales of €44–60bn with a gross margin between 56% and 60%.';
  const texte = dense + '\n\n' + ambition + '\n\n' + dense;
  assert.ok(texte.length > 5_000_000);
  const r = await analyserDirect({ genre: 'texte', contenu: texte, dateDocument: '2026-01-01' });
  assert.equal(r.plafonne, true);
  assert.ok(r.nb_caracteres <= MAX_TEXTE_ANALYSE + 100);
  assert.ok(r.candidats.some((c) => c.valeur_min === 44 && c.valeur_max === 60 && c.annee_cible === 2030 && c.unite === 'Md'), 'objectif 44–60 Md perdu');
  assert.ok(r.candidats.some((c) => c.metrique === 'marge_brute' && c.valeur_min === 56 && c.valeur_max === 60));
});

test('plafond + extraction : une ambition après un énorme tableau (lignes « a | b | c ») n’est pas privée de budget', async () => {
  const lignes = repeter('Other Europe3 | $71.7bn | 11.8% | revenue growth 2030\n', 4_500_000);
  const ambition = 'By 2030, we aim to reach net sales of €44–60bn.';
  const r = await analyserDirect({ genre: 'texte', contenu: lignes + '\n\n' + ambition + '\n\n' + lignes.slice(0, 200_000), dateDocument: '2026-01-01' });
  assert.ok(r.candidats.some((c) => c.valeur_min === 44 && c.valeur_max === 60 && c.annee_cible === 2030), 'objectif 44–60 Md perdu');
});

test('analyse complète (HTML 8 Mo pathologique : conversion + plafond + extraction) bien en deçà du délai du worker', async () => {
  const html = '<html><body>' + repeter('<tr><td>Other Europe3</td><td>$71.7bn</td><td>11.8%</td><td>revenue growth 2030</td></tr><<<<', 8_000_000) + '</body></html>';
  const t = Date.now();
  const r = await analyserDirect({ genre: 'html', contenu: html, dateDocument: '2026-01-01' });
  assert.ok(Date.now() - t < 15_000, 'durée : ' + (Date.now() - t) + ' ms');
  assert.ok(r.nb_caracteres <= MAX_TEXTE_ANALYSE + 100);
});
