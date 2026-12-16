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
