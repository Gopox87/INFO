import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerJournal, calculerStatistiques, ecrireResume, verdictCandidat } from '../src/journal.js';

const cand = (id) => ({ id, metrique: 'chiffre_affaires', extrait: 'ex ``` fence', score: 9, valeur_min: 44, valeur_max: 60, unite: 'Md', devise: 'EUR', annee_cible: 2030, horizon: null, details_score: [] });
const et = (verdict, extra = {}) => ({ etape: 0, contexte_envoye: 'ctx', verdict, raison: 'aucune', nb_avant: 0, nb_apres: 0, ...extra });

function fabriquer() {
  let t = 1000;
  const j = creerJournal('TEST', { maintenant: () => (t += 10) });
  j.documents([{ type: '20-F', date: '2025-02-01', url: 'https://www.sec.gov/x', texte: 'abc' }]);
  j.candidat(cand('c1'), { decision: 'valide', etape_max: 1, etapes: [et('contexte_insuffisant'), et('valide', { etape: 1 })], ailleurs: [], objectif: {} });
  j.candidat(cand('c2'), { decision: 'corrige', etape_max: 3, etapes: [et('corrige')], ailleurs: [], objectif: { valeur_min: 40, valeur_max: 55, unite: 'Md', devise: 'EUR', annee_cible: 2030 }, avant: cand('c2') });
  j.candidat(cand('c3'), { decision: 'rejete', raison: 'chiffre_historique', etape_max: 0, etapes: [et('rejete')], ailleurs: [] });
  j.candidat(cand('c4'), { decision: 'incertain', etape_max: 4, etapes: [et('contexte_insuffisant')], ailleurs: [{ zone: 'z', score: 3, verdict: 'contexte_insuffisant' }] });
  return j;
}

test('journal .md et .json par entreprise', () => {
  const d = mkdtempSync(join(tmpdir(), 'jrn-'));
  fabriquer().ecrire(d);
  const md = readFileSync(join(d, 'TEST.md'), 'utf8');
  assert.ok(md.includes('Documents trouvés'));
  assert.ok(md.includes('https://www.sec.gov/x'));
  assert.ok(md.includes('rejeté (chiffre_historique)'));
  assert.ok(md.includes('corrigé : 44 à 60 Md EUR — 2030 → 40 à 55 Md EUR — 2030'));
  assert.ok(md.includes('Contexte envoyé'));
  assert.ok(md.includes('Recherche ailleurs'));
  const js = JSON.parse(readFileSync(join(d, 'TEST.json'), 'utf8'));
  assert.equal(js.candidats.length, 4);
  assert.ok(js.duree_ms > 0);
});

test('résumé : taux et moyennes', () => {
  const donnees = fabriquer().terminer();
  const s = calculerStatistiques([donnees]);
  assert.equal(s.candidats, 4);
  assert.deepEqual([s.valides, s.corriges, s.rejetes, s.incertains], [1, 1, 1, 1]);
  assert.equal(s.taux_rejet, 0.25);
  assert.equal(s.candidats_contexte_insuffisant, 2);
  assert.equal(s.taux_contexte_insuffisant, 0.5);
  assert.equal(s.elargissement_moyen, (1 + 3 + 0 + 4) / 4);
  const d = mkdtempSync(join(tmpdir(), 'jrn-'));
  ecrireResume(d, [donnees]);
  assert.ok(existsSync(join(d, 'RESUME.md')));
  const r = readFileSync(join(d, 'RESUME.md'), 'utf8');
  assert.ok(r.includes('taux de rejet 25.0 %'));
  assert.ok(r.includes('| TEST | 4 | 1 | 1 | 1 | 1 |'));
  assert.equal(verdictCandidat({ decision: 'incertain' }), 'incertain / non confirmé');
});

test('journal : aucune adresse e-mail dans les notes ni les erreurs de documents', async () => {
  const { creerJournal, masquerAdresses } = await import('../src/journal.js');
  const j = creerJournal('TEST');
  j.note('Headers.append: "Nom\nquelquun@exemple.org" is an invalid header value.');
  j.documents([{ type: '6-K', date: '2026-01-01', url: 'https://www.sec.gov/x', erreur: 'refus pour a.b@c.io' }]);
  const tout = JSON.stringify(j.donnees);
  assert.ok(!tout.includes('@exemple.org') && !tout.includes('@c.io'), tout);
  assert.equal(masquerAdresses('x y@z.fr'), 'x [adresse masquée]');
});
