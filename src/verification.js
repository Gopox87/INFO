// Vérification finale anti-hallucination / anti-injection.
// Chaque nombre et chaque année de la sortie retenue doit figurer (normalisé)
// dans le texte du contexte réellement envoyé au juge. Sinon : rejet « non_verifie ».

import { nombresPresents, anneesPresentes, cleNombre, extraireValeurs } from './nombres.js';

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
// Levier financier (dette nette / EBITDA, gearing) : multiple « 2.5x » ou pourcentage, jamais un montant.
const METRIQUES_MULTIPLE_OU_PCT = ['levier'];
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
  if (u === '%' || u === 'x') dev = null;
  if (METRIQUES_POURCENTAGE.includes(metrique) && u !== '%') return viol(metrique + ' doit être en % (unité reçue : ' + u + ')');
  if (METRIQUES_MONTANT.includes(metrique)) {
    if (!ECHELLES.includes(u)) return viol(metrique + ' doit être un montant en Md/M (unité reçue : ' + u + ')');
    if (!dev) return viol(metrique + ' doit avoir une devise');
  }
  if (METRIQUES_PCT_OU_MONTANT.includes(metrique) && u !== '%') {
    if (!ECHELLES.includes(u) && u !== 'aucune') return viol(metrique + ' doit être un % ou un montant (unité reçue : ' + u + ')');
    if (!dev) return viol(metrique + ' en montant doit avoir une devise');
  }
  if (METRIQUES_MULTIPLE_OU_PCT.includes(metrique) && u !== '%' && u !== 'x') return viol(metrique + ' doit être un multiple (x) ou un % (unité reçue : ' + u + ')');
  if (metrique === 'bpa') {
    if (u !== 'aucune') return viol('bpa doit être une devise par action (unité reçue : ' + u + ')');
    if (!dev) return viol('bpa doit avoir une devise');
  }
  return { ok: true, devise: dev, motif: null, raison: null };
}

// ------------------------------------------------- cohérence valeur / unité / écriture dans le texte

const egal = (a, b) => (a === null || a === undefined ? b === null || b === undefined : typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
const bornes = (min, max) => [...new Set([min, max].filter((x) => typeof x === 'number' && Number.isFinite(x)).map((x) => cleNombre(x)))].sort().join('|');

/** Valeurs analysées du texte qui portent exactement les mêmes nombres (min / max) que `v`, l'unité mise à part. */
export function ecrituresDeLaValeur(v, texte) {
  const cible = bornes(v.valeur_min, v.valeur_max);
  if (!cible) return [];
  return extraireValeurs(String(texte || '')).filter((p) => bornes(p.min, p.max) === cible);
}

/**
 * Vérifie que la valeur, l'unité et la devise d'un objectif correspondent à l'écriture du texte : « £15bn » ne peut être publié que
 * comme 15 Md GBP, jamais « 15 M GBP ». Un modèle qui change seulement l'unité (Md -> M) ou la devise d'un candidat dont les nombres
 * sont corrects est corrigé d'après le texte ; des nombres qui ne correspondent à aucune valeur analysée du texte (« 5–7 % » fusion de
 * deux cibles distinctes « 5 % by 2028 and 7 % by 2030 ») ramènent aux valeurs du candidat si `repli` est fourni.
 * @param {{valeur_min?, valeur_max?, unite?, devise?}} v valeurs à contrôler
 * @param {string} texte texte où la valeur est écrite (contexte envoyé, extrait)
 * @param {{valeur_min, valeur_max, unite, devise}|null} repli valeurs du candidat (extracteur) à reprendre si les nombres ne se trouvent pas dans le texte
 * @returns {{valeurs:object, action:'conforme'|'unite_corrigee'|'repli'|'inconnu', detail:string|null}}
 */
export function reconcilierEcriture(v, texte, repli = null) {
  const trouvees = ecrituresDeLaValeur(v, texte);
  if (!trouvees.length) {
    const identique = repli && egal(v.valeur_min, repli.valeur_min) && egal(v.valeur_max, repli.valeur_max);
    if (repli && !identique) {
      return {
        valeurs: { ...v, valeur_min: repli.valeur_min, valeur_max: repli.valeur_max, unite: repli.unite, devise: repli.devise },
        action: 'repli',
        detail: 'valeurs corrigées (' + v.valeur_min + ', ' + v.valeur_max + ') absentes du texte comme valeur écrite : valeurs du candidat conservées',
      };
    }
    return { valeurs: v, action: 'inconnu', detail: null };
  }
  const u = v.unite || 'aucune';
  const conforme = trouvees.find((p) => (p.unite || 'aucune') === u && (!p.devise || !v.devise || p.devise === v.devise));
  if (conforme) return { valeurs: v, action: 'conforme', detail: null };
  // L'écriture du texte l'emporte ; à défaut de choix net, celle qui correspond à l'unité du candidat.
  const choix = (repli && trouvees.find((p) => (p.unite || 'aucune') === (repli.unite || 'aucune'))) || trouvees[0];
  const unite = choix.unite || 'aucune';
  const devise = unite === '%' || unite === 'x' ? null : choix.devise || v.devise || null;
  const change = unite !== u || (devise || null) !== (v.devise || null);
  if (!change) return { valeurs: v, action: 'conforme', detail: null };
  return {
    valeurs: { ...v, unite, devise },
    action: 'unite_corrigee',
    detail: 'écriture du texte « ' + choix.min + (choix.max !== choix.min ? '–' + choix.max : '') + ' ' + unite + (choix.devise ? ' ' + choix.devise : '') + ' » : unité ' + u + (v.devise ? ' ' + v.devise : '') + ' corrigée en ' + unite + (devise ? ' ' + devise : ''),
  };
}
