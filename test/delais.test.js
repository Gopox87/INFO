import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerClient, lireDocument, pdfVersTexte } from '../src/registres.js';
import { creerJugeLlamaServeur, creerJugeOpenAI, creerJugeFactice } from '../src/juge.js';
import { estDelai } from '../src/delai.js';
import { traiterEntreprise } from '../src/pipeline.js';

const URL_DOC = 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm';
// fetch qui ne répond jamais (mais respecte le signal, comme le vrai fetch).
const fetchMuet = () => new Promise(() => {});
const fetchCorpsMuet = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: fetchMuet, arrayBuffer: fetchMuet });

test('registres : fetch muet => « délai dépassé pour <url> »', async () => {
  const c = creerClient({ fetch: fetchMuet, delaiMs: 0, delaiRequeteMs: 30 });
  await assert.rejects(() => c.texte(URL_DOC), (e) => estDelai(e) && e.message === 'délai dépassé pour ' + URL_DOC);
});

test('registres : corps jamais lu (arrayBuffer / text) => délai', async () => {
  const c = creerClient({ fetch: fetchCorpsMuet, delaiMs: 0, delaiRequeteMs: 30 });
  await assert.rejects(() => c.binaire(URL_DOC), /délai dépassé pour/);
  await assert.rejects(() => c.texte(URL_DOC), /délai dépassé pour/);
});

test('registres : le signal est transmis au fetch', async () => {
  let signal = null;
  const c = creerClient({ fetch: (u, o) => { signal = o.signal; return fetchMuet(); }, delaiMs: 0, delaiRequeteMs: 20 });
  await assert.rejects(() => c.texte(URL_DOC), /délai dépassé/);
  assert.ok(signal && signal.aborted);
});

test('registres : requête rapide non affectée', async () => {
  const c = creerClient({ fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => 'ok' }), delaiMs: 0, delaiRequeteMs: 1000 });
  assert.equal(await c.texte(URL_DOC), 'ok');
});

test('PDF : trop de pages refusé, extraction muette bornée', async () => {
  const importerLong = async () => ({ getDocumentProxy: async () => ({ numPages: 999 }), extractText: async () => ({ text: 'x' }) });
  await assert.rejects(() => pdfVersTexte(new Uint8Array(1), { importer: importerLong, maxPages: 10 }), /PDF trop long/);
  const importerMuet = async () => ({ getDocumentProxy: fetchMuet, extractText: fetchMuet });
  await assert.rejects(() => pdfVersTexte(new Uint8Array(1), { importer: importerMuet, delaiPdfMs: 30 }), /délai dépassé/);
});

test('juges llama-server et OpenAI : fetch muet => délai', async () => {
  const cand = { metrique: 'm', valeur_min: 1, valeur_max: 1, unite: '%', devise: null, annee_cible: 2030, horizon: null };
  for (const j of [creerJugeLlamaServeur({ fetch: fetchMuet, delaiMs: 30 }), creerJugeOpenAI({ fetch: fetchMuet, delaiMs: 30 })]) {
    await assert.rejects(() => j.evaluer({ contexte: 'x 2030', candidat: cand, dateDocument: null }), estDelai);
    await assert.rejects(() => j.evaluerGroupe({ contexte: 'x 2030', candidats: [cand, cand], dateDocument: null }), estDelai);
  }
});

const PARAGRAPHE = 'By 2030, we aim to reach net sales of €44–60bn, an operating margin of 20–25% and free cash flow of €5bn.';
const DOCS = [{ type: '8-K', date: '2025-02-10', url: URL_DOC, texte: '# Ambitions\n\n' + PARAGRAPHE }];
const ENT = { symbole: 'TEST', nom: 'Test', cik: '1', lei: null };
const GENERE = '2025-03-01T00:00:00Z';

test('pipeline : délai du juge sur un groupe => échecs journalisés, pas de repli ni d’élargissement', async () => {
  let appels = 0;
  const juge = {
    nom: 'muet',
    async evaluer() { appels++; throw Object.assign(new Error('délai dépassé pour le juge'), { code: 'DELAI' }); },
    async evaluerGroupe() { appels++; throw Object.assign(new Error('délai dépassé pour le juge'), { code: 'DELAI' }); },
  };
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS, genereLe: GENERE });
  assert.equal(appels, 1);
  const cs = r.journal.donnees.candidats;
  assert.ok(cs.length >= 3);
  for (const c of cs) assert.equal(c.decision, 'echec');
  assert.equal(r.objectifs.length, 0);
});

test('pipeline : délai du juge sur un candidat seul => un seul appel, décision echec', async () => {
  let appels = 0;
  const juge = { nom: 'muet', async evaluer() { appels++; throw Object.assign(new Error('délai'), { code: 'DELAI' }); } };
  const docs = [{ ...DOCS[0], texte: '# Ambitions\n\nBy 2030, we aim to reach an operating margin of 25%.' }];
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: docs, genereLe: GENERE });
  assert.equal(appels, r.journal.donnees.candidats.length);
  assert.ok(r.journal.donnees.candidats.every((c) => c.decision === 'echec' && c.etapes.length === 1));
});

test('pipeline : budget du juge contrôlé aussi entre les élargissements', async () => {
  let t = 0;
  const juge = creerJugeFactice({ scenario: () => { t += 1000; return { verdict: 'contexte_insuffisant', raison: 'aucune' }; } });
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS, genereLe: GENERE, maintenant: () => t, budgetMs: 1500 });
  assert.ok(juge.appels.length <= 3, 'appels : ' + juge.appels.length);
  assert.ok(r.journal.donnees.notes.some((n) => n.includes('Budget de temps du juge atteint')));
  assert.ok(r.journal.donnees.candidats.some((c) => c.decision === 'interrompu'));
});

test('pipeline : délai global dépassé => arrêt propre, journal partiel écrit', async () => {
  let t = 0;
  const juge = creerJugeFactice({ scenario: () => { t += 1000; return { verdict: 'contexte_insuffisant', raison: 'aucune' }; } });
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS, genereLe: GENERE, maintenant: () => t, delaiGlobalMs: 1500, budgetMs: 1e9 });
  assert.equal(r.journal.donnees.interruption.startsWith('délai global dépassé'), true);
  assert.ok(r.journal.donnees.notes.some((n) => n.includes('délai global dépassé')));
  assert.ok(juge.appels.length <= 3);
});

test('pipeline : délai global dépassé pendant la lecture des documents', async () => {
  let t = 0;
  const client = {
    async texteBorne() { t += 1000; return { texte: '# A\n\n' + PARAGRAPHE, tronque: false }; },
    async binaire() { throw new Error('non utilisé'); },
  };
  const docs = [1, 2, 3, 4].map((i) => ({ type: '8-K', date: '2025-02-10', url: 'https://www.sec.gov/Archives/edgar/data/1/2/d' + i + '.htm' }));
  const r = await traiterEntreprise(ENT, { client, juge: creerJugeFactice(), documents: docs, genereLe: GENERE, maintenant: () => t, delaiGlobalMs: 1500 });
  const d = r.journal.donnees;
  assert.ok(d.interruption && d.interruption.includes('délai global dépassé'));
  assert.equal(d.documents.length, 4);
  assert.ok(d.documents.some((x) => x.erreur && x.erreur.includes('délai global dépassé')));
});

test('pipeline : document dont la lecture dépasse le délai => ignoré et journalisé, l’entreprise continue', async () => {
  const client = creerClient({ fetch: fetchMuet, delaiMs: 0, delaiRequeteMs: 20 });
  const docs = [{ type: '8-K', date: '2025-02-10', url: URL_DOC }, DOCS[0]];
  const r = await traiterEntreprise(ENT, { client, juge: creerJugeFactice(), documents: docs, genereLe: GENERE });
  assert.match(r.journal.donnees.documents[0].erreur, /délai dépassé pour/);
  assert.ok(r.objectifs.length >= 1);
});
