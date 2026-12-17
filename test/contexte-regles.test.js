// Contexte des règles, année cible, valeur dans le texte, climat, réalisé renforcé, famille croissance du groupe,
// et non-régression du rejeu sur les résultats du run a75ea61 (phrases réelles, aucun réseau).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { raisonFiltre, rejouerObjectifs, texteSansPeriodes, definirHorloge } from '../src/regles.js';

// Tests écrits avant la règle « échu » (runs de 2025) : horloge figée à cette époque (la règle « échu » est testée dans rejeu-f128198.test.js).
definirHorloge(() => new Date('2025-06-30T00:00:00Z'));
import { extraire, contexteRegles } from '../src/extracteur.js';
import { famille } from '../src/familles.js';
import { dedoublonnerParDate } from '../src/pipeline.js';

const o = (metrique, min, max, unite, annee, extrait, date, statut = 'confirme') => ({ metrique, valeur_min: min, valeur_max: max, unite, devise: null, annee_cible: annee, horizon: null, statut, source: { type: 'autre', date, url: 'https://www.sec.gov/x/' + date }, extrait });
const f = (x, ctx = {}) => raisonFiltre(x, x.extrait, { date: x.source.date, ...ctx });

const AZN_TABLE = 'Actual growth 2023 +81% 2022 n/m 2021 -97% CER growth 2023 +96% 2022 n/m 2021 -84% Actual growth 2023 +9% 2022 +26% 2021 +32% CER growth 2023 +15% 2022 +33% 2021 +37% Actual growth 2023 +5% 2022 +64% 2021 +24% 2023 2022 2021 $3.84 $2.12 $0.08 $3.84 Reported EPS 2023 2022 2021 $7.26 $6.66 $5.29 $7.26 Core EPS 2023 2022 2021 $10,345m $9,808m $5,963m $10,345m Net cash flow from operating activities…';
const NVS_CLIMAT = 'Medium emissions pathway: IEA Announced Pledges Scenario (peak temperature rise +1.7°C) High emissions pathway: IEA Stated Policies Scenario (peak temperature rise +2.5°C) Carbon pricing Net-zero healthcare Change in input material prices Own operations (operational cost increase potential without emission reductions) Own operations (sales loss potential) USD 4 – 13 million USD 13 – 59 million US…';
const NVS_PHYS = 'Risk treatment USD 19 – 39 million USD 2.7 – 2.8 million Precipitation stress: 27.3 – 27.5% River flood: 25.4 – 25.6% USD 53 – 78 million Tropical cyclones Own operations (sales loss potential)Tropical cyclones could cause interruptions at our sites';
const NVS_PLUVICTO = 'Pluvicto, our radioligand therapy (RLT) for metastatic castration-resistant prostate cancer (mCRPC), an advanced form of prostate cancer that currently has few treatment options, saw continued growth with USD 1.0 billion in sales, up 261% (cc), driven by US growth.';
const NVS_2026 = 'Basel, November 19, 2026 – Novartis today rolled forward its mid-term guidance to 2026-2031, with net sales expected to grow at a +5% cc 1 CAGR, and core operating income margin 1 on track to return to 40%+ by 2029.';
const NVS_2024 = 'Over the longer term, we aim to achieve mid-single-digit growth through delivering high-value medicines that sustain and replace our existing growth drivers.';
const ASML_FRAG = 'of a 9% CAGR between 2025-2030, projected';
const ASML_PHRASE = 'Market outlook At our 2024 Investor Day, we communicated an expected semiconductor market growth of a 9% CAGR between 2025-2030, projected to surpass $1 trillion by 2030.';
const AZN_MARGE = 'AstraZeneca will maintain its strategic commitment to R&D while focusing on productivity throughout the Company, driving operating leverage and enabling the delivery of its ambition for a mid-30s percentage Core operating margin by 2026.';

test('règle 6 : tableau de résultats passés AZN (Actual growth, CER growth, années décroissantes) exclu', () => {
  for (const v of [96, 9, 84]) assert.equal(f(o('croissance', v, v, '%', 2030, AZN_TABLE, '2024-02-20')).raison, 'réalisé/passé');
  // suite d'années décroissantes seule (sans libellé reconnu)
  assert.equal(f(o('croissance', 15, 15, '%', 2030, 'Sales 2023 +15% 2022 +33% 2021 +37%', '2024-02-20')).raison, 'réalisé/passé');
  // valeur collée à une année passée
  assert.equal(f(o('croissance', 26, 26, '%', 2030, 'Sales growth 2022 +26% overall', '2024-02-20')).raison, 'réalisé/passé');
});

test('règle 6 : ventes réalisées d’un produit (Pluvicto) exclues', () => {
  assert.equal(f(o('croissance', 261, 261, '%', 2030, NVS_PLUVICTO, '2024-01-31')).raison, 'réalisé/passé');
});

test('règle 4 : valeur absente du texte (50 % Pluvicto) exclue, « mid-30s » accepté', () => {
  const x = f(o('croissance', 50, 50, '%', 2030, 'We target net sales growth of 40% by 2030, driven by US growth.', '2024-01-31'));
  assert.equal(x.raison, 'valeur absente du texte');
  assert.equal(f(o('marge_operationnelle', 34, 36, '%', 2026, AZN_MARGE, '2024-05-21'), { nom: 'AstraZeneca PLC' }), null);
  assert.equal(f(o('marge_operationnelle', 50, 50, '%', 2026, AZN_MARGE, '2024-05-21'), { nom: 'AstraZeneca PLC' }).raison, 'valeur absente du texte');
});

test('règle 5 : analyse de risque climatique NVS exclue ; « scenarios » d’un objectif ASML non touché', () => {
  assert.equal(f(o('chiffre_affaires', 4, 13, 'M', 2040, NVS_CLIMAT, '2024-01-31')).raison, 'climat/risque');
  assert.equal(f(o('chiffre_affaires', 53, 78, 'M', 2030, NVS_PHYS + ' by 2030', '2024-01-31')).raison, 'climat/risque');
  const asml = 'Based on different market and technology scenarios, we see an opportunity to achieve the following by 2030: • Annual revenue between approximately €44 billion and €60 billion';
  assert.equal(f(o('chiffre_affaires', 44, 60, 'Md', 2030, asml, '2024-11-18'), { nom: 'ASML Holding N.V.' }), null);
});

test('règles 2 et 3 : année cible présente dans le contexte (tous statuts), période -> année de fin', () => {
  // année absente, même pour un « confirmé »
  assert.equal(f(o('croissance', 5, 5, '%', 2030, 'We expect our net sales to grow at a 5% CAGR.', '2026-02-01')).raison, 'année absente du texte');
  // AZN : 2030 absent du tableau
  assert.equal(f(o('croissance', 96, 96, '%', 2030, 'We expect net sales growth of 96% in 2027.', '2026-02-20')).raison, 'année absente du texte');
  // NVS : 2026 = début de période et date du document
  assert.equal(f(o('cagr', 5, 5, '%', 2026, NVS_2026, '2026-11-19'), { nom: 'Novartis AG' }).raison, 'année absente du texte');
  assert.equal(f(o('cagr', 5, 5, '%', 2031, NVS_2026, '2026-11-19'), { nom: 'Novartis AG' }), null);
  for (const t of ['net sales CAGR of 5% from 2026 to 2031', 'net sales CAGR of 5% 2026–2031', 'net sales CAGR of 5% between 2026 and 2031']) {
    assert.equal(f(o('cagr', 5, 5, '%', 2026, 'We target ' + t, '2026-02-01')).raison, 'année absente du texte', t);
  }
  assert.equal(f(o('cagr', 5, 5, '%', 2031, 'We target net sales CAGR of 5% 2026-2031', '2026-02-01')), null);
  // horizon explicite « 3-5 years » : année de fin
  assert.equal(f(o('cagr', 5, 5, '%', 2031, 'We expect our net sales to grow at a 5% CAGR over the next 3-5 years.', '2026-02-01')), null);
  assert.equal(texteSansPeriodes('guidance to 2026-2031, with', 2026), 'guidance to 2031, with');
  assert.equal(texteSansPeriodes('Basel, November 19, 2026 – today', 2026).includes('2026'), false);
});

test('règle 1 : contexte_regles = phrase complète ; un fragment en minuscule reprend le sujet qui le précède', () => {
  // fragment seul : exclu (sujet absent) ; avec la phrase complète : exclu comme marché
  assert.equal(f(o('cagr', 9, 9, '%', 2030, ASML_FRAG, '2026-02-25'), { nom: 'ASML Holding N.V.', symbole: 'ASML' }).raison, 'contexte tronqué');
  const avecCtx = raisonFiltre(o('cagr', 9, 9, '%', 2030, ASML_FRAG, '2026-02-25'), ASML_FRAG, { date: '2026-02-25', contexte: ASML_PHRASE, nom: 'ASML Holding N.V.', symbole: 'ASML' });
  assert.equal(avecCtx.raison, 'marché');
  // extraction : paragraphe coupé en deux blocs, le sujet est dans le bloc précédent
  const texte = 'At our 2024 Investor Day, we communicated an expected semiconductor market growth\n\nof a 9% CAGR between 2025-2030, projected to surpass $1 trillion by 2030.';
  const { candidats } = extraire(texte, { dateDocument: '2026-02-25' });
  const c = candidats.find((x) => x.valeur_min === 9 && x.unite === '%');
  assert.ok(c, 'candidat 9 % attendu');
  assert.match(c.contexte_regles, /semiconductor market growth/);
  assert.equal(raisonFiltre(c, c.extrait, { date: '2026-02-25', contexte: c.contexte_regles, symbole: 'ASML', nom: 'ASML Holding N.V.' }).raison, 'marché');
});

test('règle 1 : contexteRegles borne une très longue phrase à ± 400 caractères sur des espaces', () => {
  const longue = 'mot '.repeat(500) + 'we expect 9% growth ' + 'mot '.repeat(500);
  const p = longue.indexOf('9%');
  const c = contexteRegles(longue, p, p + 2);
  assert.ok(c.length <= 1000 && c.includes('9%') && c.startsWith('mot') && c.endsWith('mot'));
});

test('règle 7 : croissance « mid-single-digit » du groupe = croissance_ca ; la version 2026 remplace celle de 2024', () => {
  const ancien = o('croissance', 4, 6, '%', 2028, 'Over the longer term, we aim to achieve mid-single-digit growth through 2028.', '2024-01-31');
  const nouveau = o('cagr', 5, 5, '%', 2031, 'Net sales expected to grow at a +5% cc 1 CAGR from 2026 to 2031', '2026-11-19');
  assert.equal(famille(ancien), 'croissance_ca');
  assert.equal(famille(nouveau), 'croissance_ca');
  const r = dedoublonnerParDate([ancien, nouveau]);
  assert.deepEqual(r.gardes, [nouveau]);
  assert.equal(r.remplaces[0].ancien, ancien);
  // un marché « mid-single-digit growth » sans sujet « nous » reste ambigu
  assert.equal(famille(o('croissance', 4, 6, '%', 2028, 'Market mid-single-digit growth by 2028', '2024-01-31')), null);
});

// ---- non-régression : rejeu sur les résultats du run a75ea61
test('rejeu a75ea61 : AZN 2 (80 Md 2030 + marge mid-30s 2026), ASML 2, NVS 2 (5 % 2031, marge 40 % 2029), AMD 0', () => {
  const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-a75ea61/' + s + '.json', import.meta.url), 'utf8')).objectifs;
  const noms = { ASML: 'ASML Holding N.V.', AMD: 'Advanced Micro Devices, Inc.', NVS: 'Novartis AG', AZN: 'AstraZeneca PLC' };
  const rejeu = (s) => rejouerObjectifs(lire(s), { nom: noms[s], symbole: s }, dedoublonnerParDate).gardes.map((x) => `${x.metrique} ${x.valeur_min}-${x.valeur_max} ${x.annee_cible}`).sort();
  assert.deepEqual(rejeu('AZN'), ['chiffre_affaires 80-80 2030', 'marge_operationnelle 34-36 2026']);
  assert.deepEqual(rejeu('ASML'), ['chiffre_affaires 44-60 2030', 'marge_brute 56-60 2030']);
  assert.deepEqual(rejeu('NVS'), ['cagr 5-5 2031', 'marge 40-40 2029']);
  assert.deepEqual(rejeu('AMD'), []);
});
