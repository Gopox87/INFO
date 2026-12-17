// Corrections issues du test à l'aveugle sur 10 entreprises (AAPL, GOOGL, MRK, NVO, SAP, SHEL, SNY, TSM, UBS, UL).
// Phrases réelles relevées dans les journaux du run (aucun réseau) ; le rejeu figé lit test/fixtures/rejeu-aveugle-pc/.
// Le rejeu ne mesure que la PRÉCISION ; le rappel est testé en passant les paragraphes réels dans l'extracteur puis dans les règles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extraire, decouperPhrases } from '../src/extracteur.js';
import { extraireValeurs } from '../src/nombres.js';
import { raisonFiltre, rejouerObjectifs, definirHorloge } from '../src/regles.js';

// Règle « échu » : horloge figée à la date du run rejoué (les cibles 2027-2030 de ces rejeux ne doivent pas devenir échues avec le temps).
definirHorloge(() => new Date('2026-12-17T00:00:00Z'));
import { verifierCoherence } from '../src/verification.js';
import { famille, metriqueConnue } from '../src/familles.js';
import { dedoublonnerParDate } from '../src/pipeline.js';
import { validerResultats } from '../src/valider-resultats.js';

const NOMS = { AAPL: 'Apple Inc.', GOOGL: 'Alphabet Inc.', NVO: 'Novo Nordisk A/S', SAP: 'SAP SE', TSM: 'Taiwan Semiconductor Manufacturing Co. Ltd.', UBS: 'UBS Group AG', SHEL: 'Shell plc', UL: 'Unilever PLC', SNY: 'Sanofi', MRK: 'Merck & Co., Inc.' };
const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-aveugle-pc/' + s + '.json', import.meta.url), 'utf8'));

/** Extrait un paragraphe, applique les règles et la cohérence : retourne les candidats avec leur sort (publiable ou non). */
function traiter(texte, date, ctx = {}) {
  return extraire(texte, { dateDocument: date }).candidats.map((c) => {
    const f = raisonFiltre(c, c.extrait, { date, ...ctx, contexte: c.contexte_regles });
    const coh = verifierCoherence({ metrique: c.metrique, unite: c.unite, devise: c.devise });
    return { c, raison: f ? f.raison : null, coherent: coh.ok };
  });
}
const publiables = (r) => r.filter((x) => !x.raison && x.coherent).map((x) => x.c);
const cle = (c) => `${c.metrique} ${c.valeur_min}-${c.valeur_max} ${c.annee_cible || c.horizon}`;

// ------------------------------------------------------------------------------------------------ rejeu figé (précision)
test('rejeu aveugle : SHEL 0 (demande de GNL, effet d’acquisition), SNY 1 (accord de cession écarté), TSM 2, UBS 0 (question d’analyste), UL 2, autres 0', () => {
  const rejeu = (s) => rejouerObjectifs(lire(s).objectifs, { nom: NOMS[s], symbole: s }, dedoublonnerParDate);
  const sig = (s) => rejeu(s).gardes.map(cle).sort();
  for (const s of ['AAPL', 'GOOGL', 'MRK', 'NVO', 'SAP']) assert.deepEqual(sig(s), [], s);
  const shel = rejeu('SHEL');
  assert.deepEqual(shel.gardes, []);
  assert.deepEqual(shel.exclus.map((x) => x.raison).sort(), ['effet d’une opération', 'marché']);
  assert.deepEqual(sig('SNY'), ['chiffre_affaires 25-25 2030']);
  assert.equal(rejeu('SNY').exclus[0].raison, 'engagement contractuel');
  // TSM : 25 % (2029) et 56 % ; le ROE 27–29 % publié comme marge brute, le 53 % comme CAGR et le 25 % comme marge sont écartés.
  assert.deepEqual(sig('TSM'), ['cagr 25-25 2029', 'marge_brute 56-56 2029']);
  assert.deepEqual(rejeu('UBS').exclus.map((x) => x.raison), ['question/transcription']);
  assert.deepEqual(sig('UBS'), []);
  assert.deepEqual(sig('UL'), ['croissance 2-null medium-term', 'croissance 4-6 medium-term']);
});

test('contrat resultats : un objectif « medium-term » sans année reste publié avec un horizon textuel (schéma oneOf)', () => {
  const r = lire('UL');
  assert.deepEqual(validerResultats(r), { ok: true, erreurs: [] });
  for (const x of r.objectifs) assert.ok(x.horizon && !('annee_cible' in x));
});

// ------------------------------------------------------------------------------------------------ nombres
test('nombres : « 40--50% » et « $20--22 billion » (tirets doublés de la conversion) sont des fourchettes', () => {
  const [a] = extraireValeurs('we are targeting 40--50% of our cash flow');
  assert.deepEqual([a.min, a.max, a.unite], [40, 50, '%']);
  const [b] = extraireValeurs('cash capital expenditure within the range of $20--22 billion per year');
  assert.deepEqual([b.min, b.max, b.unite, b.devise], [20, 22, 'Md', 'USD']);
});

test('familles : ROE, ratio coûts/revenus, FCF par action, distributions, réduction de coûts et capex sont des familles connues', () => {
  for (const m of ['roe', 'ratio_cout_revenu', 'fcf_par_action', 'distributions', 'reduction_couts', 'capex']) assert.ok(metriqueConnue({ metrique: m, extrait: '' }), m);
  assert.equal(famille({ metrique: 'roe', extrait: '' }), 'roe');
});

test('cohérence : FCF par action / distributions en %, ROE et ratio coûts/revenus en %, capex et réduction de coûts en montant', () => {
  assert.ok(verifierCoherence({ metrique: 'fcf_par_action', unite: '%' }).ok);
  assert.ok(verifierCoherence({ metrique: 'distributions', unite: '%' }).ok);
  assert.ok(verifierCoherence({ metrique: 'roe', unite: '%' }).ok);
  assert.ok(verifierCoherence({ metrique: 'ratio_cout_revenu', unite: '%' }).ok);
  assert.ok(verifierCoherence({ metrique: 'capex', unite: 'Md', devise: 'USD' }).ok);
  assert.ok(verifierCoherence({ metrique: 'reduction_couts', unite: 'Md', devise: 'USD' }).ok);
  assert.equal(verifierCoherence({ metrique: 'capex', unite: '%' }).ok, false);
  assert.equal(verifierCoherence({ metrique: 'roe', unite: 'Md', devise: 'USD' }).ok, false);
});

// ------------------------------------------------------------------------------------------------ rappel : Shell
const CTX_SHEL = { nom: NOMS.SHEL, symbole: 'SHEL' };
const SHEL_PUCES =
  'Capital Markets Day 2025 presented an update to our financial targets. Financial discipline and strategic focus Our strengthened financial framework positions us to drive long-term value creation, with disciplined capital allocation and a commitment to deliver resilient returns through the cycle. Updates to our financial targets: ￮ Enhance shareholder distributions from 30–40% to 40–50% of cash flow from operating activities* through the cycle, continuing to prioritise share buybacks while maintaining the 4% a year progressive dividend policy. ￮ Increase the structural cost reduction* target from $2--3 billion by the end of 2025 to a cumulative $5–7 billion by the end of 2028, compared with 2022. ￮ Maintain capital discipline with cash capital expenditure* range lowered to $20--22 billion a year for 2025--2028 from $22--25 billion a year for 2024--2025. ￮ Grow normalised free cash flow per share* on average by more than 10% a year through to 2030.';

test('rappel Shell (liste à puces) : FCF/action > 10 %/an 2030, distributions 40–50 % through the cycle, coûts 5–7 Md 2028, capex 20–22 Md 2028', () => {
  const p = publiables(traiter(SHEL_PUCES, '2026-03-12', CTX_SHEL)).map(cle).sort();
  assert.deepEqual(p, ['capex 20-22 2028', 'distributions 40-50 through the cycle', 'fcf_par_action 10-null 2030', 'reduction_couts 5-7 2028']);
});

const SHEL_PROSE =
  'This will support us in achieving our target to grow normalised free cash flow per share* by more than 10% on average per year to 2030. We plan cash capital expenditure* within the range of $20--22 billion per year between 2025 and 2028, with $21 billion in 2025. In addition, we are targeting 40--50% of our cash flow from operating activities through the cycle for shareholder distributions*. Furthermore, we will continue to reduce structural costs, targeting $5--7 billion in cumulative savings by the end of 2028 compared with 2022.';

test('rappel Shell (prose) : mêmes objectifs ; le « $21 billion in 2025 » (année passée) est écarté', () => {
  const r = traiter(SHEL_PROSE, '2026-03-12', CTX_SHEL);
  assert.deepEqual(publiables(r).map(cle).sort(), ['capex 20-22 2028', 'distributions 40-50 through the cycle', 'fcf_par_action 10-null 2030', 'reduction_couts 5-7 2028']);
  assert.ok(r.some((x) => x.c.valeur_min === 21 && x.raison === 'réalisé/passé'));
});

test('rappel Shell (tableau) : « > 10 % p.a. normalised free cash flow growth per share* through to 2030 » (p.a. ne ferme pas la phrase)', () => {
  const r = traiter('> 10 % p.a. normalised free cash flow growth per share*through to 2030', '2026-03-12', CTX_SHEL);
  assert.deepEqual(publiables(r).map(cle), ['fcf_par_action 10-null 2030']);
});

test('règle : « free cash flow per share » à côté du chiffre n’est plus « métrique non liée » (libellé de plusieurs mots)', () => {
  const o = { metrique: 'fcf_par_action', valeur_min: 10, valeur_max: null, unite: '%', annee_cible: 2030 };
  const t = 'Grow normalised free cash flow per share* on average by more than 10% a year through to 2030.';
  assert.equal(raisonFiltre(o, t, { date: '2026-03-12', ...CTX_SHEL }), null);
});

test('règle : « through the cycle » compte comme horizon long terme (publié avec horizon textuel)', () => {
  const r = traiter('In addition, we are targeting 40--50% of our cash flow from operating activities through the cycle for shareholder distributions*.', '2026-03-12', CTX_SHEL);
  const d = publiables(r);
  assert.equal(d.length, 1);
  assert.equal(d[0].annee_cible, null);
  assert.equal(d[0].horizon.toLowerCase(), 'through the cycle');
});

test('règle : ancien objectif « from X to Y » écarté, le nouveau gardé (distributions, coûts, capex)', () => {
  const r = traiter(SHEL_PUCES, '2026-03-12', CTX_SHEL);
  const anciens = r.filter((x) => x.raison === 'valeur de départ / ancien objectif').map((x) => x.c.valeur_min + '-' + x.c.valeur_max).sort();
  assert.deepEqual(anciens, ['2-3', '22-25', '30-40']);
});

test('règle : « 4% a year progressive dividend policy » n’est pas rattaché à « shareholder distributions »', () => {
  const r = traiter(SHEL_PUCES, '2026-03-12', CTX_SHEL);
  const q = r.find((x) => x.c.valeur_min === 4 && x.c.valeur_max === 4);
  assert.ok(!q || q.raison === 'métrique non liée');
});

test('précision Shell : demande mondiale de GNL (« Outlook ») = marché, malgré le nom de l’entreprise dans la phrase', () => {
  const t = "Shell's 2025 LNG Outlook forecasts global demand for LNG to rise by around 60% by 2040, largely driven by economic growth in Asia.";
  const r = traiter(t, '2026-03-12', CTX_SHEL);
  assert.ok(r.length >= 1);
  assert.deepEqual(publiables(r), []);
  assert.ok(r.every((x) => x.raison === 'marché'));
  assert.ok(!raisonFiltre({ metrique: 'croissance', valeur_min: 10, valeur_max: null, unite: '%', annee_cible: 2030 }, 'We expect demand for our products to grow by more than 10% a year to 2030.', { date: '2026-03-12', ...CTX_SHEL }));
});

test('précision Shell : production liée à une acquisition (« This acquisition increases Shell’s production CAGR from 1% to 4% ») écartée', () => {
  const t1 = 'This acquisition increases Shell’s production CAGR from 1% as outlined at our 2025 Capital Market’s Day to 4% 3 , compared to 2025, and supports Shell’s aim to sustain material liquids production of ~1.4 million barrels per day towards 2030 and beyond.';
  assert.deepEqual(publiables(traiter(t1, '2026-03-12', CTX_SHEL)), []);
  const t2 = "The acquisition accelerates Shell's strategy by adding approximately 370 kboe/d immediately across liquids and gas, supporting a production compound annual growth rate (CAGR) of around 4% through to 2030.";
  const r2 = traiter(t2, '2026-03-12', CTX_SHEL);
  assert.ok(r2.length >= 1 && r2.every((x) => x.raison === 'effet d’une opération'));
  // sans l'opération, une croissance de production physique n'est pas un objectif financier
  const o = { metrique: 'cagr', valeur_min: 4, valeur_max: null, unite: '%', annee_cible: 2030 };
  assert.equal(raisonFiltre(o, 'We expect our production CAGR to reach 4% through to 2030.', { date: '2026-03-12', ...CTX_SHEL }).raison, 'métrique non liée');
});

// ------------------------------------------------------------------------------------------------ rappel : TSMC
const TSM_2026 =
  'Unleash Innovation &copy; 132026 TSMC, Ltd TSMC Property Future Outlook Based on our current business outlook, management expects: ▪ 2026 revenue to increase by close to 30% in US dollar terms From 2024 to 2029, management expects: ▪ Revenue CAGR to approach 25% in US dollar terms ▪ Long-term gross margin to be 56% and higher through the cycle ▪ ROE to be high-20s% through the cycle';
const CTX_TSM = { nom: NOMS.TSM, symbole: 'TSM' };

test('rappel TSMC 2026 : CAGR 25 % (2029), marge brute 56 %, ROE 27–29 % avec la métrique de SA puce (plus de ROE publié en marge brute)', () => {
  const r = traiter(TSM_2026, '2026-01-15', CTX_TSM);
  const p = publiables(r);
  assert.deepEqual(p.map((c) => c.metrique + ' ' + c.valeur_min + '-' + c.valeur_max).sort(), ['cagr 25-25', 'marge_brute 56-56', 'roe 27-29']);
  assert.equal(p.find((c) => c.metrique === 'cagr').annee_cible, 2029);
  assert.equal(p.find((c) => c.metrique === 'roe').horizon.toLowerCase(), 'through the cycle');
  // aucun candidat « marge brute 27–29 »
  assert.ok(!r.some((x) => x.c.metrique === 'marge_brute' && x.c.valeur_min === 27));
});

test('précision TSMC 2024 : « 15-20% revenue CAGR, 53% and higher gross margin, 25% and higher return on equity » : chaque nombre rattaché à son libellé', () => {
  const t = 'The company remains committed to its long-term financial goals, which are 15-20% revenue compound annual growth rate (CAGR) in USD terms, 53% and higher gross margin, and 25% and higher return on equity.';
  const p = publiables(traiter(t, '2024-01-18', CTX_TSM));
  assert.deepEqual(p.map((c) => c.metrique + ' ' + c.valeur_min + '-' + c.valeur_max).sort(), ['cagr 15-20', 'marge_brute 53-53', 'roe 25-25']);
});

test('précision TSMC : une métrique de rattachement fausse (53 % en CAGR, 25 % en marge brute) est « métrique non liée » (clause de l’énumération)', () => {
  const t = 'The company remains committed to its long-term financial goals, which are 15-20% revenue compound annual growth rate (CAGR) in USD terms, 53% and higher gross margin, and 25% and higher return on equity';
  const f = (m, v) => raisonFiltre({ metrique: m, valeur_min: v, valeur_max: v, unite: '%', annee_cible: null, horizon: 'long-term' }, t, { date: '2024-01-18', ...CTX_TSM });
  assert.equal(f('cagr', 53).raison, 'métrique non liée');
  assert.equal(f('marge_brute', 25).raison, 'métrique non liée');
  assert.equal(f('marge_brute', 53), null);
  assert.equal(f('roe', 25), null);
});

test('règle : ROE « high-20s% » (27–29) est rattaché à sa métrique (approximation retrouvée dans le texte)', () => {
  const t = '▪ ROE to be high-20s% through the cycle';
  const f = (m) => raisonFiltre({ metrique: m, valeur_min: 27, valeur_max: 29, unite: '%', annee_cible: null, horizon: 'through the cycle' }, t, { date: '2026-01-15', ...CTX_TSM });
  assert.equal(f('roe'), null);
  assert.equal(f('marge_brute').raison, 'métrique non liée');
});

test('remplacement : le TSMC 2026 (dates récentes) remplace les objectifs 2024 sans année de fin de la même famille', () => {
  const mk = (metrique, v, annee, horizon, date) => ({ metrique, valeur_min: v, valeur_max: v, unite: '%', devise: null, annee_cible: annee, horizon, statut: 'confirme', source: { type: 'autre', date, url: 'https://www.sec.gov/x/' + date }, extrait: metrique === 'cagr' ? 'revenue CAGR' : metrique });
  const r = dedoublonnerParDate([mk('cagr', 15, null, 'long-term', '2024-01-18'), mk('marge_brute', 53, null, 'long-term', '2024-01-18'), mk('roe', 25, null, 'long-term', '2024-01-18'), mk('cagr', 25, 2029, null, '2026-01-15'), mk('marge_brute', 56, null, 'Long-term', '2026-01-15'), mk('roe', 28, null, 'through the cycle', '2026-01-15')]);
  assert.deepEqual(r.gardes.map((o) => o.source.date), ['2026-01-15', '2026-01-15', '2026-01-15']);
  assert.equal(r.remplaces.length, 3);
});

// ------------------------------------------------------------------------------------------------ UBS, Sanofi, Unilever, Merck
test('précision UBS : question d’analyste d’une transcription (« you know, what is the kind of plan or ») écartée', () => {
  const t = '15% PBT margin in 2027, you know, what is the kind of plan or';
  const r = traiter(t, '2026-02-04', { nom: NOMS.UBS, symbole: 'UBS' });
  assert.ok(r.length >= 1 && r.every((x) => x.raison === 'question/transcription'));
  // une déclaration de la direction reste publiée
  const o = { metrique: 'marge', valeur_min: 15, valeur_max: 15, unite: '%', annee_cible: 2027 };
  assert.equal(raisonFiltre(o, 'We target a 15% PBT margin in 2027.', { date: '2025-02-04', nom: NOMS.UBS, symbole: 'UBS' }), null);
  // « Analyst Day » n'est pas une question
  assert.equal(raisonFiltre(o, 'At our Investor and Analyst Day we set a target of a 15% PBT margin in 2027.', { date: '2025-02-04', nom: NOMS.UBS, symbole: 'UBS' }), null);
});

test('rappel UBS (phrase de forme typique, non relevée dans les journaux) : RoCET1 ~18 % et ratio coûts/revenus ~67 % en 2028', () => {
  const t = 'We aim to reach a return on CET1 capital of approximately 18% and a cost/income ratio of approximately 67% in 2028.';
  const p = publiables(traiter(t, '2026-02-04', { nom: NOMS.UBS, symbole: 'UBS' }));
  assert.deepEqual(p.map(cle).sort(), ['ratio_cout_revenu 67-67 2028', 'roe 18-18 2028']);
  const sigle = publiables(traiter('Group target: RoCET1 of around 18% and cost/income ratio of around 67% by 2028.', '2026-02-04', { nom: NOMS.UBS, symbole: 'UBS' }));
  assert.deepEqual(sigle.map(cle).sort(), ['ratio_cout_revenu 67-67 2028', 'roe 18-18 2028']);
});

test('précision Sanofi : engagement contractuel d’un accord de cession (« Under the terms of the agreement, Sanofi committed to target… ») écarté ; Dupixent 25 Md gardé', () => {
  const t = 'Under the terms of the agreement, Sanofi committed to target annual net sales of approximately € 300 million for a list of specified active ingredients until the agreement expires in 2026.';
  const r = traiter(t, '2026-03-12', { nom: NOMS.SNY, symbole: 'SNY' });
  assert.ok(r.length >= 1 && r.every((x) => x.raison === 'engagement contractuel'));
  const d = traiter("Looking ahead, we're confident in our trajectory of profitable growth: Dupixent sales are now expected to reach around €25 billion in 2030.", '2026-07-30', { nom: NOMS.SNY, symbole: 'SNY' });
  assert.deepEqual(publiables(d).map(cle), ['chiffre_affaires 25-25 2030']);
});

test('rappel Unilever : « medium-term algorithm » croissance des ventes 4–6 % et volume ≥ 2 % sans année : publiés avec horizon textuel', () => {
  const t = 'The plans set out at the Investor Event will support Unilever’s medium-term financial algorithm: annual underlying sales growth of 4–6%, with underlying volume growth of at least 2% and modest improvement in underlying operating margin.';
  const p = publiables(traiter(t, '2026-06-01', { nom: NOMS.UL, symbole: 'UL' }));
  assert.deepEqual(p.map(cle).sort(), ['croissance 2-null medium-term', 'croissance 4-6 medium-term']);
  assert.ok(p.every((c) => c.annee_cible === null && c.horizon));
  assert.equal(famille({ metrique: 'croissance', extrait: t }), 'croissance_ca');
});

test('rappel Merck (phrase de forme typique) : « more than $70 billion … mid-2030s » = horizon textuel, pas l’année 2030', () => {
  const t = 'We see the potential for more than $70 billion in annual revenues from our new growth drivers in the mid-2030s.';
  const p = publiables(traiter(t, '2026-02-04', { nom: NOMS.MRK, symbole: 'MRK' }));
  assert.deepEqual(p.map((c) => [c.metrique, c.valeur_min, c.annee_cible, c.horizon]), [['chiffre_affaires', 70, null, 'mid-2030s']]);
});

// ------------------------------------------------------------------------------------------------ extracteur : puces, payout
test('extracteur : une puce est une phrase à part (« ▪ … ▪ … » aplatis par le PDF)', () => {
  const t = 'Outlook: ▪ Revenue CAGR to approach 25% ▪ ROE to be high-20s%';
  const ph = decouperPhrases(t).map(([a, b]) => t.slice(a, b).trim());
  assert.deepEqual(ph, ['Outlook:', '▪ Revenue CAGR to approach 25%', '▪ ROE to be high-20s%']);
});

test('extracteur : « payout ratio » (distribution) n’est pas écarté comme rémunération', () => {
  const p = publiables(traiter('We target a dividend payout ratio of 40% in 2028.', '2026-02-04', { nom: 'Test Corp', symbole: 'TST' }));
  assert.deepEqual(p.map(cle), ['distributions 40-40 2028']);
});

test('non-régression : ASML « between €44 billion and €60 billion in 2030, with a gross margin between 56% and 60% » inchangé', () => {
  const p = publiables(traiter('Net sales are expected to be between €44 billion and €60 billion in 2030, with a gross margin between 56% and 60%.', '2024-11-18', { nom: 'ASML Holding N.V.', symbole: 'ASML' }));
  assert.deepEqual(p.map(cle).sort(), ['chiffre_affaires 44-60 2030', 'marge_brute 56-60 2030']);
});
