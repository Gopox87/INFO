// Corrections issues du run df90eb7 (lot 3 relancé : GSK BP HSBC PHG NOK KO PEP CAT INTC NKE).
// Phrases réelles relevées dans les journaux ; rejeu figé sur test/fixtures/rejeu-df90eb7/ (objectifs validés par le juge + contexte des règles, aucun réseau).
// Horloge injectée : « aujourd'hui » = 2026-12-17.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extraire } from '../src/extracteur.js';
import { raisonFiltre, rejouerObjectifs } from '../src/regles.js';
import { verifierCoherence } from '../src/verification.js';
import { resoudre } from '../src/elargissement.js';
import { creerJugeFactice } from '../src/juge.js';
import { dedoublonnerParDate, traiterEntreprise, estNouveauCadre } from '../src/pipeline.js';

const AUJ = '2026-12-17';
const NOMS = { GSK: 'GSK plc', BP: 'BP p.l.c.', HSBC: 'HSBC Holdings plc', PHG: 'Koninklijke Philips N.V.', NOK: 'Nokia Oyj', KO: 'Coca-Cola Co', CAT: 'Caterpillar Inc', INTC: 'Intel Corp', NKE: 'NIKE, Inc.', PEP: 'PepsiCo, Inc.' };
const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-df90eb7/' + s + '.json', import.meta.url), 'utf8'));
const rejeu = (s, ctx = {}) => rejouerObjectifs(lire(s).objectifs, { nom: NOMS[s], symbole: s, aujourdhui: AUJ, ...ctx }, dedoublonnerParDate);
const cle = (c) => `${c.metrique} ${c.valeur_min}-${c.valeur_max} ${c.annee_cible || c.horizon}`;
const publiables = (texte, date, ctx = {}) =>
  extraire(texte, { dateDocument: date })
    .candidats.filter((c) => !raisonFiltre(c, c.extrait, { date, aujourdhui: AUJ, ...ctx, contexte: c.contexte_regles }) && verifierCoherence({ metrique: c.metrique, unite: c.unite, devise: c.devise }).ok)
    .map((c) => `${cle(c)} ${c.unite}`);
const ENT = (symbole, nom) => ({ symbole, nom, cik: '1' });

// ------------------------------------------------------------------------------------------------ rejeu figé
test('rejeu df90eb7 : objectifs gardés par entreprise (avant : GSK 2, BP 7, HSBC 5, NOK 7, CAT 1)', () => {
  const sig = (s) => rejeu(s).gardes.map(cle).sort();
  assert.deepEqual(sig('GSK'), ['chiffre_affaires 40-null 2031', 'reduction_couts 1.9-1.9 2029']);
  // BP : plus de « ~10 % CAGR by 2030 (as set in 2023) », ni de distributions 30-40 % de 2025 (nouveau cadre d'allocation du capital du 2026-12-15), ni de fourchette 6–16.
  assert.deepEqual(sig('BP'), ['cagr 20-20 target for adjusted free cash flow compound annual growth', 'cagr 20-null 2027', 'capex 12-12 through the cycle', 'capex 14-15 2030', 'croissance_bpa 10-null 2030', 'reduction_couts 6-6 2030']);
  // HSBC : plus de synergies de la privatisation de Hang Seng Bank (0,5 Md$).
  assert.deepEqual(sig('HSBC'), ['croissance 4-6 long term', 'croissance 5-5 2028', 'distributions 50-50 2028', 'roe 17-17 2028']);
  assert.deepEqual(sig('PHG'), ['marge_operationnelle 14-16 2028', 'reduction_couts 1.5-1.5 2028']);
  // Nokia : la cible 2,7–3,2 Md€ (2028) n'est plus remplacée par la « base de départ » de 1,5 Md€ ; plus de synergies de 200 M€.
  assert.deepEqual(sig('NOK'), ['cagr 6-8 2028', 'chiffre_affaires 1-1 2028', 'chiffre_affaires 800-null 2030', 'ebit 2.7-3.2 2028', 'marge_brute 48-50 2028', 'marge_operationnelle 13-17 2028']);
  assert.deepEqual(sig('CAT'), ['cagr 5-7 CAGR target']);
  assert.deepEqual(sig('NKE'), ['bpa 3-3.5 2031', 'chiffre_affaires 5-5 2031', 'marge_operationnelle 12-14 2031', 'reduction_couts 2.5-2.5 2031']);
  for (const s of ['KO', 'PEP', 'INTC']) assert.deepEqual(sig(s), [], s);
});

test('rejeu df90eb7 : raisons d’exclusion (anciennes versions, rappel historique, synergies, valeur de départ)', () => {
  const ex = (s) => rejeu(s).exclus.map((x) => cle(x.objet) + ' => ' + x.raison).sort();
  const bp = ex('BP');
  assert.ok(bp.includes('cagr 10-10 2030 => valeur de départ / ancien objectif'), bp.join('\n'));
  assert.ok(bp.includes('distributions 30-40 2027 => remplacé par une version plus récente'));
  assert.deepEqual(ex('HSBC').filter((x) => /opération/.test(x)), ['chiffre_affaires 0.5-0.5 2028 => effet d’une opération']);
  assert.deepEqual(ex('NOK').filter((x) => /ebit/.test(x)), ['ebit 1.5-1.5 2028 => valeur de départ / ancien objectif', 'ebit 200-200 2027 => effet d’une opération']);
});

test('rejeu df90eb7 : GSK « >£40 billion » reste en Md GBP (le juge avait écrit M)', () => {
  const o = rejeu('GSK').gardes.find((x) => x.metrique === 'chiffre_affaires');
  assert.deepEqual([o.valeur_min, o.unite, o.devise, o.annee_cible], [40, 'Md', 'GBP', 2031]);
  assert.equal(lire('GSK').objectifs.find((x) => x.metrique === 'chiffre_affaires').unite, 'M', 'sortie figée du juge : unité M');
});

// ------------------------------------------------------------------------------------------------ 8. rappel : Nokia, Caterpillar
test('8. Caterpillar : « 5 to 7 percent CAGR target » validé par le juge avec l’année 2026 de la prévision annuelle : l’horizon « CAGR target » est conservé', async () => {
  const t = 'For the full-year 2026, we anticipate sales and revenues to grow around the top end of our 5 to 7 percent compound annual growth rate (CAGR) target, as compared to 2025. The strong backlog coupled with healthy end markets supports our expectations for sales volume growth in all three primary segments.';
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'valide', raison: 'aucune', valeur_min: null, valeur_max: null, unite: null, devise: null, annee: 2026 }) });
  const docs = [{ type: '10-K', date: '2026-02-05', url: 'https://www.sec.gov/Archives/edgar/data/18230/cat.htm', texte: t }];
  const r = await traiterEntreprise(ENT('CAT', 'Caterpillar Inc'), { client: null, juge, documents: docs, dateReference: AUJ });
  assert.equal(r.objectifs.length, 1);
  const o = r.objectifs[0];
  assert.deepEqual([o.metrique, o.valeur_min, o.valeur_max, o.unite, o.horizon, o.annee_cible], ['cagr', 5, 7, '%', 'CAGR target', null]);
  // « corrige » avec une année trop proche : l'horizon pluriannuel du candidat n'est pas remplacé non plus
  const { blocs, candidats } = extraire(t, { dateDocument: '2026-02-05' });
  const cand = candidats.find((c) => c.metrique === 'cagr');
  const j2 = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 5, valeur_max: 7, unite: '%', annee: 2026 }) });
  const res = await resoudre({ blocs, candidat: cand, candidats, juge: j2, dateDocument: '2026-02-05' });
  assert.equal(res.objectif.annee_cible, null);
  assert.equal(res.objectif.horizon, 'CAGR target');
});

test('8. Nokia : « comparable operating profit of EUR 2.7 billion to EUR 3.2 billion by 2028 » n’est plus remplacé par « Grow from a base of EUR 1.5 billion »', async () => {
  const cible = 'Nokia is introducing a new long-term financial target to achieve comparable operating profit of EUR 2.7 billion to EUR 3.2 billion by 2028, an increase from the EUR 2.0 billion generated in the last 12 months (Q4’24-Q3’25). This is a separate long-term target for Nokia, not part of the group level financial outlook.';
  const base = 'Network Infrastructure operating margin 13% to 17% by 2028 Mobile Infrastructure gross margin 48-50% by 2028 Mobile Infrastructure operating profit Grow from a base of EUR 1.5 billion Group common and other operating expenses EUR 150 million operating expenses down from the current EUR 350 million run-rate by 2028.';
  const p = publiables(cible, '2025-11-19', { nom: 'Nokia Oyj' });
  assert.ok(p.includes('ebit 2.7-3.2 2028 Md'), p.join());
  assert.ok(!publiables(base, '2026-01-29', { nom: 'Nokia Oyj' }).includes('ebit 1.5-1.5 2028 Md'));
  const docs = [
    { type: '6-K', date: '2025-11-19', url: 'https://www.sec.gov/Archives/edgar/data/924613/a.htm', texte: cible },
    { type: '6-K', date: '2026-01-29', url: 'https://www.sec.gov/Archives/edgar/data/924613/b.htm', texte: base },
  ];
  const r = await traiterEntreprise(ENT('NOK', 'Nokia Oyj'), { client: null, juge: creerJugeFactice(), documents: docs, dateReference: AUJ });
  const e = r.objectifs.find((o) => o.metrique === 'ebit');
  assert.deepEqual([e.valeur_min, e.valeur_max, e.unite, e.annee_cible], [2.7, 3.2, 'Md', 2028]);
  assert.ok(!r.objectifs.some((o) => o.metrique === 'ebit' && o.valeur_min === 1.5));
});

// ------------------------------------------------------------------------------------------------ 6, 7. versions, synergies
test('6. BP : « ~10% CAGR by 2030 (as set in 2023) » est un rappel historique ; le cadre du 2026-12-15 remplace les distributions de 2025', () => {
  const t = 'The 2025 target represents the wider aim of achieving ~10% CAGR by 2030 (as set in 2023).';
  assert.deepEqual(publiables(t, '2025-03-06', { nom: 'BP p.l.c.' }), []);
  // un objectif « set out in » de l'année du document reste publié (HSBC : « targets we set out in February 2026 »)
  const h = 'We remain confident in achieving the targets we set out in February 2026, including a RoTE of 17% or better for 2026, 2027 and 2028, excluding notable items.';
  assert.deepEqual(publiables(h, '2026-10-27', { nom: 'HSBC Holdings plc' }), ['roe 17-17 2028 %']);
  assert.ok(estNouveauCadre({ extrait: 'BP’s new capital allocation framework commits to a dividend…' }));
  assert.ok(estNouveauCadre({ extrait: 'x', _cadre: true }));
  assert.ok(!estNouveauCadre({ extrait: 'Our operating margin was 12%.' }));
  const o = (metrique, v, date, extrait, annee = 2027, unite = '%') => ({ metrique, valeur_min: v, valeur_max: v, unite, devise: unite === '%' ? null : 'USD', annee_cible: annee, statut: 'confirme', source: { type: '6-K', date, url: 'https://www.sec.gov/Archives/edgar/data/1/' + date }, extrait });
  const ancien = o('distributions', 30, '2025-02-26', 'guidance of 30-40% of operating cash flow');
  const nouveau = o('capex', 12, '2026-12-15', 'BP’s new capital allocation framework commits to around $12 billion of annual sustaining capex', 2030, 'Md');
  const r = dedoublonnerParDate([ancien, nouveau]);
  assert.deepEqual(r.gardes, [nouveau]);
  // sans marqueur de nouveau cadre, des familles différentes ne se remplacent pas
  const sans = { ...nouveau, extrait: 'around $12 billion of annual sustaining capex' };
  assert.equal(dedoublonnerParDate([ancien, sans]).gardes.length, 2);
  // même famille, année postérieure plus petite : un nouveau cadre remplace quand même
  const a = o('marge_operationnelle', 20, '2024-01-10', 'operating margin of 20% by 2030', 2030);
  const n = o('marge_operationnelle', 15, '2026-08-18', 'At our Capital Markets Day we presented an operating margin of 15% by 2028', 2028);
  assert.deepEqual(dedoublonnerParDate([a, n]).gardes, [n]);
  assert.equal(dedoublonnerParDate([a, { ...n, extrait: 'operating margin of 15% by 2028' }]).gardes.length, 2);
});

test('7. HSBC : synergies d’une privatisation ; Nokia : synergies d’une acquisition', () => {
  const h = 'Through the privatisation of Hang Seng Bank, we expect to realise $0.5bn in annualised pre-tax revenue and cost synergies across both our brands in Hong Kong by the end of 2028.';
  assert.deepEqual(publiables(h, '2026-10-27', { nom: 'HSBC Holdings plc' }), []);
  const n = 'Targeted net comparable operating profit synergies of EUR 200 million by 2027*.';
  assert.deepEqual(publiables(n, '2024-06-28', { nom: 'Nokia Oyj' }), []);
  // sans le mot « synergies » la même phrase reste un objectif
  assert.deepEqual(publiables('Targeted net comparable operating profit of EUR 200 million by 2027*.', '2024-06-28', { nom: 'Nokia Oyj' }), ['ebit 200-200 2027 M']);
});
