// Tests sur fixtures SYNTHÉTIQUES : aucun appel réseau, aucun document réel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerClient, listerDocumentsSEC, lireDocument, dateDepuis, TAILLE_MAX_DOC } from '../src/registres.js';
import { extraireValeurs } from '../src/nombres.js';
import { extraire } from '../src/extracteur.js';
import { verifierCoherence } from '../src/verification.js';
import { resoudre } from '../src/elargissement.js';
import { traiterEntreprise, preTrier, dedoublonnerParDate, documentPrioritaire, PLAFOND_JUGE } from '../src/pipeline.js';
import { creerJugeFactice } from '../src/juge.js';
import { creerJournal, versMarkdown } from '../src/journal.js';

const rep = (corps) => ({
  ok: true, status: 200, headers: { get: () => null },
  text: async () => (typeof corps === 'string' ? corps : JSON.stringify(corps)),
  arrayBuffer: async () => new TextEncoder().encode(String(corps)).buffer,
});

// ------------------------------------------------------------ fenêtre 3 ans

function fabriquerSEC() {
  const form = [];
  const filingDate = [];
  const accessionNumber = [];
  const primaryDocument = [];
  const textes = new Map();
  const ajouter = (date, nom, texte, n) => {
    const acc = '0000000001-' + date.slice(2, 4) + '-' + String(n).padStart(6, '0');
    form.push('6-K');
    filingDate.push(date);
    accessionNumber.push(acc);
    primaryDocument.push(nom);
    textes.set('https://www.sec.gov/Archives/edgar/data/1/' + acc.replace(/-/g, '') + '/' + nom, texte);
  };
  // 20 dépôts récents (plus récents d'abord), tous « trimestriels » avec une prévision annuelle
  for (let i = 0; i < 20; i++) {
    const mois = String(12 - Math.floor(i / 2)).padStart(2, '0');
    ajouter('2026-' + mois + '-' + (i % 2 ? '10' : '20'), 'form6-kquarterlyfilings.htm', 'Full-year 2026 net sales expected to be around €' + (40 + i) + ' billion.', i + 1);
  }
  // 6-K Investor Day ancien (rang 21 dans la liste)
  ajouter('2024-11-14', 'form6-kinvestorday.htm', '# Strategy\n\nBy 2030, we target net sales of €60 billion to €70 billion.', 21);
  // trop ancien : hors fenêtre
  ajouter('2022-05-02', 'form6-kinvestorday.htm', 'By 2030 we target net sales of €99 billion.', 22);
  const fetch = async (url) => {
    if (url.startsWith('https://data.sec.gov/submissions/CIK0000000001.json')) return rep({ filings: { recent: { form, filingDate, accessionNumber, primaryDocument } } });
    if (url.endsWith('/index.json')) return rep({ directory: { item: [] } });
    if (textes.has(url)) return rep('<p>' + textes.get(url).replace(/^# .*\n\n/, '') + '</p>');
    throw new Error('URL inattendue ' + url);
  };
  return creerClient({ fetch, dormir: async () => {} });
}

test('fenêtre : dépôts des 3 dernières ans (référence injectable), pas seulement les 8 derniers', async () => {
  assert.equal(dateDepuis('2026-12-17', 3), '2023-12-17');
  const client = fabriquerSEC();
  const docs = await listerDocumentsSEC(client, '1', { reference: '2026-12-17' });
  assert.equal(docs.length, 21);
  assert.ok(docs.some((d) => d.url.endsWith('form6-kinvestorday.htm') && d.date === '2024-11-14'));
  assert.ok(!docs.some((d) => d.date === '2022-05-02'));
  const court = await listerDocumentsSEC(client, '1', { reference: '2026-12-17', ans: 1 });
  assert.equal(court.length, 20);
});

test('Investor Day ancien (rang 21) : lu, prioritaire, objectif 2030 retenu malgré un plafond de 1', async () => {
  const client = fabriquerSEC();
  const juge = creerJugeFactice();
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'T', nom: 'T', cik: '1' }, { client, juge, dossierJournaux: dj, plafond: 1, dateReference: '2026-12-17' });
  const d = r.journal.donnees;
  assert.equal(d.documents.length, 21);
  const inv = d.documents.find((x) => x.url.endsWith('form6-kinvestorday.htm'));
  assert.ok(inv.prioritaire && inv.nb_candidats >= 1);
  assert.equal(d.documents.filter((x) => x.prioritaire).length, 1);
  assert.equal(juge.appels.length, 1);
  assert.equal(r.objectifs.length, 1);
  assert.equal(r.objectifs[0].annee_cible, 2030);
  assert.equal(r.objectifs[0].source.date, '2024-11-14');
  assert.deepEqual([d.stats.documents_lus, d.stats.candidats_envoyes], [21, 1]);
  assert.ok(d.stats.candidats_trouves > 1);
  const md = readFileSync(join(dj, 'T.md'), 'utf8');
  assert.ok(md.includes('PRIORITAIRE'));
  assert.ok(md.includes('<summary>Candidats écartés au pré-tri'));
  assert.match(md, /écarté au pré-tri \(rang 2\)/);
  assert.ok(md.includes('candidats trouvés : ' + d.stats.candidats_trouves));
});

test('documentPrioritaire : nom de fichier ou début du texte', () => {
  assert.ok(documentPrioritaire('https://www.sec.gov/a/form6-kinvestorday.htm', ''));
  assert.ok(documentPrioritaire('https://www.sec.gov/a/x.htm', 'Capital Markets Day 2025 presentation'));
  assert.ok(documentPrioritaire('https://www.sec.gov/a/x.htm', 'Our 2030 ambitions'));
  assert.ok(!documentPrioritaire('https://www.sec.gov/a/form6-kquarterlyfilings.htm', 'Quarterly results'));
});

test('pré-tri : long terme > document prioritaire > score > date ; doublons écartés ; plafond', () => {
  const c = (metrique, score, annee, horizon = null, v = 1) => ({ metrique, score, annee_cible: annee, horizon, valeur_min: v, valeur_max: v, unite: '%', position: { bloc: 0 } });
  const e = (doc, docIdx, cand) => ({ doc, docIdx, cand });
  const recent = { date: '2026-10-01', prioritaire: false };
  const ancien = { date: '2024-11-14', prioritaire: true };
  const entrees = [
    e(recent, 0, c('marge', 12, 2026)), // année en cours, score élevé
    e(recent, 0, c('roic', 6, 2030)), // long terme, doc non prioritaire
    e(ancien, 1, c('cagr', 5, 2030)), // long terme, doc prioritaire
    e(recent, 0, c('croissance', 7, null, '3-5 years')), // horizon pluriannuel
    e(recent, 2, c('roic', 6, 2030)), // doublon exact
  ];
  const { retenus, ecartes } = preTrier(entrees, 3);
  assert.deepEqual(retenus.map((x) => x.cand.metrique), ['cagr', 'croissance', 'roic']);
  assert.deepEqual(ecartes.map((x) => [x.cand.metrique, x.motif]), [['roic', 'doublon d’un candidat mieux classé'], ['marge', 'écarté au pré-tri']]);
  assert.deepEqual(ecartes.map((x) => x.rang), [4, 5]);
  assert.equal(PLAFOND_JUGE, 40);
});

// ---------------------------------------------------------------- fourchettes

test('fourchettes : between/from/to/de à/zwischen/entre y = UNE valeur min-max', () => {
  const cas = [
    ['between 44 and 45%', 44, 45, '%', null],
    ['between €44 billion and €45 billion', 44, 45, 'Md', 'EUR'],
    ['from 5 to 8%', 5, 8, '%', null],
    ['10 to 12%', 10, 12, '%', null],
    ['€10-12bn', 10, 12, 'Md', 'EUR'],
    ['de 5 à 8 %', 5, 8, '%', null],
    ['zwischen 5 und 8 Prozent', 5, 8, '%', null],
    ['entre 5 y 8 %', 5, 8, '%', null],
    ['entre 20 et 25 millions', 20, 25, 'M', null],
  ];
  for (const [t, min, max, unite, devise] of cas) {
    const v = extraireValeurs(t);
    assert.equal(v.length, 1, t + ' -> ' + v.length + ' valeur(s)');
    assert.deepEqual([v[0].min, v[0].max, v[0].unite, v[0].devise], [min, max, unite, devise], t);
  }
  // sans « between », « and » ne forme pas de fourchette
  assert.equal(extraireValeurs('revenue of 10% and 12% growth').length, 2);
});

test('phrase ASML : un seul candidat chiffre_affaires 44-45 Md EUR 2026 et marge_brute 56 % sans devise', () => {
  const t = '99.1 “ASML reports €11.7 billion total net sales and €5.0 billion net income in Q3 2026. Full-year 2026 total net sales expected to be between €44 billion and €45 billion, with a gross margin around 56%", press release dated October 14, 2026';
  const { candidats } = extraire(t, { dateDocument: '2026-10-14' });
  const ca = candidats.filter((c) => c.metrique === 'chiffre_affaires');
  const mb = candidats.filter((c) => c.metrique === 'marge_brute');
  assert.equal(ca.length, 1);
  assert.deepEqual([ca[0].valeur_min, ca[0].valeur_max, ca[0].unite, ca[0].devise, ca[0].annee_cible], [44, 45, 'Md', 'EUR', 2026]);
  assert.equal(mb.length, 1);
  assert.deepEqual([mb[0].valeur_min, mb[0].valeur_max, mb[0].unite, mb[0].devise], [56, 56, '%', null]);
  assert.equal(candidats.filter((c) => c.valeur_min === 45).length, 0);
});

// ------------------------------------------------------- cohérence métrique/unité

test('cohérence : % pour marges/croissance/TCAC/ROIC, montant+devise pour CA/EBIT/FCF, BPA en devise', () => {
  assert.equal(verifierCoherence({ metrique: 'marge_brute', unite: 'Md', devise: 'EUR' }).raison, 'autre_metrique');
  assert.equal(verifierCoherence({ metrique: 'cagr', unite: 'aucune', devise: null }).ok, false);
  assert.equal(verifierCoherence({ metrique: 'roic', unite: '%', devise: null }).ok, true);
  assert.equal(verifierCoherence({ metrique: 'chiffre_affaires', unite: '%', devise: null }).ok, false);
  assert.equal(verifierCoherence({ metrique: 'fcf', unite: 'Md', devise: null }).ok, false);
  assert.equal(verifierCoherence({ metrique: 'ebit', unite: 'M', devise: 'USD' }).ok, true);
  assert.equal(verifierCoherence({ metrique: 'bpa', unite: 'aucune', devise: 'EUR' }).ok, true);
  assert.equal(verifierCoherence({ metrique: 'bpa', unite: 'Md', devise: 'EUR' }).ok, false);
  const pct = verifierCoherence({ metrique: 'marge_brute', unite: '%', devise: 'EUR' });
  assert.ok(pct.ok);
  assert.equal(pct.devise, null);
});

const blocsMarge = () => {
  const t = 'We target a gross margin of 56% by 2030.';
  const ex = extraire(t, { dateDocument: '2026-01-01' });
  return { blocs: ex.blocs, cand: ex.candidats[0], candidats: ex.candidats };
};

test('juge qui corrige une marge en Md EUR : rejet autre_metrique, sans boucle d’élargissement', async () => {
  const { blocs, cand, candidats } = blocsMarge();
  assert.equal(cand.metrique, 'marge_brute');
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 56, valeur_max: 56, unite: 'Md', devise: 'EUR', annee: 2030 }) });
  const r = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: '2026-01-01' });
  assert.equal(r.decision, 'rejete');
  assert.equal(r.raison, 'autre_metrique');
  assert.equal(juge.appels.length, 1);
  assert.match(r.etapes[0].note, /incohérence métrique\/unité/);
});

test('juge qui ajoute une devise à un pourcentage : devise retirée', async () => {
  const { blocs, cand, candidats } = blocsMarge();
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 56, valeur_max: 56, unite: '%', devise: 'EUR', annee: 2030 }) });
  const r = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: '2026-01-01' });
  assert.equal(r.decision, 'corrige');
  assert.equal(r.objectif.devise, null);
  assert.equal(r.objectif.unite, '%');
});

// -------------------------------------------------------------- dédoublonnage

const obj = (v, date, statut = 'confirme', metrique = 'chiffre_affaires', annee = 2030) => ({ metrique, valeur_min: v, valeur_max: v, unite: 'Md', devise: 'EUR', annee_cible: annee, horizon: null, statut, source: { type: '6-K', date, url: 'https://www.sec.gov/x/' + date }, extrait: 'e', _idj: 'id' + v });

test('dédoublonnage : même (métrique, année) -> document le plus récent (cas Rheinmetall)', () => {
  const { gardes, remplaces } = dedoublonnerParDate([obj(40, '2024-03-01'), obj(50, '2026-03-01'), obj(7, '2025-01-01', 'confirme', 'ebit'), obj(45, '2025-01-01', 'confirme', 'chiffre_affaires', 2028)]);
  assert.deepEqual(gardes.map((o) => o.valeur_min), [50, 7, 45]);
  assert.equal(remplaces.length, 1);
  // un objectif confirmé n'est pas remplacé par un incertain plus récent
  const r2 = dedoublonnerParDate([obj(40, '2024-03-01'), obj(50, '2026-03-01', 'incertain')]);
  assert.equal(r2.gardes.length, 2);
});

test('pipeline : objectif révisé -> version récente gardée, « remplacé par une version plus récente » journalisé', async () => {
  const docs = [
    { type: '8-K', date: '2025-03-01', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm', texte: 'By 2030, we aim to reach net sales of €40–44bn.' },
    { type: '8-K', date: '2026-03-01', url: 'https://www.sec.gov/Archives/edgar/data/1/3/b.htm', texte: 'By 2030, we aim to reach net sales of €50–60bn.' },
  ];
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'R', nom: 'R', cik: '1' }, { client: null, juge: creerJugeFactice(), documents: docs, dossierJournaux: dj });
  assert.equal(r.objectifs.length, 1);
  assert.deepEqual([r.objectifs[0].valeur_min, r.objectifs[0].valeur_max, r.objectifs[0].source.date], [50, 60, '2026-03-01']);
  assert.ok(!('_idj' in r.objectifs[0]));
  const md = readFileSync(join(dj, 'R.md'), 'utf8');
  assert.ok(md.includes('remplacé par une version plus récente'));
});

// ---------------------------------------------------------------------- taille

test('taille : limite 60 Mo ; HTML trop gros tronqué (et signalé), PDF/JSON refusés', async () => {
  assert.equal(TAILLE_MAX_DOC, 60 * 1024 * 1024);
  const gros = '<p>' + 'a'.repeat(100) + '</p>';
  const client = creerClient({ fetch: async () => rep(gros), dormir: async () => {}, tailleMax: 50 });
  await assert.rejects(client.texte('https://www.sec.gov/a.htm'), /trop volumineux/);
  const r = await client.texteBorne('https://www.sec.gov/a.htm');
  assert.equal(r.tronque, true);
  assert.equal(r.texte.length, 50);
  const lu = await lireDocument(client, { url: 'https://www.sec.gov/a.htm' });
  assert.equal(lu.tronque, true);
  const petit = await lireDocument(creerClient({ fetch: async () => rep('<p>ok</p>'), dormir: async () => {} }), { url: 'https://www.sec.gov/a.htm' });
  assert.deepEqual([petit.texte, petit.tronque], ['ok', false]);
  await assert.rejects(client.binaire('https://www.sec.gov/a.pdf'), /trop volumineux/);
});

test('taille : lecture en flux, arrêt à la limite', async () => {
  const morceaux = [new Uint8Array(30).fill(97), new Uint8Array(30).fill(98), new Uint8Array(30).fill(99)];
  let annule = false;
  const body = { getReader: () => { let i = 0; return { read: async () => (i < morceaux.length ? { done: false, value: morceaux[i++] } : { done: true }), cancel: async () => { annule = true; } }; } };
  const client = creerClient({ fetch: async () => ({ ok: true, status: 200, headers: { get: () => '90' }, body }), dormir: async () => {}, tailleMax: 50 });
  const r = await client.texteBorne('https://www.sec.gov/a.htm');
  assert.equal(r.texte.length, 50);
  assert.ok(r.tronque && annule);
});

test('pipeline : document tronqué signalé dans le journal', async () => {
  const client = creerClient({ fetch: async () => rep('<p>By 2030, we aim to reach net sales of €44–60bn. ' + 'x'.repeat(500) + '</p>'), dormir: async () => {}, tailleMax: 200 });
  const r2 = await traiterEntreprise({ symbole: 'G', nom: 'G', cik: '1' }, { client, juge: creerJugeFactice(), documents: [{ type: '20-F', date: '2026-02-25', url: 'https://www.sec.gov/Archives/edgar/data/1/2/gros.htm' }] });
  assert.equal(r2.journal.donnees.documents[0].tronque, true);
  assert.ok(versMarkdown(r2.journal.terminer()).includes('TRONQUÉ'));
});

test('budget de temps : au-delà, les candidats restants ne sont pas jugés', async () => {
  const client = fabriquerSEC();
  const juge = creerJugeFactice();
  let t = 0;
  const r = await traiterEntreprise({ symbole: 'T', nom: 'T', cik: '1' }, { client, juge, plafond: 5, budgetMs: -1, maintenant: () => (t += 1000), dateReference: '2026-12-17' });
  assert.equal(juge.appels.length, 0);
  assert.ok(r.journal.donnees.notes.some((n) => n.startsWith('Budget de temps du juge atteint')));
});
