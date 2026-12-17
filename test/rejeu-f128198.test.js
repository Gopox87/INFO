// Corrections issues du run f128198 (3e lot à l'aveugle : GSK, BP, HSBC, PHG, NOK, KO, PEP, CAT, INTC, NKE).
// Phrases réelles relevées dans les journaux ; rejeu figé de la PRÉCISION sur test/fixtures/rejeu-f128198/ (aucun réseau).
// Horloge injectée : « aujourd'hui » = 2026-12-17 (règle « échu »).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extraire } from '../src/extracteur.js';
import { extraireValeurs } from '../src/nombres.js';
import { raisonFiltre, rejouerObjectifs, dedoublonnerIdentiques, anneeCourante, definirHorloge } from '../src/regles.js';
import { verifierCoherence } from '../src/verification.js';
import { famille } from '../src/familles.js';
import { dedoublonnerParDate } from '../src/pipeline.js';
import { rameneEchelle } from '../src/elargissement.js';
import { htmlVersTexte } from '../src/registres.js';

const AUJ = '2026-12-17';
const NOMS = { GSK: 'GSK plc', BP: 'BP p.l.c.', HSBC: 'HSBC Holdings plc', PHG: 'Koninklijke Philips N.V.', NOK: 'Nokia Oyj', KO: 'Coca-Cola Co', CAT: 'Caterpillar Inc', INTC: 'Intel Corp', NKE: 'NIKE, Inc.', PEP: 'PepsiCo, Inc.' };
const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-f128198/' + s + '.json', import.meta.url), 'utf8'));
const rejeu = (s, ctx = {}) => rejouerObjectifs(lire(s).objectifs, { nom: NOMS[s], symbole: s, aujourdhui: AUJ, ...ctx }, dedoublonnerParDate);
const cle = (c) => `${c.metrique} ${c.valeur_min}-${c.valeur_max} ${c.annee_cible || c.horizon}`;

/** Candidats extraits d'un paragraphe puis filtrés par les règles et la cohérence : ceux qui seraient transmis au juge. */
function publiables(texte, date, ctx = {}) {
  return extraire(texte, { dateDocument: date })
    .candidats.filter((c) => !raisonFiltre(c, c.extrait, { date, aujourdhui: AUJ, ...ctx, contexte: c.contexte_regles }) && verifierCoherence({ metrique: c.metrique, unite: c.unite, devise: c.devise }).ok)
    .map(cle);
}
const raison = (texte, date, ctx = {}) => extraire(texte, { dateDocument: date }).candidats.map((c) => [cle(c), (raisonFiltre(c, c.extrait, { date, aujourdhui: AUJ, ...ctx, contexte: c.contexte_regles }) || {}).raison || null]);

// ------------------------------------------------------------------------------------------------ rejeu figé (précision)
test('rejeu f128198 : objectifs gardés par entreprise après les règles (avant : GSK 3, BP 8, HSBC 6, PHG 3, NOK 7, KO 1, NKE 6)', () => {
  const sig = (s) => rejeu(s).gardes.map(cle).sort();
  assert.deepEqual(sig('GSK'), ['chiffre_affaires 40-null 2031', 'reduction_couts 1.9-1.9 2029']);
  // « new capital allocation framework » (2026-12-15) remplace les distributions 30-40 % de 2025 (cadre d'allocation du capital plus récent).
  assert.deepEqual(sig('BP'), ['cagr 10-null 2030', 'capex 12-12 through the cycle', 'capex 14-15 2030']);
  assert.deepEqual(sig('HSBC'), ['croissance 4-6 long term', 'croissance 5-5 2028', 'roe 17-17 2028']);
  assert.deepEqual(sig('PHG'), ['croissance 4-6 2028', 'reduction_couts 1.5-1.5 2028']);
  assert.deepEqual(sig('NOK'), ['cagr 6-8 2028', 'chiffre_affaires 1-1 2028', 'chiffre_affaires 800-null 2030', 'marge_brute 48-50 2028', 'marge_operationnelle 13-17 2028']);
  assert.deepEqual(sig('NKE'), ['bpa 3-3.5 2031', 'chiffre_affaires 5-5 2031', 'marge_operationnelle 12-14 2031', 'reduction_couts 2.5-2.5 2031']);
  for (const s of ['KO', 'CAT', 'INTC', 'PEP']) assert.deepEqual(sig(s), [], s);
});

test('rejeu f128198 : raisons d’exclusion (échu, horizon, ajustement, part, marché, non financier, volume physique, opportunités, année de base)', () => {
  const ex = (s) => rejeu(s).exclus.map((x) => cle(x.objet) + ' => ' + x.raison).sort();
  assert.deepEqual(ex('GSK'), ['cagr 11-11 2026 => échu']);
  assert.deepEqual(ex('BP'), ['capex 13.5-14 Horizon => horizon court', 'capex 5.7-5.7 Horizon => ajustement / composante', 'croissance 2-2 2030 => métrique non liée', 'distributions 30-40 2027 => remplacé par une version plus récente', 'reduction_couts 3.5-null 2030 => ajustement / composante']);
  assert.deepEqual(ex('HSBC'), ['chiffre_affaires 0.4-0.4 2028 => métrique non liée', 'distributions 50-50 2026 => échu', 'roe 17-17 2026 => échu']);
  assert.deepEqual(ex('PHG'), ['croissance 6-6 2030 => non financier']);
  assert.deepEqual(ex('NOK'), ['cagr 22-25 2030 => marché', 'capex 600-600 2026 => échu']);
  assert.deepEqual(ex('KO'), ['croissance 9-10 long-term => horizon court']);
  assert.deepEqual(ex('NKE'), ['croissance 90-null 2031 => part / proportion', 'marge_operationnelle 12-14 2027 => année absente du texte']);
});

test('règle « échu » : horloge injectable ; sans elle, l’année du jour (l’année en cours est échue)', () => {
  const o = { metrique: 'cagr', valeur_min: 11, valeur_max: 11, unite: '%', annee_cible: 2026 };
  const t = 'In January 2024, 2021-2026 outlook increased to sales more than +7% CAGR and Adjusted operating profit more than +11% CAGR.';
  assert.equal(raisonFiltre(o, t, { date: '2024-01-31', aujourdhui: '2026-12-17' }).raison, 'échu');
  assert.equal(raisonFiltre(o, t, { date: '2024-01-31', aujourdhui: new Date('2026-01-02T00:00:00Z') }).raison, 'échu');
  assert.equal(raisonFiltre(o, t, { date: '2024-01-31', aujourdhui: '2025-12-31' }), null);
  assert.equal(anneeCourante({ aujourdhui: '2027-03-01' }), 2027);
  definirHorloge(() => new Date('2030-05-05T00:00:00Z'));
  try {
    assert.equal(anneeCourante({}), 2030);
    assert.equal(raisonFiltre({ ...o, annee_cible: 2030 }, 'We target sales growth of 11% CAGR by 2030.', { date: '2024-01-31' }).raison, 'échu');
  } finally {
    definirHorloge();
  }
  assert.equal(anneeCourante({}), new Date().getUTCFullYear());
  // Nokia : « Capital Expenditures EUR 600 million » est un objectif 2026 (document de 2024), échu en décembre 2026.
  const nok = { metrique: 'capex', valeur_min: 600, valeur_max: 600, unite: 'M', annee_cible: 2026 };
  const tn = 'Comparable income tax rate ~25% Cash outflows related to income taxes EUR 450 million (update) Capital Expenditures EUR 600 million 2026 targets Nokia’s current targets for 2026 are outlined below.';
  assert.equal(raisonFiltre(nok, tn, { date: '2024-04-18', aujourdhui: AUJ }).raison, 'échu');
});

// ------------------------------------------------------------------------------------------------ 1. années : énumérations, périodes
test('HSBC : « for 2026, 2027 and 2028 » / « in each year from 2026 to 2028 » -> année cible = dernière année ; doublon RoTE fusionné', () => {
  const a = 'That is why we are raising our ambition and targeting a 17% RoTE or better, excluding notable items, in each year from 2026 to 2028.';
  const b = 'We remain confident in achieving the targets we set out in February 2026, including a RoTE of 17% or better for 2026, 2027 and 2028, excluding notable items.';
  const c = 'We maintain our dividend payout ratio target basis of 50% for 2026, 2027 and 2028.';
  assert.deepEqual(publiables(a, '2026-02-25'), ['roe 17-17 2028']);
  assert.deepEqual(publiables(b, '2026-10-27'), ['roe 17-17 2028']);
  assert.deepEqual(publiables(c, '2026-10-27'), ['distributions 50-50 2028']);
  // Un objectif figé étiqueté 2026 alors que la phrase énumère 2026, 2027 et 2028 est refusé (année de début d'énumération).
  const o = { metrique: 'distributions', valeur_min: 50, valeur_max: 50, unite: '%', annee_cible: 2026 };
  assert.equal(raisonFiltre(o, c, { date: '2026-10-27', aujourdhui: '2025-01-01' }).raison, 'année absente du texte');
  // Deux publications du même objectif (2026-02 et 2026-10) : une seule entrée, la plus récente.
  const mk = (date, url) => ({ metrique: 'roe', valeur_min: 17, valeur_max: 17, unite: '%', devise: null, annee_cible: 2028, statut: 'confirme', source: { type: '6-K', date, url }, extrait: 'x' });
  const r = rejouerObjectifs([mk('2026-02-25', 'https://www.sec.gov/a'), mk('2026-10-27', 'https://www.sec.gov/b')].map((x) => ({ ...x, contexte_regles: a })), { aujourdhui: AUJ }, dedoublonnerParDate);
  assert.equal(r.gardes.length, 1);
  assert.equal(r.gardes[0].source.date, '2026-10-27');
});

test('Nike : « with fiscal 2027 as the base » n’est pas une année cible ; marge 12-14 % publiée une seule fois (2031)', () => {
  const t = '• Establishes 2031 financial framework targeting approximately $5 billion in incremental revenue growth, with fiscal 2027 as the base, and operating margins** of 12-14% and adjusted EPS (1) of $3.00 to $3.50 by the end of fiscal 2031';
  assert.deepEqual(publiables(t, '2026-11-17').sort(), ['bpa 3-3.5 2031', 'chiffre_affaires 5-5 2031', 'marge_operationnelle 12-14 2031']);
  const o = { metrique: 'marge_operationnelle', valeur_min: 12, valeur_max: 14, unite: '%', annee_cible: 2027 };
  assert.equal(raisonFiltre(o, t, { date: '2026-11-17', aujourdhui: AUJ }).raison, 'année absente du texte');
  // Même document, même famille et mêmes valeurs, années 2031 et 2027 : une seule entrée (la fin de période).
  const mk = (an) => ({ metrique: 'marge_operationnelle', valeur_min: 12, valeur_max: 14, unite: '%', devise: null, annee_cible: an, statut: 'confirme', source: { type: '8-K', date: '2026-11-17', url: 'https://www.sec.gov/x' }, extrait: 'e' + an });
  const d = dedoublonnerIdentiques([mk(2027), mk(2031)]);
  assert.deepEqual(d.gardes.map((x) => x.annee_cible), [2031]);
  assert.equal(d.retires.length, 1);
});

// ------------------------------------------------------------------------------------------------ 2. horizon textuel / guidance annuelle
test('Coca-Cola : « growth of 9% to 10 %, … high end of the company’s long-term growth model » est une guidance annuelle, sans horizon', () => {
  const t = 'The company expects to deliver organic revenue (non-GAAP) growth of 9% to 10%, which consists of operating performance at the high end of the company’s long-term growth model and the anticipated pricing impact of a number of markets.';
  const c = extraire(t, { dateDocument: '2024-07-23' }).candidats;
  assert.ok(c.length >= 1);
  for (const x of c) {
    assert.equal(x.horizon, null);
    assert.ok(raisonFiltre(x, x.extrait, { date: '2024-07-23', aujourdhui: AUJ, contexte: x.contexte_regles }));
  }
  assert.deepEqual(publiables(t, '2024-07-23'), []);
  // Un horizon propre à la phrase reste reconnu.
  const ok = 'We target organic revenue growth of 4% to 6% over the long term.';
  assert.deepEqual(publiables(ok, '2026-02-10'), ['croissance 4-6 long term']);
  assert.deepEqual(publiables('Unilever’s medium-term financial algorithm: annual underlying sales growth of 4–6%.', '2026-11-03'), ['croissance 4-6 medium-term']);
});

test('BP : « Deepwater Horizon » n’est pas un horizon ; « excluding $5.7 billion » est un ajustement, pas un objectif', () => {
  const t = 'Capital expenditure is expected to be $13.5–14.0 billion, excluding $5.7 billion of Deepwater Horizon Trust funding.';
  const c = extraire(t, { dateDocument: '2026-12-15' }).candidats;
  assert.deepEqual(c.map((x) => x.horizon), [null, null]);
  assert.deepEqual(publiables(t, '2026-12-15'), []);
  const o = { metrique: 'capex', valeur_min: 5.7, valeur_max: 5.7, unite: 'Md', devise: 'USD', annee_cible: 2030 };
  assert.equal(raisonFiltre(o, t.replace('is expected', 'is expected by 2030,'), { date: '2026-12-15', aujourdhui: AUJ }).raison, 'ajustement / composante');
  const h = { metrique: 'capex', valeur_min: 13.5, valeur_max: 14, unite: 'Md', devise: 'USD', horizon: 'Horizon' };
  assert.equal(raisonFiltre(h, t, { date: '2026-12-15', aujourdhui: AUJ }).raison, 'horizon court');
  // « including … » : composante du chiffre principal.
  const op = 'Underlying operating expenditure: around $6 billion lower than 2025 to around $16 billion by 2030, including more than $3.5 billion savings from business improvements and cost efficiency.';
  assert.deepEqual(publiables(op, '2026-12-15').sort(), ['charges_exploitation 16-16 2030', 'reduction_couts 6-6 2030']);
});

// ------------------------------------------------------------------------------------------------ 4. non financier, part, demande, volume, opportunités
test('Philips : « average annual Lives Improved growth rate of around 6% » (non financier) est exclu', () => {
  const t = 'Philips targets an ambitious, average annual Lives Improved growth rate of around 6% for the 2019–2030 period.';
  assert.deepEqual(raison(t, '2024-02-20'), [['croissance 6-6 2030', 'non financier']]);
  // Une croissance financière du même groupe reste publiable.
  assert.deepEqual(publiables('Philips aims to deliver mid-single-digit comparable sales growth CAGR over 2026-2028.', '2026-02-10'), ['croissance 4-6 2028']);
});

test('Nike : « more than 90% of NIKE, Inc.’s revenue growth » est une part, pas une croissance', () => {
  const t = 'Together with resources focused on 23 priority countries, these dimensions are expected to drive more than 90% of NIKE, Inc.’s revenue growth through fiscal 2031.';
  assert.deepEqual(raison(t, '2026-11-17', { nom: 'NIKE, Inc.', symbole: 'NKE' }), [['croissance 90-null 2031', 'part / proportion']]);
  // Une distribution « 40-50 % of CFFO » reste un ratio d'objectif.
  assert.deepEqual(publiables('We target shareholder distributions of 40-50% of CFFO through the cycle.', '2026-04-27'), ['distributions 40-50 through the cycle']);
});

test('Nokia : « end-user data traffic demand will increase at a CAGR of 22% to 25 % » est une demande de marché', () => {
  const t = 'According to our new Global Network Traffic 2030 report, end-user data traffic demand will increase at a compounded annual growth rate of 22% to 25% from 2022 through 2030 and global network traffic demand is expected to reach between 1 and 2 zettabytes.';
  assert.deepEqual(raison(t, '2024-02-29', { nom: 'Nokia Oyj', symbole: 'NOK' }), [['cagr 22-25 2030', 'marché']]);
  // « our demand » reste une croissance d'entreprise.
  assert.deepEqual(publiables('We expect demand for our products to grow at a CAGR of 8% through 2030.', '2026-03-01'), ['cagr 8-8 2030']);
});

test('BP : « Upstream production: growth of 2% a year, 2027–2030 » est un volume physique (libellé avant les deux-points)', () => {
  const t = 'Upstream production: growth of 2% a year, 2027–2030, compared with a decline of around 1% a year on a like-for-like basis, 2025–2027.';
  for (const [k, r] of raison(t, '2026-12-15')) assert.equal(r === null, false, k);
  assert.equal(raison(t, '2026-12-15')[0][1], 'métrique non liée');
  // Un autre libellé « Revenue: growth of 5 % a year » reste publiable.
  assert.deepEqual(publiables('Group revenue: growth of 5% a year, 2027–2030.', '2026-12-15'), ['croissance 5-5 2030']);
});

test('HSBC : « revenue and cost opportunities of around $0.4bn » n’est pas du chiffre d’affaires ; « revenue opportunity » (ASML) reste valide', () => {
  const t = 'We also have an ambition to generate further annualised revenue and cost opportunities of around $0.4bn by the end of 2028 across both our brands in Hong Kong.';
  assert.deepEqual(raison(t, '2026-10-27'), [['chiffre_affaires 0.4-0.4 2028', 'métrique non liée']]);
  const asml = 'We see a revenue opportunity of €44-60 billion in 2030.';
  assert.deepEqual(publiables(asml, '2026-01-28'), ['chiffre_affaires 44-60 2030']);
});

// ------------------------------------------------------------------------------------------------ 5. métrique
test('BP : « Adjusted earnings per share: compound annual growth rate above 10% a year, 2025–2030 » = croissance_bpa', () => {
  const t = 'Adjusted earnings per share: compound annual growth rate above 10% a year, 2025–2030.';
  assert.deepEqual(publiables(t, '2026-12-15'), ['croissance_bpa 10-null 2030']);
  assert.deepEqual(publiables('We target EPS growth of more than 8% a year through 2030.', '2026-03-01'), ['croissance_bpa 8-null 2030']);
  assert.equal(verifierCoherence({ metrique: 'croissance_bpa', unite: '%', devise: null }).ok, true);
  assert.equal(verifierCoherence({ metrique: 'croissance_bpa', unite: 'Md', devise: 'USD' }).ok, false);
  assert.equal(famille({ metrique: 'croissance_bpa', extrait: 'x' }), 'croissance_bpa');
  // Une croissance de chiffre d'affaires voisine d'un BPA n'est pas requalifiée.
  assert.deepEqual(publiables('We target revenue growth of 6% a year through 2030, with EPS growing faster.', '2026-03-01'), ['croissance 6-6 2030']);
});

test('BP : opex — l’objectif principal est ~16 Md$ en 2030 (et -6 Md$) ; les 3,5 Md$ « including » ne sont qu’une composante', () => {
  const t = 'Underlying operating expenditure: around $6 billion lower than 2025 to around $16 billion by 2030, including more than $3.5 billion savings from business improvements and cost efficiency.';
  const r = raison(t, '2026-12-15');
  // 16 Md$ = niveau de charges (charges_exploitation), 6 Md$ = baisse (reduction_couts) : jamais un niveau étiqueté « économie ».
  assert.deepEqual(r.filter(([, x]) => x === null).map(([k]) => k).sort(), ['charges_exploitation 16-16 2030', 'reduction_couts 6-6 2030']);
  assert.deepEqual(r.filter(([, x]) => x !== null), [['reduction_couts 3.5-null 2030', 'ajustement / composante']]);
});

// ------------------------------------------------------------------------------------------------ 6. rappel
test('Philips : « mid-teens Adjusted EBITA margin in 2028 » = marge opérationnelle 14-16 %', () => {
  const t = '• Philips publishes 2026-2028 financial targets, including mid-single-digit comparable sales growth CAGR over the period and mid-teens Adjusted EBITA margin in 2028';
  assert.deepEqual(publiables(t, '2026-02-10').sort(), ['croissance 4-6 2028', 'marge_operationnelle 14-16 2028']);
  const v = (s) => extraireValeurs(s).map((x) => [x.min, x.max]);
  assert.deepEqual(v('a mid-teens margin'), [[14, 16]]);
  assert.deepEqual(v('a low-teens margin'), [[10, 13]]);
  assert.deepEqual(v('high-teens EBITA margin'), [[17, 19]]);
  assert.deepEqual(v('mid-30s and high-20s'), [[34, 36], [27, 29]]);
});

test('Nokia : « comparable operating profit of EUR 2.7 billion to EUR 3.2 billion by 2028 » = ebit (le 2,0 Md€ « generated » est réalisé)', () => {
  const t = 'Nokia is introducing a new long-term financial target to achieve comparable operating profit of EUR 2.7 billion to EUR 3.2 billion by 2028, an increase from the EUR 2.0 billion generated in the last 12 months (Q4’24-Q3’25).';
  const r = raison(t, '2025-11-19', { nom: 'Nokia Oyj', symbole: 'NOK' });
  assert.deepEqual(r, [['ebit 2.7-3.2 2028', null], ['ebit 2-2 2028', 'réalisé/passé']]);
  // La période « (Q4’24-Q3’25) » (douze derniers mois) ne rend pas la phrase « trimestrielle ».
  assert.equal(extraire(t, { dateDocument: '2025-11-19' }).exclus.length, 0);
});

test('juge : un montant rendu en unités pleines (2 700 000 000 pour « 2.7 billion », unité Md) est ramené à l’échelle affichée', () => {
  assert.equal(rameneEchelle(2700000000, 'Md'), 2.7);
  assert.equal(rameneEchelle(3200000000, 'Md'), 3.2);
  assert.equal(rameneEchelle(600000000, 'M'), 600);
  assert.equal(rameneEchelle(2.7, 'Md'), 2.7);
  assert.equal(rameneEchelle(40, '%'), 40);
});

test('Caterpillar : « our 5 to 7 percent CAGR target » (annuel 2026 dans la phrase) = objectif pluriannuel, pas « horizon court »', () => {
  const t = 'For the full-year 2026, we anticipate sales and revenues to grow around the top end of our 5 to 7 percent compound annual growth rate (CAGR) target, as compared to 2025.';
  assert.deepEqual(publiables(t, '2026-02-13', { nom: 'Caterpillar Inc', symbole: 'CAT' }), ['cagr 5-7 CAGR target']);
  // Sans le mot « target » : prévision annuelle ordinaire, toujours exclue.
  assert.deepEqual(publiables('For the full-year 2026, we anticipate sales and revenues to grow by 5 to 7 percent, as compared to 2025.', '2026-02-13'), []);
  // Guidance de capex 2026 : toujours exclue.
  assert.deepEqual(publiables('In 2026, we expect restructuring costs of approximately $300 million to $350 million and capital expenditures of around $3.5 billion.', '2026-02-13'), []);
});

test('Caterpillar / Coca-Cola / PepsiCo : la conversion HTML -> texte (iXBRL « cat-2026….htm », 8-K « tm…_8k.htm ») est saine, 0 candidat = absence d’objectifs', () => {
  const ix = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL"><head><title>cat-20261029</title></head><body>
<div style="display:none"><ix:header><ix:hidden><ix:nonNumeric name="dei:EntityCentralIndexKey" contextRef="c-1">0000018230</ix:nonNumeric></ix:hidden><ix:resources><xbrli:context id="c-1"><xbrli:period><xbrli:instant>2026-10-29</xbrli:instant></xbrli:period></xbrli:context></ix:resources></ix:header></div>
<p><span>Item 2.02 </span><span>Results of Operations and Financial Condition.</span></p>
<p>On <ix:nonNumeric name="dei:DocumentPeriodEndDate" contextRef="c-1">October&#160;29, 2026</ix:nonNumeric>, Caterpillar Inc. issued a press release (Exhibit 99.1).</p>
<p>We target $<ix:nonFraction name="us-gaap:Revenues" contextRef="c-2" unitRef="usd" decimals="-9" scale="9">60</ix:nonFraction> to $100 billion of sales and revenues by 2030 and an adjusted operating margin of <ix:nonFraction name="x:m" contextRef="c-2" unitRef="pure" scale="-2">15</ix:nonFraction> percent to 25 percent.</p>
</body></html>`;
  const txt = htmlVersTexte(ix);
  assert.ok(!/ix:|xbrli|0000018230|display:none/.test(txt), 'en-tête iXBRL caché retiré');
  assert.match(txt, /Item 2\.02 Results of Operations/);
  assert.match(txt, /October 29, 2026, Caterpillar Inc\. issued/);
  assert.deepEqual(publiables(txt, '2026-10-29').sort(), ['chiffre_affaires 60-100 2030', 'marge_operationnelle 15-25 2030']);
  // Mots coupés entre deux éléments en ligne (artefact « growt h of », « inclu de » vu dans les communiqués Coca-Cola) : recollés
  // seulement si le mot entier figure ailleurs dans le document.
  const coupe = '<p>Our organic revenue growth is strong and we include a long-term view.</p><p><span>The company expects to deliver organic revenue (non-GAAP) growt</span><span>h of 4% to 6% through 2030, </span><span style="x">inclu</span><span>de the </span><b>Net</b> <i>sales</i> outlook.</p>';
  assert.match(htmlVersTexte(coupe), /\(non-GAAP\) growth of 4% to 6% through 2030, include the Net sales outlook\./);
  // Deux mots distincts collés par erreur de mise en page ne sont JAMAIS recollés (« operating margin » reste deux mots : la métrique est conservée).
  const deux = '<p>Our operating margin target is 15%.</p><p><span>We target an operating</span><span>margin of 20% by 2030.</span></p>';
  assert.match(htmlVersTexte(deux), /We target an operating margin of 20% by 2030\./);
  assert.ok(!/operatingmargin/i.test(htmlVersTexte(deux)));
  // Texte inconnu ailleurs : pas de recollage non plus (« thecompany »).
  assert.equal(htmlVersTexte('<p><span>the</span><span>company</span> grows</p>'), 'the company grows');
  // HTML échappé dans le texte (blocs de texte d'un instance XBRL d'un dépôt complet « .txt ») : retiré, la feuille de style « margin-bottom » n'est plus lue comme une marge.
  const echappe = '<DOCUMENT><TYPE>EX-101.INS<TEXT><x>&lt;div style=&quot;margin-bottom:4pt&quot;&gt;&lt;span style=&quot;color:#000000&quot;&gt;We target a 15% operating margin by 2030.&lt;/span&gt;&lt;/div&gt;</x></TEXT></DOCUMENT>';
  const te = htmlVersTexte(echappe);
  assert.ok(!/[<>]|style=|margin-bottom/i.test(te), te);
  assert.match(te, /We target a 15% operating margin by 2030\./);
  const k8 = '<html><body><p>On October 15, 2026, Caterpillar Inc.&#8217;s Board&#160;approved&#8212;a plan.</p></body></html>';
  assert.equal(htmlVersTexte(k8), 'On October 15, 2026, Caterpillar Inc.’s Board approved—a plan.');
});
