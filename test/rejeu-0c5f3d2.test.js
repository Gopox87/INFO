// Corrections issues du run 0c5f3d2 : doublons « through the cycle », macro (IMF), croissance des volumes de ventes,
// année prise dans la clause du chiffre, cadre de pilotage des coûts. Phrases réelles ; rejeu figé sur test/fixtures/rejeu-0c5f3d2/ (aucun réseau).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extraire } from '../src/extracteur.js';
import { raisonFiltre, rejouerObjectifs, definirHorloge } from '../src/regles.js';

// Règle « échu » : horloge figée à la date du run rejoué (les cibles 2027-2030 de ces rejeux ne doivent pas devenir échues avec le temps).
definirHorloge(() => new Date('2026-12-17T00:00:00Z'));
import { verifierCoherence } from '../src/verification.js';
import { metriqueConnue } from '../src/familles.js';
import { dedoublonnerParDate, traiterEntreprise } from '../src/pipeline.js';
import { creerJugeFactice } from '../src/juge.js';

const NOMS = { AAPL: 'Apple Inc.', GOOGL: 'Alphabet Inc.', NVO: 'Novo Nordisk A/S', SAP: 'SAP SE', TSM: 'Taiwan Semiconductor Manufacturing Co. Ltd.', UBS: 'UBS Group AG', SHEL: 'Shell plc', UL: 'Unilever PLC', SNY: 'Sanofi', MRK: 'Merck & Co., Inc.' };
const lire = (s) => JSON.parse(readFileSync(new URL('./fixtures/rejeu-0c5f3d2/' + s + '.json', import.meta.url), 'utf8'));
const rejeu = (s) => rejouerObjectifs(lire(s).objectifs, { nom: NOMS[s], symbole: s }, dedoublonnerParDate);
const cle = (c) => `${c.metrique} ${c.valeur_min}-${c.valeur_max} ${c.annee_cible || c.horizon}`;
const cands = (texte, date) => extraire(texte, { dateDocument: date }).candidats;

test('rejeu 0c5f3d2 : Shell sans doublon de distributions, sans croissance macro (IMF)', () => {
  const r = rejeu('SHEL');
  assert.deepEqual(r.gardes.map(cle).sort(), ['capex 20-22 2028', 'distributions 40-50 through the cycle', 'fcf_par_action 10-null 2030', 'reduction_couts 5-7 2028']);
  assert.deepEqual(r.exclus.map((x) => x.raison).sort(), ['doublon', 'doublon', 'marché']);
  // La version gardée est la plus récente (avril 2026), avec l'horizon textuel.
  assert.equal(r.gardes.find((o) => o.metrique === 'distributions').source.date, '2026-04-27');
});

test('rejeu 0c5f3d2 : les autres entreprises restent publiées (TSM 3, UBS 2, UL 2, MRK 3, SNY 1, SAP 1)', () => {
  for (const [s, n] of Object.entries({ TSM: 3, UBS: 2, UL: 2, MRK: 3, SNY: 1, SAP: 1, AAPL: 0, GOOGL: 0, NVO: 0 })) assert.equal(rejeu(s).gardes.length, n, s);
  // Merck : les 3 économies de coûts sont gardées, l'année 2031 est bien dans la clause.
  assert.deepEqual(rejeu('MRK').gardes.map(cle), ['reduction_couts 1.7-1.7 2027', 'reduction_couts 3-3 2027', 'reduction_couts 750-750 2031']);
});

test('doublons : même famille et mêmes valeurs, années différentes (2030, 2028, through the cycle) -> une seule entrée', () => {
  const g = rejeu('SHEL').gardes.filter((o) => o.metrique === 'distributions');
  assert.equal(g.length, 1);
  assert.equal(g[0].horizon, 'through the cycle');
  assert.ok(!('annee_cible' in g[0]));
});

test('macro : « The IMF projects global growth to be around 3 % over the medium term (2024-2028) » est écarté', () => {
  const t = 'The IMF projects global growth to be around 3% over the medium term (2024-2028) — below the historical average of 3.8% over the past two decades.';
  const o = { metrique: 'croissance', valeur_min: 3, valeur_max: 3, unite: '%', annee_cible: 2028 };
  assert.equal(raisonFiltre(o, t, { date: '2024-03-14', nom: 'Shell plc', symbole: 'SHEL' }).raison, 'marché');
  for (const c of cands(t, '2024-03-14')) assert.ok(raisonFiltre(c, c.extrait, { date: '2024-03-14', nom: 'Shell plc', symbole: 'SHEL', contexte: c.contexte_regles }), cle(c));
  // Une croissance d'entreprise reste publiable.
  const ok = 'We expect our revenue to grow at 5% per year through 2030.';
  assert.equal(raisonFiltre({ metrique: 'croissance', valeur_min: 5, valeur_max: 5, unite: '%', annee_cible: 2030 }, ok, { date: '2026-03-01' }), null);
});

test('année dans la clause du chiffre : une distribution « through the cycle » n’emprunte pas le 2028 du capex ni le 2030 du FCF', () => {
  const ph = [
    'Enhanced shareholder distributions 40–50% of CFFO* through the cycle [A] Cash capital expenditure* (cash capex) Disciplined investment $20–22 billion a year for 2025--2028 [B] Structural cost reduction* $5–7 billion by the end of 2028',
    'In addition, we are targeting 40--50% of our cash flow from operating activities through the cycle for shareholder distributions* [B]. Furthermore, we will continue to reduce structural costs by the end of 2028.',
    'Our shareholder distribution policy remains unchanged, with distributions of 40-50% of CFFO through the cycle via our 4% progressive annual dividend growth and buybacks.',
  ];
  for (const t of ph) {
    const d = cands(t, '2026-04-27').filter((c) => c.metrique === 'distributions' && c.valeur_min === 40);
    assert.equal(d.length, 1, t.slice(0, 40));
    assert.equal(d[0].annee_cible, null, t.slice(0, 40));
    assert.equal(d[0].horizon, 'through the cycle', t.slice(0, 40));
  }
});

test('Unilever : « volume growth of at least 2 % » (groupe de biens de consommation) est un objectif valide', () => {
  const t = 'The plans set out at the Investor Event will support Unilever’s medium-term financial algorithm: annual underlying sales growth of 4–6%, with underlying volume growth of at least 2% and modest improvement in underlying operating margin, supporting its ambition to deliver top-third shareholder returns.';
  const c = cands(t, '2026-11-03');
  assert.deepEqual(c.map(cle).sort(), ['croissance 2-null medium-term', 'croissance 4-6 medium-term']);
  for (const x of c) assert.equal(raisonFiltre(x, x.extrait, { date: '2026-11-03', nom: 'Unilever PLC', symbole: 'UL', contexte: x.contexte_regles }), null, cle(x));
  // Seuls les volumes physiques (production pétrolière, kboe, barils) sont exclus.
  const prod = { metrique: 'croissance', valeur_min: 4, valeur_max: 4, unite: '%', annee_cible: 2030 };
  assert.equal(raisonFiltre(prod, 'We target a production CAGR of 4% through to 2030.', { date: '2026-03-01' }).raison, 'métrique non liée');
});

test('Unilever : une correction du juge qui recopie les valeurs d’un autre candidat de la phrase est écartée', async () => {
  const texte = '# Outlook\n\nThe plans set out at the Investor Event will support Unilever’s medium-term financial algorithm: annual underlying sales growth of 4–6%, with underlying volume growth of at least 2% and modest improvement in underlying operating margin, supporting its ambition to deliver top-third shareholder returns.';
  const juge = creerJugeFactice({
    scenario: ({ candidat }) => (candidat.valeur_min === 2 ? { verdict: 'corrige', raison: 'aucune', valeur_min: 4, valeur_max: 6, unite: '%' } : { verdict: 'valide', raison: 'aucune' }),
  });
  const dr = mkdtempSync(join(tmpdir(), 'r-'));
  const r = await traiterEntreprise({ symbole: 'UL', nom: 'Unilever PLC', cik: '1', lei: null }, { client: null, juge, dossierResultats: dr, documents: [{ type: '8-K', date: '2026-11-03', url: 'https://www.sec.gov/Archives/edgar/data/1/2/ul.htm', texte }], genereLe: '2026-12-01T00:00:00Z' });
  assert.deepEqual(r.objectifs.map(cle).sort(), ['croissance 2-null medium-term', 'croissance 4-6 medium-term']);
});

test('SAP : « operating expenses to grow at 80 % to 90 % of total revenue growth » est un cadre de pilotage, pas une croissance de 80–90 %', () => {
  const t = 'operating expenses to grow at 80% to 90% of total revenue growth through 2027, supported by slightly declining sales and marketing, research and development, and general and administration expense ratios.';
  const c = cands('We expect ' + t, '2025-07-25');
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].metrique, c[0].valeur_min, c[0].valeur_max, c[0].unite, c[0].annee_cible], ['croissance_couts_relative', 80, 90, '%', 2027]);
  assert.ok(metriqueConnue(c[0]));
  assert.ok(verifierCoherence(c[0]).ok);
  assert.equal(raisonFiltre(c[0], c[0].extrait, { date: '2025-07-25', nom: 'SAP SE', symbole: 'SAP', contexte: c[0].contexte_regles }), null);
  // Une vraie croissance de chiffre d'affaires garde sa métrique.
  assert.equal(cands('We expect revenue to grow at 80% per year through 2030.', '2025-07-25')[0].metrique, 'chiffre_affaires');
});
