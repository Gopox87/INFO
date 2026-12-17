// Règles déterministes (src/regles.js) : phrases réelles tirées de resultats/*.json et journaux/*.json (aucun réseau).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { raisonFiltre, dedoublonnerIdentiques, departagerScenarios, rejouerObjectifs, definirHorloge } from '../src/regles.js';

// Ces tests (écrits avant la règle « échu ») datent des runs de 2025 : horloge figée à cette époque (la règle « échu » est testée dans rejeu-f128198.test.js).
definirHorloge(() => new Date('2025-06-30T00:00:00Z'));
import { famille, cleFamille } from '../src/familles.js';
import { dedoublonnerParDate } from '../src/pipeline.js';
import { creerJournal, compterExclusions, ecrireResume } from '../src/journal.js';

const o = (metrique, min, max, unite, annee, extrait, date, statut = 'confirme', url = 'https://www.sec.gov/x/' + date) => ({ metrique, valeur_min: min, valeur_max: max, unite, devise: null, annee_cible: annee, horizon: null, statut, source: { type: 'autre', date, url }, extrait });
const f = (x, ctx = {}) => raisonFiltre(x, x.extrait, { date: x.source.date, ...ctx });

// ---- phrases réelles
const ASML_CA = 'In line with our 2024 Investor Day announcements, we expect a 2030 revenue opportunity between €44 billion and €60 billion.';
const ASML_MARGE = 'Investments create value We expect substantial growth opportunities in this decade Based on different market and technology scenarios, we see an opportunity to achieve the following by 2030: • Annual revenue between approximately €44 billion and €60 billion with gross margin between approximately 56% and 60% Market and technology opportunity Expected growth in semiconductor end markets and increa…';
const ASML_SCENARIO = 'This positive GM impact is partly offset by a change in product mix (more DUV dry systems). • IBM*: GM increase due to growth in installed base and move towards more value- based services and upgrades * IBM = Installed Base Management, equals our net service and field option business Margin growth drivers ASML 2025 – 2030 Gross margin bridge (mid-point to mid-point guidance) ~58% 2030 Gross margi…';
const NVS_NOUVEAU = 'Net sales expected to grow at a +5% cc 1 CAGR from 2026 to 2031; core operating income margin 1 on track to return to 40%+ by 2029';
const NVS_ANCIEN = 'The very strong performance of our key growth drivers and pipeline underscores the confidence in our growth (5% cc CAGR 2023-2028) and margin (40%+ by 2027) mid-term guidance.”';
const AZN_CA = 'On track to deliver ambition of $80 billion in Total Revenue in 2030';
const ctxASML = { nom: 'ASML Holding N.V.', symbole: 'ASML' };

// ---- les vrais objectifs passent toujours
test('vrais objectifs : ASML (2), NVS (2) et AZN passent toutes les règles', () => {
  assert.equal(f(o('chiffre_affaires', 44, 60, 'Md', 2030, ASML_CA, '2026-02-25'), ctxASML), null);
  assert.equal(f(o('marge_brute', 56, 60, '%', 2030, ASML_MARGE, '2024-11-18'), ctxASML), null);
  assert.equal(f(o('cagr', 5, 5, '%', 2031, NVS_NOUVEAU, '2026-11-19'), { nom: 'Novartis AG' }), null);
  assert.equal(f(o('marge', 40, 40, '%', 2029, NVS_NOUVEAU, '2026-11-19'), { nom: 'Novartis AG' }), null);
  assert.equal(f(o('chiffre_affaires', 80, 80, 'Md', 2030, AZN_CA, '2026-07-27'), { nom: 'AstraZeneca PLC' }), null);
});

// ---- 1. horizon
test('horizon : prévision trimestrielle AMD (marge brute ~56 %, 2026, document 2026) exclue', () => {
  const r = f(o('marge_brute', 56, 56, '%', 2026, 'Non-GAAP gross margin is expected to be approximately 56%.', '2026-08-04'));
  assert.equal(r.raison, 'horizon court');
});
test('horizon : « sequential increase of approximately 27 % » exclu (marqueur trimestriel)', () => {
  const r = f(o('croissance', 27, 27, '%', 2026, 'The mid-point of the revenue range represents year-over-year growth of approximately 66% and a sequential increase of approximately 27%.', '2026-11-03'));
  assert.equal(r.raison, 'horizon court');
  assert.match(r.detail, /sequential/);
});
test('horizon : « As provided on July 29, 2026 » (MSFT, prévisions par segment) exclu', () => {
  const ex = 'As provided on July 29, 2026 Foreign currency impact Decrease to total revenue growth by less than 1 point, with roughly 1 point in Productivity and Business Processes, less than 1 point in Intelligent Cloud, and no meaningful impact in More Personal Computing No meaningful impact to COGS or operating expense growth Total Company Revenue of $89.85 to $90.95 billion Productivity and Business Proce…';
  for (const [min, max] of [[89.85, 90.95], [36.7, 37], [12.2, 12.7]]) assert.equal(f(o('chiffre_affaires', min, max, 'Md', 2026, ex, '2026-09-02')).raison, 'horizon court');
});
test('horizon : seuil année du document + 2, horizon pluriannuel explicite accepté, marqueurs trimestriels, FY à un an', () => {
  const t = (annee, extrait = 'By ' + annee + ', we target net sales of €50 billion.') => f(o('chiffre_affaires', 50, 50, 'Md', annee, extrait, '2026-03-01'));
  assert.equal(t(2027).raison, 'horizon court');
  assert.equal(t(2028), null);
  assert.equal(t(2030, 'By 2030, we target net sales of €50 billion.'), null);
  assert.equal(t(2028, 'Next quarter we target net sales of €50 billion.').raison, 'horizon court');
  assert.equal(f(o('chiffre_affaires', 50, 50, 'Md', null, 'Q4 net sales of €50 billion are targeted.', '2026-03-01')).raison, 'horizon court');
  assert.equal(t(2027, 'Fiscal year 2027 outlook: net sales of €50 billion, and by 2030 we target more.'), null);
  const horizon = { ...o('croissance', 35, 35, '%', null, 'We target revenue growth of more than 35% over the next 3-5 years.', '2025-11-11'), horizon: '3-5 years' };
  assert.equal(f(horizon), null);
  assert.equal(f({ ...horizon, horizon: null }).raison, 'horizon court');
});

// ---- 2. marché
test('marché : croissances du marché ASML exclues (phrases réelles)', () => {
  const phrases = [
    ['croissance', 9, 'Market outlook At our 2024 Investor Day, we communicated an expected semiconductor market growth of a 9% CAGR between 2025-2030, projected to surpass $1 trillion by 2030.'],
    ['cagr', 9, 'Market outlook At our 2024 Investor Day, we communicated an expected semiconductor market growth of a 9% CAGR between 2025-2030, projected to surpass $1 trillion by 2030.'],
    ['cagr', 10, 'For the period from 2025 to 2030, for advanced Logic, we expect an EUV litho spending CAGR of 10-20% and for DRAM, we expect an EUV litho spending CAGR of 15-25%.'],
    ['cagr', 15, 'For the period from 2025 to 2030, for advanced Logic, we expect an EUV litho spending CAGR of 10-20% and for DRAM, we expect an EUV litho spending CAGR of 15-25%.'],
    ['croissance', 9, 'Public Semi sales expected to grow at 9% CAGR (2025-2030) & surpass $1tn by 2030 Sharp increase in growth for Servers, Datacenters & Storage offsets most of moderation elsewhere Page 13 Smartphone ($bn) Wired & wireless Infrastructure ($bn)'],
    ['croissance', 5, 'Public Semi sales expected to grow at 9% CAGR (2025-2030) & surpass $1tn by 2030 Sharp increase in growth for Servers, Datacenters & Storage offsets most of moderation elsewhere Page 13 Smartphone ($bn) Wired & wireless Infrastructure ($bn) Automotive ($bn) Personal Computing ($bn) Servers, Datacenters & Storage ($bn) Industrial Electronics ($bn) Consumer Electronics ($bn) Total Semiconductor ($b…'],
    ['croissance', 5, 'As a result, we expect global semi sales to grow at 9% CAGR (2025-2030) & surpass $1T by 2030. • This translates into an overall wafer demand growth of 780K wafer starts per month per year (2025-2030). • The rise of AI as a leading end driver also implies a positive mix-shift in the wafer demand profile from litho spending perspective. • We expect 5-8% extra overall wafer capacity by 2030 on top…'],
  ];
  for (const [m, v, ex] of phrases) assert.equal(f({ ...o(m, v, v, '%', 2030, ex, '2024-11-18') }, ctxASML).raison, 'marché', ex.slice(0, 60));
});
test('marché : « Estimated pharmaceutical sales » AZN (incertains) exclus', () => {
  const x = o('chiffre_affaires', 1473, 1473, 'Md', 2028, '$1,473bn (+9.7%) Estimated pharmaceutical sales 2028.', '2025-02-18', 'incertain');
  assert.equal(f(x, { nom: 'AstraZeneca PLC' }).raison, 'marché');
  const t = 'Other Europe3 $71.7bn 11.8% Japan $66.7bn 0.9% China $159.9bn 2.6% Oceania $18.1bn 3.3% Southeast and East Asia $222.0bn 3.6% Middle East $26.8bn 7.7% Africa $22.7bn 5.7% Indian subcontinent $37.8bn 9.4% CIS4 $28.9bn 6.8% EU $290.1bn 6.3% North America2 $853.1bn 8.2% Latin America $94.1bn 14.3% Estimated pharmaceutical sales and market growth to 2028 A growing pharmaceutical sector The pharmaceut…';
  assert.equal(f(o('chiffre_affaires', 71.7, 71.7, 'Md', 2028, t, '2025-02-18', 'incertain'), { nom: 'AstraZeneca PLC' }).raison, 'marché');
});
test('marché : le sujet entreprise lève le doute (« our revenue », nom), mais pas un « we expect » isolé', () => {
  assert.equal(f(o('chiffre_affaires', 5, 5, 'Md', 2030, 'Despite a weak industry outlook, our revenue should reach $5 billion by 2030.', '2026-01-10')), null);
  assert.equal(f(o('chiffre_affaires', 5, 5, 'Md', 2030, 'ASML sales should reach $5 billion in the semiconductor market by 2030.', '2026-01-10'), ctxASML), null);
  assert.equal(f(o('croissance', 7, 7, '%', 2030, 'We expect industry growth of 7% by 2030.', '2026-01-10')).raison, 'marché');
  // le « market » d'un autre segment ne contamine pas le chiffre de l'entreprise (cas ASML 56-60 %)
  assert.equal(f(o('marge_brute', 60, 60, '%', 2030, ASML_MARGE, '2024-11-18'), ctxASML), null);
});

// ---- 3. rattachement du chiffre à la métrique
test('métrique non liée : le chiffre doit être à moins de 8 mots d’un mot de la métrique, dans le même segment', () => {
  const x = o('croissance', 27, 27, '%', 2030, 'Our ambition is clear and ambitious: net promoter score of 27% by 2030 across all regions and every single one of our business units, while revenue growth remains solid.', '2026-01-10');
  assert.equal(f(x).raison, 'métrique non liée');
  assert.equal(f({ ...x, extrait: 'We target revenue growth of 27% by 2030.' }), null);
  assert.equal(f(o('marge_brute', 56, 60, '%', 2030, 'revenue of €44 billion; gross margin between 56% and 60% by 2030', '2026-01-10')), null);
});

// ---- 5. réalisé / passé / année absente
test('réalisé / passé : NVS « exceeded … targets », « combined sales of », « 2022 sales » exclus', () => {
  const ex1 = 'The following brands each exceeded their 2023- 2025 sales targets (set at the beginning of the cycle) by over USD 1 billion: • Entresto: we strengthened our commercial focus and excellence across our priority geographies and exceeded our three-year target, despite the launch in the US of FDA-approved generics • Kisqali: with positive results from NATALEE and MONALEESA stud- ies, we enhanced our i…';
  assert.equal(f(o('chiffre_affaires', 1, null, 'Md', 2030, ex1, '2026-02-04', 'incertain')).raison, 'réalisé/passé');
  assert.equal(f(o('chiffre_affaires', 1, null, 'Md', 2040, 'The following brands each exceeded their 2022-2024 sales target (set at the beginning of the cycle) by over USD 1 billion: • Entresto: we strengthened our commercial focus', '2025-01-31', 'incertain')).raison, 'réalisé/passé');
  const crro = 'To calculate this CRRO, we looked at countries accounting for ≥0.1% of 2022 sales (61 countries with combined sales of USD 40.6 billion) and identified those with net-zero targets in line with or more ambitious than our own.';
  assert.equal(f(o('chiffre_affaires', 40.6, 40.6, 'Md', 2050, crro, '2024-01-31', 'incertain')).raison, 'réalisé/passé');
});
test('année absente du texte : un incertain dont l’année cible n’est pas dans l’extrait est écarté', () => {
  const ex = 'We aim for net sales of USD 40.6 billion across all our divisions.';
  assert.equal(f(o('chiffre_affaires', 40.6, 40.6, 'Md', 2050, ex, '2024-01-31', 'incertain')).raison, 'année absente du texte');
  assert.equal(f(o('chiffre_affaires', 40.6, 40.6, 'Md', 2030, ex.replace('across', 'by FY30 across'), '2024-01-31', 'incertain')), null);
  assert.equal(f(o('chiffre_affaires', 40.6, 40.6, 'Md', 2030, ex.replace('across', 'by 2030 across'), '2024-01-31', 'incertain')), null);
});

// ---- 4. familles, doublons, scénarios, versions
test('familles : « cc CAGR … our growth » (NVS) = croissance du CA ; cagr/croissance inconnues se comparent entre elles', () => {
  assert.equal(famille({ metrique: 'croissance', extrait: NVS_ANCIEN }), 'croissance_ca');
  assert.equal(famille({ metrique: 'cagr', extrait: NVS_NOUVEAU }), 'croissance_ca');
  assert.equal(cleFamille({ metrique: 'cagr', extrait: 'CAGR of 9%' }), cleFamille({ metrique: 'croissance', extrait: 'growth of 9%' }));
});
test('NVS : 5 % cc CAGR 2023-2028 est remplacé par 2026-2031', () => {
  const ancien = o('croissance', 5, 5, '%', 2028, NVS_ANCIEN, '2024-01-31');
  const nouveau = o('cagr', 5, 5, '%', 2031, NVS_NOUVEAU, '2026-11-19');
  const { gardes, remplaces } = dedoublonnerParDate([ancien, nouveau]);
  assert.deepEqual(gardes, [nouveau]);
  assert.equal(remplaces[0].ancien, ancien);
});
test('doublons : objectifs identiques (même famille, valeurs, année) -> source la plus récente', () => {
  const a = o('croissance', 9, 9, '%', 2030, 'growth of a 9% CAGR 2025-2030', '2024-11-18');
  const b = o('cagr', 9, 9, '%', 2030, 'CAGR of 9% 2025-2030', '2026-02-25');
  const { gardes, retires } = dedoublonnerIdentiques([a, b]);
  assert.deepEqual(gardes, [b]);
  assert.equal(retires[0].objet, a);
});
test('scénario : marge brute ASML 52–58 % écartée au profit de 56–60 % (« opportunity to achieve »)', () => {
  const url = 'https://www.sec.gov/Archives/edgar/data/937966/000093796624000026/exhibit997.htm';
  const vrai = o('marge_brute', 56, 60, '%', 2030, ASML_MARGE, '2024-11-18', 'confirme', url);
  const bas = o('marge_brute', 52, 58, '%', 2030, ASML_SCENARIO, '2024-11-18', 'confirme', url);
  const { gardes, retires } = departagerScenarios([bas, vrai]);
  assert.deepEqual(gardes, [vrai]);
  assert.equal(retires[0].objet, bas);
  // deux bornes toutes deux présentées comme objectif : on ne tranche pas
  assert.equal(departagerScenarios([vrai, { ...bas, extrait: 'We target a gross margin of 52% to 58% by 2030.' }]).gardes.length, 2);
});

// ---- rejeu global sur les extraits réels
test('rejeu : ASML 13 -> 2, AMD -> 0, MSFT -> 0, NVS -> 2, AZN garde le 80 Md', () => {
  const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-aa58132/' + s + '.json', import.meta.url), 'utf8')).objectifs;
  const noms = { ASML: 'ASML Holding N.V.', AMD: 'Advanced Micro Devices, Inc.', MSFT: 'Microsoft Corporation', NVS: 'Novartis AG', AZN: 'AstraZeneca PLC' };
  const rejeu = (s) => rejouerObjectifs(lire(s), { nom: noms[s], symbole: s }, dedoublonnerParDate).gardes;
  assert.deepEqual(rejeu('ASML').map((x) => x.metrique + x.valeur_min + '-' + x.valeur_max).sort(), ['chiffre_affaires44-60', 'marge_brute56-60']);
  assert.equal(rejeu('AMD').length, 0);
  assert.equal(rejeu('MSFT').length, 0);
  assert.deepEqual(rejeu('NVS').map((x) => x.annee_cible).sort(), [2029, 2031]);
  const azn = rejeu('AZN');
  assert.ok(azn.some((x) => x.metrique === 'chiffre_affaires' && x.valeur_min === 80 && x.annee_cible === 2030));
  assert.ok(azn.every((x) => x.statut === 'confirme'));
});

// ---- RESUME.md
test('RESUME.md : décompte des exclusions par raison (avant et après le juge)', () => {
  const j1 = creerJournal('A');
  j1.exclus([{ document: 'u', raison: 'marche', metrique: 'cagr', extrait: 'x' }, { document: 'u', raison: 'horizon court', metrique: 'cagr', extrait: 'y' }]);
  j1.exclusion('d1-c1', 'marché', 'test', { metrique: 'cagr', extrait: 'z' });
  const j2 = creerJournal('B');
  j2.exclusion('d1-c1', 'scénario', 'test');
  const donnees = [j1.terminer(), j2.terminer()];
  assert.deepEqual(compterExclusions(donnees), { 'marché': 2, 'horizon court': 1, 'scénario': 1 });
  const dossier = mkdtempSync(join(tmpdir(), 'r-'));
  ecrireResume(dossier, donnees);
  const md = readFileSync(join(dossier, 'RESUME.md'), 'utf8');
  assert.match(md, /## Exclusions par raison/);
  assert.match(md, /\| marché \| 2 \|/);
  assert.match(md, /\| \*\*Total\*\* \| \*\*4\*\* \|/);
});

// ---- intégration pipeline
import { traiterEntreprise } from '../src/pipeline.js';
import { creerJugeFactice } from '../src/juge.js';

test('pipeline : prévision trimestrielle écartée avant le juge, objectif 2030 conservé, exclusions journalisées par raison', async () => {
  const texte = 'Full-year 2026 net sales expected to be around €40 billion.\n\nBy 2030, we target net sales of €50 billion.';
  const docs = [{ type: '8-K', date: '2026-09-02', url: 'https://www.sec.gov/Archives/edgar/data/1/x/a.htm', texte }];
  const juge = creerJugeFactice();
  const r = await traiterEntreprise({ symbole: 'X', nom: 'X Corp', cik: '1' }, { client: null, juge, documents: docs, dateReference: '2026-12-17' });
  assert.deepEqual(r.objectifs.map((x) => x.annee_cible), [2030]);
  assert.equal(compterExclusions([r.journal.donnees])['horizon court'], 1);
});

// ---- financement (AMD « SOFR plus a margin between 0.575% and 1.20% »)
test('financement : marge de crédit SOFR (AMD) exclue, avant ET après le juge (raisonFiltre sert aux deux)', () => {
  const amd = o('marge', 0.575, 1.2, '%', 2027, 'Each SOFR Loan will bear interest at a rate per annum equal to the applicable SOFR plus a margin between 0.575% and 1.20%.', '2025-02-05', 'confirme');
  assert.equal(f(amd, { nom: 'Advanced Micro Devices, Inc.', symbole: 'AMD' }).raison, 'financement');
  // candidat (avant le juge) : mêmes règles, extrait seul
  assert.equal(raisonFiltre({ metrique: 'marge', valeur_min: 0.575, valeur_max: 1.2, unite: '%', annee_cible: 2027 }, amd.extrait, { date: '2025-02-05' }).raison, 'financement');
  for (const t of [
    'The revolving credit facility bears interest at LIBOR plus a margin of 1.5% through 2028.',
    'The 4.5% senior notes due 2030 carry a coupon of 4.5% and a margin of 2.0% above the indenture reference rate.',
    'The term loan margin is 1.25% per annum until 2029.',
    'The credit agreement sets an applicable margin of 1.75% by 2027.',
    'The spread is 150 basis points over SOFR, so a margin of 2% by 2028.',
  ])
    assert.equal(f(o('marge', 2, 2, '%', 2028, t, '2025-02-05')).raison, 'financement', t);
});
test('financement : « per annum » / « interest » / « basis points » seuls ne suffisent pas (objectifs Hexagon, intérêt client)', () => {
  assert.equal(f(o('croissance', 4, 6, '%', 2030, 'We target organic growth of 4–6% per annum to 2030.', '2026-04-30')), null);
  assert.equal(f(o('chiffre_affaires', 5, 5, 'Md', 2030, 'Thanks to strong customer interest, we target revenue of $5bn by 2030.', '2026-01-10')), null);
  assert.equal(f(o('marge_brute', 56, 60, '%', 2030, 'We aim for 150 basis points of margin expansion, reaching a gross margin of 56% to 60% by 2030.', '2026-01-10')), null);
  // ... mais « interest » + « rate » dans la même phrase est du financement
  assert.equal(f(o('marge', 2, 2, '%', 2028, 'The interest rate margin is 2% per annum until 2028.', '2026-01-10')).raison, 'financement');
});
test('financement : de vrais objectifs ne sont pas touchés (EBIT « before interest », notes de bas de tableau, bps d’objectif)', () => {
  assert.equal(f(o('marge_operationnelle', 12, 12, '%', 2030, 'We target an EBIT margin (earnings before interest and taxes) of 12% by 2030.', '2026-01-10')), null);
  assert.equal(f(o('marge_operationnelle', 30, 30, '%', 2030, 'Our operating margin target is 30% by 2030. Notes: 1 Core operating margin excludes amortization.', '2026-01-10')), null);
  assert.equal(f(o('marge_brute', 56, 60, '%', 2030, 'We expect gross margin to improve by 200 basis points, reaching 56% to 60% by 2030.', '2026-01-10')), null);
  assert.equal(f(o('chiffre_affaires', 80, 80, 'Md', 2030, 'On track to deliver ambition of $80 billion in Total Revenue in 2030', '2026-07-27'), { nom: 'AstraZeneca PLC', symbole: 'AZN' }), null);
});

// ---- marché sujet de la croissance (ASML « microchip market … grow … 9% CAGR »)
test('marché : « the microchip market will continue to grow … 9% CAGR » exclu ; objectifs ASML / NVS / AZN conservés', () => {
  const marche = 'We expect that the microchip market will continue to grow in line with a 9% CAGR from 2025 to 2030 and surpass $1 trillion by 2030.';
  assert.equal(f(o('cagr', 9, 9, '%', 2030, marche, '2025-03-05'), ctxASML).raison, 'marché');
  assert.ok(f(o('chiffre_affaires', 1, 1, 'T', 2030, marche, '2025-03-05'), ctxASML), 'le « $1 trillion » du marché est aussi écarté');
  // le même verbe avec l'entreprise pour sujet reste un objectif
  assert.equal(f(o('cagr', 9, 9, '%', 2030, 'We expect our revenue to grow in line with a 9% CAGR from 2025 to 2030.', '2025-03-05'), ctxASML), null);
  assert.equal(f(o('chiffre_affaires', 44, 60, 'Md', 2030, 'In line with our 2024 Investor Day announcements, we expect a 2030 revenue opportunity between €44 billion and €60 billion.', '2026-02-25'), ctxASML), null);
  assert.equal(f(o('marge_brute', 56, 60, '%', 2030, ASML_MARGE, '2024-11-18'), ctxASML), null);
  assert.equal(f(o('cagr', 5, 5, '%', 2031, 'Net sales expected to grow at a +5% cc 1 CAGR from 2026 to 2031', '2026-11-19'), { nom: 'Novartis AG', symbole: 'NVS' }), null);
});

// ---- AZN : l'année « mid-30s » vient du texte (« by 2026 »), pas de la vérité terrain
import { extraire } from '../src/extracteur.js';
test('AZN mid-30s : le texte du 6-K 2024 dit « by 2026 » (aucun 2030) : l’année 2026 est conservée, écart avec la vérité terrain signalé', () => {
  const t = 'AstraZeneca will maintain its strategic commitment to R&D while focusing on productivity throughout the Company, driving operating leverage and enabling the delivery of its ambition for a mid-30s percentage Core operating margin by 2026. Beyond 2026, Core operating margin will be influenced by portfolio evolution and the company will target at least the mid-30s percentage range.';
  assert.ok(!/2030/.test(t));
  const c = extraire(t, { dateDocument: '2024-05-21' }).candidats.find((x) => x.valeur_min === 34 && x.valeur_max === 36);
  assert.equal(c.annee_cible, 2026);
});

// ---- rejeu figé sur le run 74d477b (fixtures, indépendant de resultats/)
test('rejeu 74d477b : ASML 4 -> 2 (capacité de plaquettes et segment Holistic Lithography écartés), NVS 2, AZN 2, AMD 0, MSFT 0', () => {
  const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-74d477b/' + s + '.json', import.meta.url), 'utf8')).objectifs;
  const noms = { ASML: 'ASML Holding N.V.', AMD: 'Advanced Micro Devices, Inc.', MSFT: 'Microsoft Corporation', NVS: 'Novartis AG', AZN: 'AstraZeneca PLC' };
  const rejeu = (s) => rejouerObjectifs(lire(s), { nom: noms[s], symbole: s }, dedoublonnerParDate);
  const asml = rejeu('ASML');
  assert.deepEqual(asml.gardes.map((x) => x.metrique + x.valeur_min + '-' + x.valeur_max).sort(), ['chiffre_affaires44-60', 'marge_brute56-60']);
  const raisons = asml.exclus.map((x) => x.raison).sort();
  assert.equal(raisons.length, 2);
  assert.deepEqual(raisons, ['année absente du texte', 'marché']);
  assert.equal(rejeu('NVS').gardes.length, 2);
  assert.equal(rejeu('AZN').gardes.length, 2);
  assert.equal(rejeu('AMD').gardes.length, 0);
  assert.equal(rejeu('MSFT').gardes.length, 0);
});

test('marché : légende « Wafer capacity » sur un chiffre de tableau, « Source: ASML analysis » ne vaut pas sujet entreprise', () => {
  const t = 'Strategic considerationsWafer capacity: Million wafer starts/month (Mwspm) 11.2 15.1 2025 2030 5% 5-8% Growth 2025-2030 (Kwspm/yr.) Total wafer demand 780 Strategic considerations 85 Total wafer capacity 865 November 14, 2024 Source: ASML analysis';
  assert.equal(f(o('croissance', 5, 8, '%', 2030, t, '2024-11-18'), { nom: 'ASML Holding N.V.', symbole: 'ASML' }).raison, 'marché');
});
test('segment : « The X business is expected to grow at >15% CAGR » écarté ; « we expect our business to grow » conservé', () => {
  const seg = o('cagr', 15, null, '%', 2030, 'The Holistic Lithography business is expected to grow at >15% CAGR with strong gross margins from 2025 to 2030.', '2024-11-18');
  assert.equal(f(seg, { nom: 'ASML Holding N.V.', symbole: 'ASML' }).raison, 'marché');
  const nous = o('cagr', 15, null, '%', 2030, 'We expect our Services business to grow at 15% CAGR from 2025 to 2030.', '2024-11-18');
  assert.equal(f(nous, { nom: 'ASML Holding N.V.', symbole: 'ASML' }), null);
});
