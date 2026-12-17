import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { traiterEntreprise, grouperParParagraphe } from '../src/pipeline.js';
import { extraire } from '../src/extracteur.js';
import {
  creerJugeFactice, creerJugeOpenAI, creerJugeLlamaServeur, construirePrompt, construirePromptGroupe,
  normaliserSortieGroupe, SYSTEME, SCHEMA_JUGE,
} from '../src/juge.js';
import { creerJournal, lireJournaux, ecrireResume } from '../src/journal.js';
import { analyserArguments, creerJugeDepuisEnv } from '../src/lancement.js';

const PARAGRAPHE = 'By 2030, we aim to reach net sales of €44–60bn, an operating margin of 20–25% and free cash flow of €5bn.';
const DOCS = [{ type: '8-K', date: '2025-02-10', url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm', texte: '# Ambitions\n\n' + PARAGRAPHE }];
const ENT = { symbole: 'TEST', nom: 'Test', cik: '1', lei: null };

test('groupage : 3 candidats du même paragraphe => 1 appel, 3 entrées de journal', async () => {
  const { candidats } = extraire(DOCS[0].texte, { dateDocument: '2025-02-10' });
  assert.ok(candidats.length >= 3, 'le paragraphe de test doit donner au moins 3 candidats');
  const juge = creerJugeFactice();
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS, genereLe: '2025-03-01T00:00:00Z' });
  assert.equal(juge.appels.length, 1, 'un seul appel du juge');
  assert.ok(juge.appels[0].candidats.length >= 3);
  const entrees = r.journal.donnees.candidats;
  assert.equal(entrees.length, juge.appels[0].candidats.length);
  for (const c of entrees) assert.equal(c.groupe, entrees.length);
  assert.ok(r.objectifs.length >= 1, 'chaque verdict suit le chemin habituel');
});

test('journal : « jugé en groupe de N » dans le markdown', async () => {
  const dj = mkdtempSync(join(tmpdir(), 'j-'));
  const r = await traiterEntreprise(ENT, { client: null, juge: creerJugeFactice(), documents: DOCS, dossierJournaux: dj });
  const n = r.journal.donnees.candidats.length;
  assert.ok(readFileSync(join(dj, 'TEST.md'), 'utf8').includes('jugé en groupe de ' + n));
});

test('groupage : un verdict contexte_insuffisant est élargi individuellement', async () => {
  const juge = creerJugeFactice({ scenario: ({ candidat, appel }) => (appel === 1 ? { verdict: 'contexte_insuffisant', raison: 'aucune' } : { verdict: 'valide', raison: 'aucune' }) });
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS });
  const n = r.journal.donnees.candidats.length;
  assert.ok(juge.appels.length > 1, 'appels d’élargissement individuels après le groupe');
  assert.ok(juge.appels.slice(1).every((a) => !a.candidats), 'les appels suivants sont par candidat');
  assert.equal(r.journal.donnees.candidats.length, n);
});

test('juge sans mode groupe : repli, un appel par candidat', async () => {
  const f = creerJugeFactice();
  const juge = { nom: 'simple', evaluer: f.evaluer };
  const r = await traiterEntreprise(ENT, { client: null, juge, documents: DOCS });
  assert.ok(r.journal.donnees.candidats.length >= 3);
  assert.ok(r.journal.donnees.candidats.every((c) => c.groupe === null));
  assert.equal(f.appels.length, r.journal.donnees.candidats.length);
});

test('grouperParParagraphe : même document + même bloc, taille bornée, ordre conservé', () => {
  const e = (docIdx, bloc, rang) => ({ docIdx, cand: { position: { bloc } }, rang });
  const g = grouperParParagraphe([e(0, 1, 1), e(0, 2, 2), e(0, 1, 3), e(1, 1, 4), e(0, 1, 5)], 2);
  assert.deepEqual(g.map((x) => x.map((y) => y.rang)), [[1, 3], [2], [4], [5]]);
});

test('normaliserSortieGroupe : numéros manquants ou malformés => contexte_insuffisant', () => {
  const ok = { numero: 2, verdict: 'valide', raison: 'aucune', valeur_min: null, valeur_max: null, unite: null, devise: null, annee: null };
  const r = normaliserSortieGroupe(JSON.stringify({ resultats: [ok, { numero: 9, verdict: 'valide' }] }), 3);
  assert.deepEqual(r.map((x) => x.verdict), ['contexte_insuffisant', 'valide', 'contexte_insuffisant']);
  assert.deepEqual(normaliserSortieGroupe('n’importe quoi', 2).map((x) => x.verdict), ['contexte_insuffisant', 'contexte_insuffisant']);
});

test('préfixe du prompt identique entre deux appels (cache llama-server)', () => {
  const a = construirePrompt('texte A', { metrique: 'x', valeur_min: 1 }, '2025-01-01');
  const b = construirePrompt('autre texte B', { metrique: 'y', valeur_min: 2 }, '2024-05-05');
  const g = construirePromptGroupe('texte C', [{ metrique: 'z' }, { metrique: 'w' }], null);
  const debut = '<|im_start|>system\n' + SYSTEME + '<|im_end|>\n<|im_start|>user\n';
  for (const p of [a, b, g]) assert.ok(p.complet.startsWith(debut));
  assert.equal(a.systeme, b.systeme);
  assert.ok(g.user.includes('Candidat 1 :') && g.user.includes('Candidat 2 :'));
  assert.ok(!SYSTEME.includes('texte A'));
});

test('llama-server : cache_prompt true, mode groupe avec schéma de tableau', async () => {
  const corps = [];
  const f = async (url, init) => {
    corps.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ content: '{"resultats":[]}' }) };
  };
  const j = creerJugeLlamaServeur({ fetch: f });
  await j.evaluer({ contexte: 'x', candidat: { metrique: 'm' }, dateDocument: null });
  const r = await j.evaluerGroupe({ contexte: 'x', candidats: [{ metrique: 'a' }, { metrique: 'b' }], dateDocument: null });
  assert.equal(corps[0].cache_prompt, true);
  assert.equal(corps[1].cache_prompt, true);
  assert.equal(corps[1].json_schema.properties.resultats.maxItems, 2);
  assert.equal(r.length, 2);
});

test('juge OpenAI : forme de la requête (chat/completions, json_schema, temperature 0, seed)', async () => {
  let url, corps;
  const f = async (u, init) => {
    url = u;
    corps = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"verdict":"valide","raison":"aucune","valeur_min":null,"valeur_max":null,"unite":null,"devise":null,"annee":null}' } }] }) };
  };
  const j = creerJugeOpenAI({ url: 'http://127.0.0.1:1234/', modele: 'qwen2.5-7b-instruct', fetch: f });
  const r = await j.evaluer({ contexte: 'ctx', candidat: { metrique: 'm' }, dateDocument: null });
  assert.equal(r.verdict, 'valide');
  assert.equal(url, 'http://127.0.0.1:1234/v1/chat/completions');
  assert.equal(corps.temperature, 0);
  assert.equal(corps.seed, 42);
  assert.equal(corps.model, 'qwen2.5-7b-instruct');
  assert.equal(corps.response_format.type, 'json_schema');
  assert.deepEqual(corps.response_format.json_schema.schema, SCHEMA_JUGE);
  assert.deepEqual(corps.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(corps.messages[0].content, SYSTEME);
});

test('juge OpenAI : URL non locale refusée', () => {
  for (const u of ['http://exemple.org', 'https://127.0.0.1:1234', 'http://127.0.0.1.evil.com', 'http://localhost@evil.com', 'http://192.168.1.5:1234']) {
    assert.throws(() => creerJugeOpenAI({ url: u, modele: 'm' }), /local/, u);
  }
  assert.doesNotThrow(() => creerJugeOpenAI({ url: 'http://localhost:11434', modele: 'm' }));
});

test('juge OpenAI : réponse malformée => contexte_insuffisant', async () => {
  for (const json of [{ choices: [{ message: { content: 'pas du json' } }] }, {}, { choices: [] }]) {
    const j = creerJugeOpenAI({ fetch: async () => ({ ok: true, status: 200, json: async () => json }) });
    const r = await j.evaluer({ contexte: 'x', candidat: { metrique: 'm' }, dateDocument: null });
    assert.equal(r.verdict, 'contexte_insuffisant');
    const g = await j.evaluerGroupe({ contexte: 'x', candidats: [{ metrique: 'a' }, { metrique: 'b' }], dateDocument: null });
    assert.deepEqual(g.map((x) => x.verdict), ['contexte_insuffisant', 'contexte_insuffisant']);
  }
});

test('résumé : régénéré à partir de plusieurs journaux JSON', () => {
  const d = mkdtempSync(join(tmpdir(), 'j-'));
  for (const s of ['BBB', 'AAA']) {
    const j = creerJournal(s);
    j.documents([{ type: '8-K', date: '2025-01-01', url: 'https://www.sec.gov/x', nb_caracteres: 10 }]);
    j.ecrire(d);
  }
  writeFileSync(join(d, 'autre.json'), '{"pas":"un journal"}');
  const journaux = lireJournaux(d);
  assert.deepEqual(journaux.map((x) => x.symbole), ['AAA', 'BBB']);
  ecrireResume(d, journaux);
  const md = readFileSync(join(d, 'RESUME.md'), 'utf8');
  assert.ok(md.includes('Entreprises traitées : 2') && md.includes('| AAA |') && md.includes('| BBB |'));
});

test('--sortie : resultats et journaux dans le dossier donné', async () => {
  const a = analyserArguments(['node', 'lancer.js', '--symboles', 'ASML', '--sortie', '/tmp/cmp-a'], {}, '/depot');
  assert.deepEqual(a, { symboles: ['ASML'], dossierResultats: '/tmp/cmp-a/resultats', dossierJournaux: '/tmp/cmp-a/journaux' });
  const b = analyserArguments(['node', 'lancer.js'], { SYMBOLES: 'MSFT' }, '/depot');
  assert.equal(b.dossierResultats, '/depot/resultats');
  assert.throws(() => analyserArguments(['node', 'lancer.js', '--symboles', 'ASML', '--sortie'], {}, '/depot'));
  const base = mkdtempSync(join(tmpdir(), 'cmp-'));
  const { dossierResultats, dossierJournaux } = analyserArguments(['node', 'l', '--symboles', 'TEST', '--sortie', base], {}, '/depot');
  await traiterEntreprise(ENT, { client: null, juge: creerJugeFactice(), documents: DOCS, dossierResultats, dossierJournaux });
  assert.ok(existsSync(join(base, 'resultats', 'TEST.json')) && existsSync(join(base, 'journaux', 'TEST.json')));
});

test('JUGE=openai : choix du juge depuis l’environnement', () => {
  assert.equal(creerJugeDepuisEnv({ JUGE: 'openai', JUGE_MODELE: 'm' }).nom, 'openai-local');
  assert.throws(() => creerJugeDepuisEnv({ JUGE: 'openai', JUGE_URL: 'http://exemple.org' }));
  assert.throws(() => creerJugeDepuisEnv({ JUGE: 'bizarre' }));
  assert.equal(creerJugeDepuisEnv({}).nom, 'llama-server');
});
