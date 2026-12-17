// Corrections issues du run aa335b8 (lot 4 à l'aveugle : DEO BCS TTE RACE STLA LOGI MDT MMM WMT SONY).
// Phrases réelles relevées dans les journaux ; rejeu figé sur test/fixtures/rejeu-aa335b8/ (objectifs validés par le juge + contexte des règles, aucun réseau).
// Horloge injectée : « aujourd'hui » = 2026-12-17.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extraire } from '../src/extracteur.js';
import { extraireValeurs } from '../src/nombres.js';
import { raisonFiltre, rejouerObjectifs, dedoublonnerIdentiques } from '../src/regles.js';
import { verifierCoherence, reconcilierEcriture } from '../src/verification.js';
import { resoudre } from '../src/elargissement.js';
import { creerJugeFactice } from '../src/juge.js';
import { dedoublonnerParDate, traiterEntreprise } from '../src/pipeline.js';

const AUJ = '2026-12-17';
const NOMS = { DEO: 'Diageo plc', BCS: 'Barclays PLC', TTE: 'TotalEnergies SE', RACE: 'Ferrari N.V.', STLA: 'Stellantis N.V.', LOGI: 'Logitech', MDT: 'Medtronic', MMM: '3M', WMT: 'Walmart', SONY: 'Sony Group' };
const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-aa335b8/' + s + '.json', import.meta.url), 'utf8'));
const rejeu = (s, ctx = {}) => rejouerObjectifs(lire(s).objectifs, { nom: NOMS[s], symbole: s, aujourdhui: AUJ, ...ctx }, dedoublonnerParDate);
const cle = (c) => `${c.metrique} ${c.valeur_min}-${c.valeur_max} ${c.annee_cible || c.horizon}`;
const publiables = (texte, date, ctx = {}) =>
  extraire(texte, { dateDocument: date })
    .candidats.filter((c) => !raisonFiltre(c, c.extrait, { date, aujourdhui: AUJ, ...ctx, contexte: c.contexte_regles }) && verifierCoherence({ metrique: c.metrique, unite: c.unite, devise: c.devise }).ok)
    .map((c) => `${cle(c)} ${c.unite}`);
const raison = (c, texte, date, ctx = {}) => (raisonFiltre(c, texte, { date, aujourdhui: AUJ, ...ctx }) || {}).raison || null;
const DOC = (texte, date = '2026-07-28') => [{ type: '6-K', date, url: 'https://www.sec.gov/Archives/edgar/data/1/2/a.htm', texte }];

// ------------------------------------------------------------------------------------------------ rejeu figé
test('rejeu aa335b8 : objectifs gardés par entreprise (avant : DEO 3, BCS 4, TTE 6, STLA 5, RACE 6, MMM 1)', () => {
  const sig = (s) => rejeu(s).gardes.map(cle).sort();
  // Diageo : le capex de 3,75 Md$ introduit par « After investing » est une hypothèse (n'est plus un objectif).
  assert.deepEqual(sig('DEO'), ['croissance 5-7 medium term', 'reduction_couts 625-625 over the next 3 years']);
  // Barclays : 14,8 % (« delivered … in H126 ») est réalisé ; 13,5 % : fragment sans verbe dans le rejeu figé (le contexte complet « For Q126, … delivered » est
  // rattaché par l'extracteur corrigé). Les >£15bn de distributions sont en Md GBP.
  assert.deepEqual(sig('BCS'), ['cagr 5-5 2028', 'distributions 15-15 2028', 'reduction_couts 2-2 2028', 'roe 14-14 2028']);
  // TotalEnergies : plus de sensibilité CO 2 ni de variation de guidance (« lowering … by $1 billion »).
  assert.deepEqual(sig('TTE'), ['croissance 2-3 2035', 'croissance 5-null 2030', 'fcf 10-10 2030']);
  // Stellantis : plus de 5–7 % fusionné ni d'hypothèse de test de dépréciation (le 7 % 2028 est le candidat d'ancienne extraction : année corrigée par l'extracteur, voir plus bas).
  assert.deepEqual(sig('STLA'), ['fcf 6-6 2030', 'marge 5-5 2028', 'marge 7-7 2030', 'reduction_couts 6-6 2028']);
  assert.deepEqual(sig('RACE'), ['capex 4.7-4.7 2030', 'ebit 2.75-null 2030', 'ebitda 3.6-null 2030', 'fcf 8-8 2030', 'marge 30-null 2030', 'marge_ebitda 40-null 2030']);
  assert.deepEqual(sig('MMM'), ['marge_operationnelle 25-25 2027']);
  for (const s of ['LOGI', 'MDT', 'WMT', 'SONY']) assert.deepEqual(sig(s), [], s);
});

test('rejeu aa335b8 : raisons d’exclusion (réalisé, sensibilité, hypothèse, variation de guidance, doublon)', () => {
  const ex = (s) => rejeu(s).exclus.map((x) => cle(x.objet) + ' => ' + x.raison).sort();
  assert.deepEqual(ex('DEO'), ['cagr 4.4-4.4 2023 => échu', 'capex 3.75-3.75 over 3 years => ajustement / composante']);
  assert.deepEqual(ex('BCS'), ['roe 13.5-13.5 2028 => année absente du texte', 'roe 14.8-14.8 2028 => réalisé/passé']);
  assert.deepEqual(ex('TTE').filter((x) => !/remplacé/.test(x)), ['capex 1-1 2030 => variation de guidance', 'capex 7.5-7.5 2030 => métrique non liée', 'resultat_net 0.2-0.2 2030 => sensibilité / hypothèse', 'resultat_net 0.5-0.5 2030 => sensibilité / hypothèse', 'resultat_net 0.8-0.8 2029 => sensibilité / hypothèse']);
  assert.deepEqual(ex('STLA').filter((x) => /sensibilité/.test(x)).length, 3);
});

test('rejeu aa335b8 : unité Md conservée (« £15bn » = 15 Md GBP, jamais 15 M) et 5–7 % de Stellantis ramené à ses deux valeurs', () => {
  const o = rejeu('BCS').gardes.find((x) => x.metrique === 'distributions');
  assert.equal(o.unite, 'Md');
  assert.equal(o.devise, 'GBP');
  assert.equal(o.valeur_min, 15);
  // Le rejeu fige la sortie du juge (5–7 % « corrigé ») : sans la valeur du candidat, la fusion subsiste ; avec elle, repli sur la valeur écrite.
  const fusion = lire('STLA').objectifs.filter((x) => x.valeur_min === 5 && x.valeur_max === 7);
  assert.equal(fusion.length, 2, 'les deux candidats du paragraphe avaient été corrigés en 5–7 %');
  assert.ok(!rejeu('STLA').gardes.some((x) => x.valeur_min === 5 && x.valeur_max === 7));
});

// ------------------------------------------------------------------------------------------------ 1. unité
test('1. cohérence valeur / unité / écriture : « £15bn » -> 15 Md GBP, « £40 billion » -> 40 Md GBP', () => {
  const t15 = 'delivering Group RoTE of greater than 14% in 2028 and greater than £15bn of capital distributions to shareholders between 2026 and 2028.';
  const r = reconcilierEcriture({ valeur_min: 15, valeur_max: 15, unite: 'M', devise: 'GBP' }, t15);
  assert.equal(r.action, 'unite_corrigee');
  assert.deepEqual([r.valeurs.unite, r.valeurs.devise, r.valeurs.valeur_min], ['Md', 'GBP', 15]);
  const t40 = "the Group's existing ambition for sales of >£40 billion by 2031 and to strengthen core operating profit";
  assert.equal(reconcilierEcriture({ valeur_min: 40, valeur_max: null, unite: 'M', devise: 'GBP' }, t40).valeurs.unite, 'Md');
  assert.equal(reconcilierEcriture({ valeur_min: 40, valeur_max: null, unite: 'Md', devise: 'GBP' }, t40).action, 'conforme');
  // « 750 m » reste en M ; une devise changée par le juge est corrigée d'après le symbole.
  assert.equal(reconcilierEcriture({ valeur_min: 750, valeur_max: 750, unite: 'Md', devise: 'USD' }, 'about £750m of savings').valeurs.unite, 'M');
  assert.equal(reconcilierEcriture({ valeur_min: 750, valeur_max: 750, unite: 'M', devise: 'USD' }, 'about £750m of savings').valeurs.devise, 'GBP');
  // Nombres absents du texte comme valeur écrite : valeurs du candidat conservées si on les donne.
  const rep = { valeur_min: 5, valeur_max: 5, unite: '%', devise: null };
  const f = reconcilierEcriture({ valeur_min: 5, valeur_max: 7, unite: '%', devise: null }, 'AOI margin of 5 percent by 2028 and 7 percent by 2030', rep);
  assert.equal(f.action, 'repli');
  assert.deepEqual([f.valeurs.valeur_min, f.valeurs.valeur_max], [5, 5]);
});

test('1. juge qui écrit « M » pour « £15bn » (cause : sortie du modèle, jamais contrôlée) : l’unité est corrigée d’après le texte', async () => {
  const t = 'Our aim is to secure sustainably higher returns through to 2028 and beyond, delivering Group RoTE of greater than 14% in 2028 and greater than £15bn of capital distributions to shareholders between 2026 and 2028.';
  const { blocs, candidats } = extraire(t, { dateDocument: '2026-02-10' });
  const cand = candidats.find((c) => c.metrique === 'distributions');
  assert.deepEqual([cand.valeur_min, cand.unite, cand.devise], [15, 'Md', 'GBP']);
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 15, valeur_max: 15, unite: 'M', devise: 'GBP', annee: 2028 }) });
  const r = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: '2026-02-10' });
  assert.equal(r.decision, 'corrige');
  assert.deepEqual([r.objectif.valeur_min, r.objectif.unite, r.objectif.devise], [15, 'Md', 'GBP']);
  assert.match(r.etapes[0].note, /cohérence valeur \/ écriture/);
});

// ------------------------------------------------------------------------------------------------ 2. réalisé
test('2. Barclays : « delivered a RoTE of 14.8% in H126 » est réalisé ; l’année 2028 d’une autre clause ne fait pas de cette valeur une cible', () => {
  const t = 'Barclays delivered a return on tangible equity (RoTE) of 14.8% in H126, announced £2.3bn total capital distributions, and is on track to deliver its 2026 and 2028 targets';
  assert.deepEqual(publiables(t, '2026-07-28'), []);
  const o = { metrique: 'roe', valeur_min: 14.8, valeur_max: 14.8, unite: '%', annee_cible: 2028 };
  assert.equal(raison(o, t, '2026-07-28'), 'réalisé/passé');
  // période réalisée seule, verbes passés : reported / achieved / was ; semestre et trimestre
  assert.equal(raison({ metrique: 'roe', valeur_min: 14.8, valeur_max: 14.8, unite: '%', annee_cible: 2028 }, 'RoTE of 14.8% in H126 and 2028 targets confirmed.', '2026-07-28'), 'réalisé/passé');
  assert.equal(raison({ metrique: 'roe', valeur_min: 12, valeur_max: 12, unite: '%', annee_cible: 2028 }, 'RoTE of 12% in Q3 2026, on the way to the 2028 ambition.', '2026-10-28'), 'réalisé/passé');
  assert.equal(raison({ metrique: 'marge_operationnelle', valeur_min: 12.3, valeur_max: 12.3, unite: '%', annee_cible: 2028 }, 'The group reported an operating margin of 12.3% and confirmed its 2028 ambition.', '2026-10-28'), 'réalisé/passé');
  assert.equal(raison({ metrique: 'marge_operationnelle', valeur_min: 12.3, valeur_max: 12.3, unite: '%', annee_cible: 2028 }, 'Our operating margin was 12.3% and we confirm our 2028 ambition.', '2026-10-28'), 'réalisé/passé');
  // ne pas confondre : cible prospective, « reported » adjectif, « deliver » à l'infinitif
  const cible = { metrique: 'roe', valeur_min: 14, valeur_max: null, unite: '%', annee_cible: 2028 };
  assert.equal(raison(cible, 'Barclays is on track to deliver RoTE of greater than 14% in 2028.', '2026-07-28'), null);
  assert.equal(raison({ metrique: 'ratio_cout_revenu', valeur_min: 68, valeur_max: 68, unite: '%', annee_cible: 2028 }, 'a reported cost / income ratio of around 68% by 2028;', '2026-02-10'), null);
  assert.equal(raison(cible, 'Barclays delivered strong results and targets a return on tangible equity of greater than 14% in 2028.', '2026-07-28'), null);
});

// ------------------------------------------------------------------------------------------------ 3. fusion
test('3. Stellantis : « 5 percent by 2028 and 7 percent by 2030 » = deux objectifs, chacun avec son année', () => {
  const t = '• AOI margin of 5 percent by 2028 and 7 percent by 2030, with improvements expected in the near term;';
  assert.deepEqual(publiables(t, '2026-07-30'), ['marge 5-5 2028 %', 'marge 7-7 2030 %']);
  assert.deepEqual(publiables('• AOI margin of 7% by 2030, with significant improvements in the near term;', '2026-05-22'), ['marge 7-7 2030 %']);
});

test('3. Stellantis : le juge qui « corrige » en 5–7 % est ramené à la valeur du candidat (aucune fusion) ; les deux phrases de 7 % 2030 sont dédoublonnées', async () => {
  const t = '• AOI margin of 5 percent by 2028 and 7 percent by 2030, with improvements expected in the near term;';
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 5, valeur_max: 7, unite: '%', devise: null, annee: 2028 }) });
  const r = await traiterEntreprise({ symbole: 'STLA', nom: 'Stellantis N.V.', cik: '1' }, { client: null, juge, documents: DOC(t, '2026-07-30'), dateReference: '2026-12-17' });
  assert.deepEqual(r.objectifs.map((o) => [o.valeur_min, o.valeur_max, o.annee_cible]).sort(), [[5, 5, 2028], [7, 7, 2030]]);
  // deux documents, même cible « 7 % by 2030 » : une seule entrée (la plus récente)
  const mk = (date) => ({ metrique: 'marge', valeur_min: 7, valeur_max: 7, unite: '%', devise: null, annee_cible: 2030, statut: 'confirme', source: { type: '6-K', date, url: 'https://www.sec.gov/Archives/edgar/data/1/' + date }, extrait: 'AOI margin of 7% by 2030' });
  const d = dedoublonnerIdentiques([mk('2026-05-22'), mk('2026-07-30')]);
  assert.equal(d.gardes.length, 1);
  assert.equal(d.gardes[0].source.date, '2026-07-30');
});

test('3. BP : « around $6 billion lower than 2025 to around $16 billion by 2030 » n’est pas une fourchette 6–16', async () => {
  const t = 'Underlying operating expenditure: around $6 billion lower than 2025 to around $16 billion by 2030, including more than $3.5 billion savings from business improvements and cost efficiency.';
  assert.deepEqual(extraireValeurs('around $6 billion lower than 2025 to around $16 billion by 2030').map((v) => [v.min, v.max]), [[6, 6], [16, 16]]);
  assert.deepEqual(extraireValeurs('growth of 5% to $16 billion').map((v) => [v.min, v.max, v.unite]), [[5, 5, '%'], [16, 16, 'Md']]);
  assert.deepEqual(extraireValeurs('operating margin of 13% to 17% by 2028').map((v) => [v.min, v.max]), [[13, 17]]);
  const { blocs, candidats } = extraire(t, { dateDocument: '2026-12-15' });
  const cand = candidats.find((c) => c.metrique === 'reduction_couts' && c.valeur_min === 6);
  const juge = creerJugeFactice({ scenario: () => ({ verdict: 'corrige', raison: 'aucune', valeur_min: 6, valeur_max: 16, unite: 'Md', devise: 'USD', annee: 2030 }) });
  const r = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: '2026-12-15' });
  assert.equal(r.decision, 'corrige');
  assert.deepEqual([r.objectif.valeur_min, r.objectif.valeur_max], [6, 6]);
});

// ------------------------------------------------------------------------------------------------ 4. sensibilités, hypothèses
test('4. TotalEnergies : sensibilité au coût du CO 2 ; Stellantis : hypothèse de taux de croissance long terme (test de dépréciation)', () => {
  const tte = 'Ø | taking into account a CO 2 cost of $200 /t, inflated by 2% /year from 2030 onwards for all assets would have an additional negative impact of $0.2 on net income, TotalEnergies share.';
  assert.deepEqual(publiables(tte, '2025-03-31', { nom: 'TotalEnergies SE' }), []);
  const tte2 = 'Ø | taking into account a CO 2 cost of $200 /t inflated by 2% /year from 2030 onwards for all assets would have an additional negative impact of approximately $0.5 billion in net income, TotalEnergies share.';
  assert.deepEqual(publiables(tte2, '2025-03-31', { nom: 'TotalEnergies SE' }), []);
  const stla = 'time period explicitly considered which incorporated a long-term growth rate assumption of 1.9 percent to 2.2';
  assert.deepEqual(publiables(stla, '2026-02-26', { nom: 'Stellantis N.V.' }), []);
  for (const [t, d] of [
    ['A 1 point change in the discount rate would reduce operating income by $0.3 billion in 2030.', '2026-03-01'],
    ['The terminal value growth rate used in the goodwill impairment test was 2% to 3% for 2030 projections.', '2026-03-01'],
    ['Sensitivity: a carbon price of $100 per tonne would reduce net income by $1.2 billion by 2030.', '2026-03-01'],
  ]) assert.deepEqual(publiables(t, d, { nom: 'Test Corp' }), [], t);
  const ex = extraire('A sensitivity analysis shows net income would fall by $0.5 billion in 2030 if the discount rate rose.', { dateDocument: '2026-03-01' });
  assert.equal(ex.candidats.length, 0);
  assert.ok(ex.exclus.some((x) => x.raison === 'sensibilite'));
});

// ------------------------------------------------------------------------------------------------ 5. Diageo
test('5. Diageo : « generate around $8 billion of cash over 3 years » = fcf cumulé ; le capex de 3,75 Md$ introduit par « After investing » est une hypothèse', () => {
  const t = 'After investing $3.75 billion of capital expenditure and funding the restructuring charges, we expect to generate around $8 billion of cash over 3 years.';
  assert.deepEqual(publiables(t, '2026-08-18', { nom: 'Diageo plc' }), ['fcf 8-8 over 3 years Md']);
  const capex = extraire(t, { dateDocument: '2026-08-18' }).candidats.find((c) => c.metrique === 'capex');
  assert.equal(raison(capex, t, '2026-08-18'), 'ajustement / composante');
});

test('5. Diageo : levier (leverage ratio range of 2.5 - 3.0x no later than fiscal 28) ; exercice « fiscal 28 » sur deux chiffres ; horizon par valeur', () => {
  assert.deepEqual(extraireValeurs('target leverage ratio range of 2.5 - 3.0x no later than fiscal 28').map((v) => [v.min, v.max, v.unite]), [[2.5, 3, 'x']]);
  const t = 'We remain committed to delivering c.$3bn free cash flow in fiscal 26 and returning to well within our target leverage ratio range of 2.5 - 3.0x no later than fiscal 28.';
  assert.deepEqual(publiables(t, '2026-08-18', { nom: 'Diageo plc' }), ['levier 2.5-3 2028 x']);
  const fcf = extraire(t, { dateDocument: '2026-08-18' }).candidats.find((x) => x.metrique === 'fcf');
  assert.equal(fcf.annee_cible, 2026);
  assert.ok(raison(fcf, t, '2026-08-18') !== null, 'le c.$3bn de l’exercice 26 reste exclu (échu / horizon court)');
  assert.deepEqual(publiables('net debt to EBITDA of 2.5x to 3x by 2028', '2026-08-18', { nom: 'Diageo plc' }), ['levier 2.5-3 2028 x']);
  assert.equal(verifierCoherence({ metrique: 'levier', unite: 'x', devise: 'USD' }).ok, true);
  assert.equal(verifierCoherence({ metrique: 'levier', unite: 'Md', devise: 'USD' }).ok, false);
});

test('5. Diageo : « Over fiscal 27 to fiscal 29 … low-single-digit organic net sales growth » (CMD 2026) remplace le « medium term 5–7 % » de 2024', () => {
  const t = 'Over fiscal 27 to fiscal 29, we expect low-single-digit organic net sales growth and mid-single-digit organic operating profit growth on a CAGR basis.';
  const c = extraire(t, { dateDocument: '2026-08-18' }).candidats.find((x) => x.metrique === 'croissance');
  assert.deepEqual([c.valeur_min, c.valeur_max, c.annee_cible], [1, 3, 2029]);
  assert.equal(raison(c, t, '2026-08-18', { nom: 'Diageo plc' }), null);
  const ancien = lire('DEO').objectifs.find((o) => o.horizon === 'medium term');
  const nouveau = { metrique: 'croissance', valeur_min: 1, valeur_max: 3, unite: '%', devise: null, annee_cible: 2029, statut: 'confirme', source: { type: '6-K', date: '2026-08-18', url: 'https://www.sec.gov/Archives/edgar/data/1/2/cmd.htm' }, extrait: t, _cadre: true };
  const r = dedoublonnerParDate([ancien, nouveau]);
  assert.deepEqual(r.gardes, [nouveau]);
  assert.equal(r.remplaces[0].ancien, ancien);
});

// ------------------------------------------------------------------------------------------------ 7. synergies, variation de guidance (TTE)
test('7. TotalEnergies : « lowering its annual net Capex guidance by $1 billion » = variation de guidance, pas un objectif ; « reduce costs by $2 billion » reste un objectif', () => {
  const t = 'Due to this accelerated inorganic growth within the Integrated Power segment, the Company is lowering its annual net Capex guidance by $1 billion per year to $14-16 billion per year for 2026-2030, of which $2-3 billion is for Integrated Power.';
  const p = publiables(t, '2026-02-11', { nom: 'TotalEnergies SE' });
  assert.ok(!p.includes('capex 1-1 2030 Md'), p.join());
  assert.ok(p.includes('capex 14-16 2030 Md'), p.join());
  assert.deepEqual(publiables('We plan to reduce costs by $2 billion by 2028.', '2026-02-11'), ['reduction_couts 2-2 2028 Md']);
});

// ------------------------------------------------------------------------------------------------ garde-fous supplémentaires
test('qualificatif « greater than £15bn » = borne basse sans maximum ; « raised to 15% » reste un objectif ; « new guidance » n’est pas un nouveau cadre', async () => {
  const { estNouveauCadre } = await import('../src/pipeline.js');
  const v = extraireValeurs('a distribution of greater than £15bn by 2028');
  assert.equal(v[0].min, 15);
  assert.equal(v[0].max ?? null, null);
  const t = 'Our operating margin target was raised to 15% by 2028.';
  const c = extraire(t, { dateDocument: '2026-07-28' }).candidats.find((x) => x.valeur_min === 15);
  assert.ok(c);
  assert.equal(raisonFiltre(c, t, { date: '2026-07-28', aujourdhui: AUJ }), null);
  assert.ok(!estNouveauCadre({ extrait: 'We issued new guidance for capex of $14 billion by 2030' }));
});

test('« $7.5 billion savings program (Capex + Opex) » = réduction de coûts, pas un capex', () => {
  const t = 'TotalEnergies launches a $7.5 billion savings program (Capex + Opex) by 2030.';
  const cs = extraire(t, { dateDocument: '2026-07-28' }).candidats;
  assert.ok(!cs.some((c) => c.metrique === 'capex' && c.valeur_min === 7.5 && !raisonFiltre(c, t, { date: '2026-07-28', aujourdhui: AUJ })));
});
