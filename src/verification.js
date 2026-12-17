// Vérification finale anti-hallucination / anti-injection.
// Chaque nombre et chaque année de la sortie retenue doit figurer (normalisé)
// dans le texte du contexte réellement envoyé au juge. Sinon : rejet « non_verifie ».

import { nombresPresents, anneesPresentes, cleNombre } from './nombres.js';

/**
 * @param {{valeur_min?:number|null, valeur_max?:number|null, annee?:number|null}} sortie
 * @param {string} contexteTexte texte exact envoyé au juge
 * @returns {{ok:boolean, raison:string|null, manquants:string[]}}
 */
export function verifierSortie(sortie, contexteTexte) {
  const manquants = [];
  const nombres = nombresPresents(contexteTexte);
  const annees = anneesPresentes(contexteTexte);
  for (const champ of ['valeur_min', 'valeur_max']) {
    const v = sortie[champ];
    if (v === null || v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      manquants.push(champ + '=' + String(v));
      continue;
    }
    if (!nombres.has(cleNombre(v))) manquants.push(champ + '=' + v);
  }
  const a = sortie.annee;
  if (a !== null && a !== undefined) {
    if (!Number.isInteger(a) || !annees.has(a)) manquants.push('annee=' + a);
  }
  return { ok: manquants.length === 0, raison: manquants.length ? 'non_verifie' : null, manquants };
}

// ------------------------------------------------- cohérence métrique / unité

const METRIQUES_POURCENTAGE = ['marge_brute', 'marge_ebitda', 'marge_operationnelle', 'marge_nette', 'marge', 'croissance', 'cagr', 'roic', 'roe', 'ratio_cout_revenu', 'croissance_couts_relative', 'croissance_bpa'];
const METRIQUES_MONTANT = ['chiffre_affaires', 'ebitda', 'ebit', 'resultat_net', 'fcf', 'capex', 'reduction_couts', 'charges_exploitation'];
// Pourcentage (croissance du FCF par action, part du flux de trésorerie distribuée) OU montant avec devise (dividende par action, rachats).
const METRIQUES_PCT_OU_MONTANT = ['fcf_par_action', 'distributions'];
const ECHELLES = ['Md', 'M', 'k', 'T'];

/**
 * Contrôle programmatique (après le juge) de la cohérence métrique / unité / devise :
 * - marge, croissance, TCAC, ROIC : en % ;
 * - chiffre d'affaires, EBITDA, EBIT, résultat net, FCF : montant (Md/M/k/T) avec devise ;
 * - BPA : devise par action (pas d'échelle, pas de %) ;
 * - un pourcentage ne porte jamais de devise (elle est retirée, ce n'est pas une violation).
 * @returns {{ok:boolean, devise:string|null, motif:string|null, raison:string|null}}
 *   `devise` = devise à conserver ; `raison` = 'autre_metrique' en cas de violation.
 */
export function verifierCoherence({ metrique, unite, devise = null }) {
  const u = unite || 'aucune';
  let dev = devise || null;
  const viol = (motif) => ({ ok: false, devise: dev, motif, raison: 'autre_metrique' });
  if (u === '%') dev = null;
  if (METRIQUES_POURCENTAGE.includes(metrique) && u !== '%') return viol(metrique + ' doit être en % (unité reçue : ' + u + ')');
  if (METRIQUES_MONTANT.includes(metrique)) {
    if (!ECHELLES.includes(u)) return viol(metrique + ' doit être un montant en Md/M (unité reçue : ' + u + ')');
    if (!dev) return viol(metrique + ' doit avoir une devise');
  }
  if (METRIQUES_PCT_OU_MONTANT.includes(metrique) && u !== '%') {
    if (!ECHELLES.includes(u) && u !== 'aucune') return viol(metrique + ' doit être un % ou un montant (unité reçue : ' + u + ')');
    if (!dev) return viol(metrique + ' en montant doit avoir une devise');
  }
  if (metrique === 'bpa') {
    if (u !== 'aucune') return viol('bpa doit être une devise par action (unité reçue : ' + u + ')');
    if (!dev) return viol('bpa doit avoir une devise');
  }
  return { ok: true, devise: dev, motif: null, raison: null };
}
