// Tests synthétiques (aucun réseau) : pièces annexes, pagination submissions, périmé, familles, hors sujet, année cible, incertain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerClient, listerDocumentsSEC, piecesDepuisIndex } from '../src/registres.js';
import { extraire, raisonExclusion } from '../src/extracteur.js';
import { traiterEntreprise, dedoublonnerParDate } from '../src/pipeline.js';
import { creerJugeFactice, SYSTEME, RAISONS, construirePrompt } from '../src/juge.js';
import { famille, metriqueConnue } from '../src/familles.js';
import { RAISONS_REJET } from '../src/elargissement.js';

const rep = (corps) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => (typeof corps === 'string' ? corps : JSON.stringify(corps)), arrayBuffer: async () => new ArrayBuffer(0) });
const BASE = 'https://www.sec.gov/Archives/edgar/data/1/';

// ---------------------------------------------------------------- 1. pièces annexes

test('pièces : tous les .htm/.html/.pdf utiles, sans XBRL/images/principal, plafond 10, type EX-99 ou PIECE', () => {
  const noms = ['form6-kinvestorday.htm', 'R1.htm', 'R2.htm', 'asml-20241114_lab.xml', 'asml_pre.xml', 'FilingSummary.xml', 'a.xsd', 'logo.jpg', 'deck.pdf', 'speech.htm', 'ex99-1.htm', '0001-index.htm', 'Financial_Report.xlsx', 'gros.pdf'];
  const items = noms.map((name) => ({ name, size: name === 'gros.pdf' ? String(20 * 1024 * 1024) : '1000' }));
  const p = piecesDepuisIndex(items, 'form6-kinvestorday.htm');
  assert.deepEqual(p, [{ nom: 'ex99-1.htm', type: 'EX-99' }, { nom: 'deck.pdf', type: 'PIECE' }, { nom: 'speech.htm', type: 'PIECE' }]);
  const beaucoup = Array.from({ length: 30 }, (_, i) => ({ name: 'p' + i + '.htm' }));
  assert.equal(piecesDepuisIndex(beaucoup, 'x.htm').length, 10);
  // .txt seulement s'il n'y a rien d'autre
  assert.deepEqual(piecesDepuisIndex([{ name: 'x.txt' }, { name: 'a.htm' }], 'p.htm').map((x) => x.nom), ['a.htm']);
  assert.deepEqual(piecesDepuisIndex([{ name: 'x.txt' }], 'p.htm').map((x) => x.nom), ['x.txt']);
});

test('pièces : listerDocumentsSEC prend les pièces d\'un 6-K couverture (parent mémorisé)', async () => {
  const acc = '0000000001-24-000001';
  const dossier = BASE + acc.replace(/-/g, '') + '/';
  const fetch = async (url) => {
    if (url.endsWith('CIK0000000001.json')) return rep({ filings: { recent: { form: ['6-K'], filingDate: ['2024-11-14'], accessionNumber: [acc], primaryDocument: ['form6-kinvestorday.htm'] } } });
    if (url === dossier + 'index.json') return rep({ directory: { item: [{ name: 'form6-kinvestorday.htm' }, { name: 'R1.htm' }, { name: 'strategie.htm' }] } });
    throw new Error('URL inattendue ' + url);
  };
  const docs = await listerDocumentsSEC(creerClient({ fetch, dormir: async () => {} }), '1', { reference: '2026-12-17' });
  assert.equal(docs.length, 2);
  assert.equal(docs[1].type, 'PIECE');
  assert.equal(docs[1].url, dossier + 'strategie.htm');
  assert.equal(docs[1].parent, dossier + 'form6-kinvestorday.htm');
});

test('pièces : héritent de la priorité « Investor Day » du dépôt parent', async () => {
  const parent = BASE + '1/form6-kinvestorday.htm';
  const docs = [
    { type: '6-K', date: '2024-11-14', url: parent, texte: 'Cover page.' },
    { type: 'PIECE', date: '2024-11-14', url: BASE + '1/deck.htm', texte: 'By 2030, we target net sales of €44–60bn.', parent },
  ];
  const r = await traiterEntreprise({ symbole: 'P', nom: 'P', cik: '1' }, { client: null, juge: creerJugeFactice(), documents: docs, dateReference: '2026-01-01' });
  assert.ok(r.journal.donnees.documents[1].prioritaire);
  assert.equal(r.objectifs.length, 1);
  assert.equal(r.objectifs[0].source.type, 'autre');
});

// ---------------------------------------------------------------- 2. pagination submissions

test('submissions : dépôts de filings.files[] chargés si la fenêtre n\'est pas couverte (cas AMD)', async () => {
  const acc = (n) => '0000000002-25-' + String(n).padStart(6, '0');
  const appels = [];
  const fetch = async (url) => {
    appels.push(url);
    if (url.endsWith('CIK0000000002.json'))
      return rep({ filings: { recent: { form: ['4', '8-K'], filingDate: ['2026-12-01', '2026-11-01'], accessionNumber: [acc(1), acc(2)], primaryDocument: ['x.xml', 'r.htm'] }, files: [
        { name: 'CIK0000000002-submissions-001.json', filingFrom: '2020-01-01', filingTo: '2026-02-01' },
        { name: 'CIK0000000002-submissions-002.json', filingFrom: '2001-01-01', filingTo: '2019-12-31' },
      ] } });
    if (url.endsWith('-submissions-001.json')) return rep({ form: ['8-K', '8-K/A', '10-K'], filingDate: ['2025-11-11', '2025-11-20', '2025-02-05'], accessionNumber: [acc(3), acc(4), acc(5)], primaryDocument: ['fad.htm', 'fada.htm', 'k.htm'] });
    if (url.endsWith('/index.json')) return rep({ directory: { item: [] } });
    throw new Error('URL inattendue ' + url);
  };
  const docs = await listerDocumentsSEC(creerClient({ fetch, dormir: async () => {} }), '2', { reference: '2026-12-17' });
  assert.ok(docs.some((d) => d.url.endsWith('/fad.htm') && d.date === '2025-11-11'));
  assert.ok(docs.some((d) => d.url.endsWith('/fada.htm') && d.type === '8-K'), '8-K/A lu comme 8-K');
  assert.ok(docs.some((d) => d.url.endsWith('/k.htm') && d.type === '10-K'));
  assert.ok(!appels.some((u) => u.endsWith('-submissions-002.json')), 'fichier antérieur à la fenêtre ignoré');
  assert.ok(docs.every((d, i) => i === 0 || docs[i - 1].date >= d.date || d.parent), 'trié du plus récent au plus ancien');
});

// ---------------------------------------------------------------- 3. périmé

test('périmé : année cible < année de référence écartée (journal), année en cours conservée', async () => {
  const docs = [{ type: '8-K', date: '2024-03-01', url: BASE + '2/a.htm', texte: 'By 2025, we target net sales of €40bn.\n\nBy 2026, we aim to reach EBITDA of €7bn.\n\nBy 2030, we target free cash flow of €9bn.' }];
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'X', nom: 'X', cik: '1' }, { client: null, juge: creerJugeFactice(), documents: docs, dossierJournaux: dj, dateReference: '2026-06-01' });
  const annees = r.objectifs.map((o) => o.annee_cible).sort();
  assert.ok(!annees.includes(2025));
  assert.ok(annees.includes(2026) && annees.includes(2030));
  const peri = r.journal.donnees.candidats.filter((c) => /périmé/.test(c.statut_final || ''));
  assert.equal(peri.length, 1);
  assert.equal(peri[0].valeurs.annee_cible, 2025);
});

// ---------------------------------------------------------------- 4. familles / versions successives

const obj = (metrique, date, annee, extrait = '', unite = 'Md', statut = 'confirme', v = 1) => ({ metrique, valeur_min: v, valeur_max: v, unite, devise: null, annee_cible: annee, horizon: null, statut, source: { type: '6-K', date, url: 'https://www.sec.gov/x/' + date }, extrait, _idj: metrique + date });

test('familles : synonymes normalisés', () => {
  assert.equal(famille({ metrique: 'cagr', extrait: 'sales CAGR of 5%' }), 'croissance_ca');
  assert.equal(famille({ metrique: 'croissance', extrait: 'revenue growth of 5%' }), 'croissance_ca');
  assert.equal(famille({ metrique: 'cagr', extrait: 'EPS CAGR of 20%' }), null);
  assert.equal(famille({ metrique: 'marge', extrait: 'Core operating margin of 40%' }), 'marge_operationnelle');
  assert.equal(famille({ metrique: 'marge_operationnelle', extrait: '' }), 'marge_operationnelle');
  assert.equal(famille({ metrique: 'marge', extrait: 'a margin of 40%' }), null);
  assert.ok(metriqueConnue({ metrique: 'fcf' }));
});

test('versions : 2026–2031 remplace 2025–2030, 2024–2029, 2023–2028 (cas Novartis), même si l\'année cible diffère', () => {
  const liste = [
    obj('cagr', '2023-11-01', 2028, 'sales CAGR of 4%', '%'),
    obj('croissance', '2024-11-01', 2029, 'net sales growth of 5%', '%'),
    obj('cagr', '2025-11-01', 2030, 'sales CAGR 5%', '%'),
    obj('cagr', '2026-11-01', 2031, 'sales CAGR +5%', '%'),
    obj('marge', '2024-11-01', 2029, 'core margin 40%', '%'),
    obj('marge_operationnelle', '2026-11-01', 2029, 'core operating margin 40%', '%'),
  ];
  const { gardes, remplaces } = dedoublonnerParDate(liste);
  assert.equal(remplaces.length, 4);
  assert.deepEqual(gardes.map((o) => o.source.date + o.metrique), ['2026-11-01cagr', '2026-11-01marge_operationnelle']);
});

test('versions : année de fin antérieure, unité ou famille différente, ou incertain => pas de remplacement', () => {
  const ancien = obj('chiffre_affaires', '2024-01-01', 2030, '', 'Md', 'confirme');
  assert.equal(dedoublonnerParDate([ancien, obj('chiffre_affaires', '2025-01-01', 2028)]).gardes.length, 2);
  assert.equal(dedoublonnerParDate([ancien, obj('chiffre_affaires', '2025-01-01', 2032, '', '%')]).gardes.length, 2);
  assert.equal(dedoublonnerParDate([ancien, obj('bpa', '2025-01-01', 2032)]).gardes.length, 2);
  assert.equal(dedoublonnerParDate([ancien, obj('chiffre_affaires', '2025-01-01', 2032, '', 'Md', 'incertain')]).gardes.length, 2);
  assert.equal(dedoublonnerParDate([ancien, obj('chiffre_affaires', '2025-01-01', 2032)]).gardes.length, 1);
});

// ---------------------------------------------------------------- 5. hors sujet

test('hors sujet : rémunération, marché, carnet, trimestriel écartés avant le juge', () => {
  const cas = [
    ['The Annual Incentive pays out 150% of target if revenue reaches €40bn in 2030.', 'remuneration'],
    ['PSUs vest if net sales growth exceeds 5% by 2028.', 'remuneration'],
    ['The semiconductor industry is projected to reach $1 trillion in sales by 2030.', 'marche'],
    ['Estimated pharmaceutical sales of $1,473bn in 2028.', 'marche'],
    ['The total addressable market is expected to reach €60bn by 2030.', 'marche'],
    ['Remaining performance obligations of $200bn expected to be recognized by 2030.', 'carnet'],
    ['Our backlog is expected to reach €40bn by 2030.', 'carnet'],
    ['FY27 Q1 Outlook: revenue of $10bn by 2027.', 'trimestriel'],
    ['We expect revenue of $9bn next quarter in 2027.', 'trimestriel'],
  ];
  for (const [t, raison] of cas) {
    assert.equal(raisonExclusion(t), raison, t);
    const ex = extraire(t, { dateDocument: '2026-03-01' });
    assert.equal(ex.candidats.length, 0, t);
  }
  // sujet = l'entreprise : le marché ne l'exclut pas ; « Capital Markets Day » n'est pas un marché
  assert.equal(raisonExclusion('We target net sales of €44–60bn by 2030 in a growing market.'), null);
  assert.equal(raisonExclusion('At the Capital Markets Day, ASML targets net sales of €44–60bn by 2030.'), null);
  const ok = extraire('By 2030, we target net sales of €44–60bn.', { dateDocument: '2026-03-01' });
  assert.equal(ok.candidats.length, 1);
});

test('hors sujet : exclus tracés, raisons ajoutées au juge, prompt système fixe', async () => {
  const ex = extraire('The semiconductor industry is projected to reach $1 trillion in sales by 2030.', { dateDocument: '2026-03-01' });
  assert.ok(ex.exclus.length >= 1 && ex.exclus[0].raison === 'marche');
  for (const r of ['remuneration', 'marche', 'trimestriel']) {
    assert.ok(RAISONS.includes(r) && RAISONS_REJET.includes(r));
    assert.ok(SYSTEME.includes(r));
  }
  const c = { metrique: 'ebit', valeur_min: 1, valeur_max: 1, unite: 'Md', devise: 'USD', annee_cible: 2030, horizon: null };
  assert.equal(construirePrompt('a', c, '2026-01-01').systeme, construirePrompt('b', c, '2025-01-01').systeme);
  const docs = [{ type: '8-K', date: '2026-03-01', url: BASE + '3/a.htm', texte: 'The Annual Incentive pays out 150% of target if net sales reach €40bn by 2030.' }];
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'H', nom: 'H', cik: '1' }, { client: null, juge: creerJugeFactice(), documents: docs, dossierJournaux: dj, dateReference: '2026-06-01' });
  assert.equal(r.objectifs.length, 0);
  assert.equal(r.journal.donnees.exclus[0].raison, 'remuneration');
});

// ---------------------------------------------------------------- 6. année cible

test('année cible : celle de la phrase (« by 2030 »), pas une année de départ ; puis paragraphe ; puis titre', () => {
  const d = { dateDocument: '2024-05-21' };
  const a = extraire('From 2026 onwards, AstraZeneca has the ambition of a mid-30s percentage Core operating margin by 2030.', d);
  assert.equal(a.candidats[0].annee_cible, 2030);
  const b = extraire('AstraZeneca has the ambition of a mid-30s percentage Core operating margin. This is expected to be delivered by 2030.', d);
  assert.equal(b.candidats[0].annee_cible, 2030);
  const c = extraire('# Ambitions 2030\n\nAstraZeneca has the ambition of a mid-30s percentage Core operating margin.', d);
  assert.equal(c.candidats[0].annee_cible, 2030);
  // l'année de la phrase l'emporte sur celle du titre
  const e = extraire('# Ambitions 2035\n\nAstraZeneca has the ambition of a mid-30s percentage Core operating margin by 2030.', d);
  assert.equal(e.candidats[0].annee_cible, 2030);
});

// ---------------------------------------------------------------- 7. incertain

test('incertain : publié seulement si famille connue, hors sujet exclu, score >= seuil ; sinon journal seul', async () => {
  const incertain = creerJugeFactice({ scenario: () => ({ verdict: 'contexte_insuffisant', raison: 'aucune', valeur_min: null, valeur_max: null, unite: null, devise: null, annee: null }) });
  const docs = [
    { type: '8-K', date: '2026-03-01', url: BASE + '4/a.htm', texte: 'By 2030, we aim to reach a CAGR of 20%.\n\nBy 2030, we target free cash flow of €9bn.' },
  ];
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise({ symbole: 'I', nom: 'I', cik: '1' }, { client: null, juge: incertain, documents: docs, dossierJournaux: dj, dateReference: '2026-06-01' });
  assert.ok(r.objectifs.every((o) => o.statut === 'incertain' && metriqueConnue(o)), JSON.stringify(r.objectifs.map((o) => o.metrique)));
  assert.ok(!r.objectifs.some((o) => o.metrique === 'cagr'));
  assert.ok(r.journal.donnees.candidats.some((c) => /incertain non publié/.test(c.statut_final || '')));
});
