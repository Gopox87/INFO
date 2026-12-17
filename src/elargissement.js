// Élargissement progressif du contexte autour d'un candidat, puis « chercher ailleurs ».
//
// Étapes (cumulatives, bornées par la section) :
//   0 = le bloc du candidat (+ en-tête de tableau)
//   1 = + 1 paragraphe avant
//   2 = + 1 paragraphe après
//   3 = + 2 paragraphes avant supplémentaires, + titres de section / chapitre
//   4 = + notes de tableau / notes de bas de tableau
// Max 4 étapes d'élargissement. Puis au plus 5 autres zones, les mieux notées.
//
// Règle anti-boucle : « contexte_insuffisant » ne compte JAMAIS comme un rejet.
// Un rejet exige une raison de la liste fermée RAISONS_REJET.

import { estDelai } from './delai.js';
import { verifierSortie, verifierCoherence, reconcilierEcriture } from './verification.js';

export const MAX_ETAPES = 4;
export const MAX_AILLEURS = 5;
export const SEUIL_INCERTAIN = 7;
export const RAISONS_REJET = [
  'pas_un_objectif',
  'chiffre_historique',
  'autre_metrique',
  'autre_perimetre',
  'hypothese_scenario',
  'remuneration',
  'marche',
  'carnet',
  'trimestriel',
  'autre',
];

const RE_NOTE = /^\s*(?:\(\d{1,2}\)|\d{1,2}\)|\*+|†|‡|note[s]?\b|source[s]?\b|footnote|remarque)/i;

function bornesSection(blocs, c) {
  const b = blocs[c];
  let bas = 0;
  let haut = blocs.length - 1;
  if (b.section >= 0) {
    const titre = blocs[b.section];
    bas = titre.idx + 1;
    if (b.type === 'titre') bas = b.idx;
    const niveau = titre.niveau || 1;
    for (let i = c + 1; i < blocs.length; i++) {
      if (blocs[i].type === 'titre' && (blocs[i].niveau || 1) <= niveau) {
        haut = i - 1;
        break;
      }
    }
  } else {
    for (let i = c + 1; i < blocs.length; i++) {
      if (blocs[i].type === 'titre') {
        haut = i - 1;
        break;
      }
    }
  }
  return { bas, haut };
}

function titresParents(blocs, c) {
  const b = blocs[c];
  const out = [];
  if (b.section < 0) return out;
  const t = blocs[b.section];
  out.push(t);
  let niveau = t.niveau || 1;
  for (let i = t.idx - 1; i >= 0 && niveau > 1; i--) {
    if (blocs[i].type === 'titre' && (blocs[i].niveau || 1) < niveau) {
      out.unshift(blocs[i]);
      niveau = blocs[i].niveau || 1;
    }
  }
  return out;
}

/**
 * Construit le contexte à l'étape donnée (0..4) pour le candidat dont le bloc est
 * candidat.position.bloc.
 * @returns {{texte, etape, indices:number[], borne_atteinte:boolean, nb_avant, nb_apres, titres:boolean, notes:boolean}}
 */
export function construireContexte(blocs, candidat, etape) {
  const c = candidat.position.bloc;
  const { bas, haut } = bornesSection(blocs, c);
  let avant = 0;
  let apres = 0;
  if (etape >= 1) avant = 1;
  if (etape >= 2) apres = 1;
  if (etape >= 3) avant = 3;
  const iMin = Math.max(bas, c - avant);
  let iMax = Math.min(haut, c + apres);
  const indices = [];
  const b = blocs[c];

  const entetes = [];
  if (b.type === 'ligne_tableau' && b.ligne > 0) {
    const e = blocs.find((x) => x.type === 'ligne_tableau' && x.tableau === b.tableau && x.ligne === 0);
    if (e) entetes.push(e.idx);
  }
  let titres = [];
  if (etape >= 3) titres = titresParents(blocs, c).map((t) => t.idx);

  let notes = [];
  if (etape >= 4) {
    // fin du tableau (ou du bloc) puis lignes de notes contiguës
    let fin = iMax;
    if (b.type === 'ligne_tableau') {
      while (fin + 1 <= haut && blocs[fin + 1].type === 'ligne_tableau' && blocs[fin + 1].tableau === b.tableau) fin++;
    }
    for (let i = fin + 1; i <= haut && notes.length < 6; i++) {
      if (blocs[i].type !== 'titre' && RE_NOTE.test(blocs[i].texte)) notes.push(i);
      else break;
    }
    // notes présentes dans les lignes du tableau lui-même
    if (b.type === 'ligne_tableau') {
      for (let i = fin; i > iMax; i--) if (RE_NOTE.test(blocs[i].texte)) notes.push(i);
      iMax = Math.max(iMax, c);
    }
  }
  const set = new Set([...titres, ...entetes]);
  for (let i = iMin; i <= iMax; i++) set.add(i);
  for (const n of notes) set.add(n);
  indices.push(...[...set].sort((x, y) => x - y));
  const texte = indices.map((i) => blocs[i].texte).join('\n\n');
  return {
    texte,
    etape,
    indices,
    borne_atteinte: false,
    nb_avant: c - iMin,
    nb_apres: iMax - c,
    titres: titres.length > 0,
    notes: notes.length > 0,
  };
}

/** Zones alternatives (autres candidats) triées par score, max 5, hors zone déjà envoyée. */
export function zonesAlternatives(candidats, courant, contexteMax, max = MAX_AILLEURS) {
  const deja = new Set(contexteMax ? contexteMax.indices : [courant.position.bloc]);
  return candidats
    .filter((c) => c !== courant && c.id !== courant.id && !deja.has(c.position.bloc))
    .sort((a, b) => (b.metrique === courant.metrique) - (a.metrique === courant.metrique) || b.score - a.score)
    .slice(0, max);
}

/**
 * Un juge qui écrit un montant en unités pleines (2 700 000 000 pour « 2.7 billion », unité Md) est ramené à l'échelle affichée
 * (2.7) : sans cela la vérification « le nombre figure dans le texte » rejette à tort une valeur correcte.
 */
export function rameneEchelle(v, unite) {
  const facteur = { Md: 1e9, M: 1e6, k: 1e3 }[unite];
  if (!facteur || typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) < facteur) return v;
  const r = v / facteur;
  return Math.round(r * 1e6) / 1e6;
}

function valeursFinales(candidat, sortie) {
  const base = {
    metrique: candidat.metrique,
    valeur_min: candidat.valeur_min,
    valeur_max: candidat.valeur_max,
    unite: candidat.unite,
    devise: candidat.devise,
    annee_cible: candidat.annee_cible,
    horizon: candidat.horizon,
  };
  if (sortie.verdict !== 'corrige') return base;
  const v = sortie.valeurs || {};
  const unite = v.unite || base.unite;
  return {
    ...base,
    valeur_min: v.valeur_min !== undefined ? rameneEchelle(v.valeur_min, unite) : base.valeur_min,
    valeur_max: v.valeur_max !== undefined ? rameneEchelle(v.valeur_max, unite) : base.valeur_max,
    unite,
    devise: v.devise !== undefined && v.devise !== null ? v.devise : base.devise,
    annee_cible: sortie.annee ?? base.annee_cible,
  };
}

/** Évalue un contexte donné ; renvoie une décision partielle. */
async function evaluer(juge, contexte, candidat, dateDocument, texteAjoute = '', sortiePrecalculee = null) {
  const texte = contexte.texte + (texteAjoute ? '\n\n' + texteAjoute : '');
  let sortie;
  try {
    sortie = sortiePrecalculee || (await juge.evaluer({ contexte: texte, candidat, dateDocument }));
  } catch (e) {
    // Délai dépassé : on n'élargit pas (échec définitif pour ce candidat).
    if (estDelai(e)) return { type: 'delai', trace: { etape: contexte.etape, contexte_envoye: texte, verdict: 'echec', raison: 'delai_juge', erreur: String(e.message) } };
    sortie = { verdict: 'contexte_insuffisant', raison: 'aucune', valeurs: null, annee: null, erreur: String(e && e.message) };
  }
  const trace = { etape: contexte.etape, contexte_envoye: texte, verdict: sortie.verdict, raison: sortie.raison, erreur: sortie.erreur || null };
  if (sortie.verdict === 'valide' || sortie.verdict === 'corrige') {
    const finales = valeursFinales(candidat, sortie);
    // Valeurs numériques produites : doivent être dans le texte (rejet « non_verifie » sinon).
    const produits = {
      valeur_min: sortie.verdict === 'corrige' ? finales.valeur_min : candidat.valeur_min,
      valeur_max: sortie.verdict === 'corrige' ? finales.valeur_max : candidat.valeur_max,
      annee: null,
    };
    const verif = verifierSortie(produits, texte);
    trace.verification = verif;
    if (!verif.ok) return { type: 'rejete', raison: 'non_verifie', trace };
    // Cohérence métrique / unité / devise : une violation est un rejet « autre_metrique » (jamais un élargissement).
    const coh = verifierCoherence(finales);
    finales.devise = coh.devise;
    if (!coh.ok) {
      trace.verdict = 'rejete';
      trace.raison = coh.raison;
      trace.note = 'incohérence métrique/unité : ' + coh.motif;
      return { type: 'rejete', raison: coh.raison, trace };
    }
    // Écriture du texte : « £15bn » = 15 Md GBP. Une unité / devise changée par le juge est corrigée d'après le texte ; des nombres qui
    // ne sont pas une valeur écrite du texte (fusion « 5 % by 2028 and 7 % by 2030 » -> 5–7 %) ramènent aux valeurs du candidat.
    if (sortie.verdict === 'corrige') {
      const rec = reconcilierEcriture(finales, texte, candidat);
      if (rec.action === 'unite_corrigee' || rec.action === 'repli') {
        Object.assign(finales, rec.valeurs);
        // Valeurs ramenées au candidat : la correction du juge n'est pas fiable, son année non plus.
        if (rec.action === 'repli') {
          finales.annee_cible = candidat.annee_cible;
          if (sortie.annee != null) sortie = { ...sortie, annee: null };
        }
        const coh2 = verifierCoherence(finales);
        finales.devise = coh2.devise;
        if (!coh2.ok) {
          trace.verdict = 'rejete';
          trace.raison = coh2.raison;
          trace.note = 'incohérence métrique/unité : ' + coh2.motif;
          return { type: 'rejete', raison: coh2.raison, trace };
        }
        trace.note = (trace.note ? trace.note + ' ; ' : '') + 'cohérence valeur / écriture : ' + rec.detail;
      }
    }
    // Année absente du texte envoyé (ex. année du titre de section non encore incluse) :
    // ce n'est pas une invention de valeur, c'est un contexte insuffisant -> on élargit.
    // Année du juge : sur « valide » le candidat est correct tel quel (l'année de la phrase, « full-year 2026 », ne remplace pas son
    // horizon) ; sur « corrige » un horizon textuel pluriannuel (« CAGR target ») n'est pas remplacé par une année trop proche.
    const anneeDoc = dateDocument && /^\d{4}/.test(dateDocument) ? Number(dateDocument.slice(0, 4)) : null;
    if (sortie.annee != null && (candidat.annee_cible || candidat.horizon)) {
      const courte = anneeDoc !== null && sortie.annee < anneeDoc + 2;
      if (sortie.verdict === 'valide' || (candidat.horizon && !candidat.annee_cible && courte)) {
        trace.note = (trace.note ? trace.note + ' ; ' : '') + 'année du juge ' + sortie.annee + ' ignorée : ' + (sortie.verdict === 'valide' ? 'candidat validé tel quel' : 'horizon pluriannuel « ' + candidat.horizon + ' » conservé');
        sortie = { ...sortie, annee: null };
        finales.annee_cible = candidat.annee_cible;
      }
    }
    if (sortie.annee != null) {
      const va = verifierSortie({ annee: sortie.annee }, texte);
      trace.verification_annee = va;
      if (!va.ok) {
        trace.verdict = 'contexte_insuffisant';
        trace.raison = 'aucune';
        trace.note = 'année absente du contexte envoyé : contexte insuffisant (pas un rejet)';
        return { type: 'insuffisant', trace };
      }
    }
    // Année issue de l'algorithme (non produite par le juge) : doit aussi être présente, sinon contexte insuffisant.
    let annee = sortie.annee ?? finales.annee_cible;
    let horizon = finales.horizon;
    if (annee !== null && annee !== undefined && sortie.annee == null) {
      const vy = verifierSortie({ annee }, texte);
      if (!vy.ok) annee = null;
    }
    if ((annee === null || annee === undefined) && !horizon) {
      trace.verdict = 'contexte_insuffisant';
      trace.raison = 'aucune';
      return { type: 'insuffisant', trace };
    }
    return {
      type: sortie.verdict,
      trace,
      objectif: { ...finales, annee_cible: annee ?? null, horizon: annee ? null : horizon },
      avant: sortie.verdict === 'corrige' ? candidat : null,
    };
  }
  if (sortie.verdict === 'rejete') {
    if (!RAISONS_REJET.includes(sortie.raison)) {
      // pas de raison valable => ce n'est pas un rejet, c'est un manque de contexte
      trace.verdict = 'contexte_insuffisant';
      trace.raison = 'aucune';
      trace.note = 'rejet sans raison de la liste fermée requalifié en contexte insuffisant';
      return { type: 'insuffisant', trace };
    }
    return { type: 'rejete', raison: sortie.raison, trace };
  }
  return { type: 'insuffisant', trace };
}

/**
 * Résout un candidat : élargissement progressif puis recherche ailleurs.
 * `sortieEtape0` (facultatif) : sortie normalisée du juge pour l'étape 0, obtenue par un appel groupé.
 * @returns {{decision:'valide'|'corrige'|'rejete'|'incertain', raison, objectif, etapes:[], etape_max, ailleurs:[], avant}}
 */
export async function resoudre({ blocs, candidat, candidats = [], juge, dateDocument = null, maxEtapes = MAX_ETAPES, sortieEtape0 = null, limite = null }) {
  const etapes = [];
  let precedent = null;
  let dernier = null;
  let etapeMax = 0;
  for (let e = 0; e <= maxEtapes; e++) {
    const ctx = construireContexte(blocs, candidat, e);
    if (precedent && precedent.indices.join(',') === ctx.indices.join(',')) {
      // rien de nouveau à cette étape (borne de section) : pas d'appel inutile au juge, on passe à la suivante
      etapes.push({ etape: e, borne_atteinte: true, contexte_envoye: null, verdict: null });
      continue;
    }
    precedent = ctx;
    dernier = ctx;
    etapeMax = e;
    // Arrêt demandé (budget du juge ou délai global) : vérifié avant chaque appel, pas seulement avant le candidat.
    const arret = limite && !(e === 0 && sortieEtape0) ? limite() : null;
    if (arret) return { decision: 'interrompu', raison: arret, objectif: null, etapes, etape_max: etapeMax, ailleurs: [] };
    // Étape 0 : le verdict peut venir d'un appel groupé (même paragraphe) déjà effectué ; ensuite, un appel par candidat.
    const r = await evaluer(juge, ctx, candidat, dateDocument, '', e === 0 ? sortieEtape0 : null);
    etapes.push({ ...r.trace, nb_avant: ctx.nb_avant, nb_apres: ctx.nb_apres, titres: ctx.titres, notes: ctx.notes });
    if (r.type === 'valide' || r.type === 'corrige') {
      return { decision: r.type, raison: null, objectif: r.objectif, avant: r.avant, etapes, etape_max: etapeMax, ailleurs: [] };
    }
    if (r.type === 'delai') return { decision: 'echec', raison: 'delai_juge', objectif: null, etapes, etape_max: etapeMax, ailleurs: [] };
    if (r.type === 'rejete') {
      return { decision: 'rejete', raison: r.raison, objectif: null, etapes, etape_max: etapeMax, ailleurs: [] };
    }
    // insuffisant : on élargit
  }
  // Chercher ailleurs : 5 autres zones les mieux notées.
  const ailleurs = [];
  const zones = zonesAlternatives(candidats, candidat, dernier);
  for (const z of zones) {
    const arret = limite ? limite() : null;
    if (arret) return { decision: 'interrompu', raison: arret, objectif: null, etapes, etape_max: etapeMax, ailleurs };
    const ctxZ = construireContexte(blocs, z, 1);
    const ctxBase = dernier || construireContexte(blocs, candidat, 0);
    const r = await evaluer(juge, ctxBase, candidat, dateDocument, ctxZ.texte);
    ailleurs.push({ zone: z.id, bloc: z.position.bloc, score: z.score, ...r.trace });
    if (r.type === 'delai') return { decision: 'echec', raison: 'delai_juge', objectif: null, etapes, etape_max: etapeMax, ailleurs };
    if (r.type === 'valide' || r.type === 'corrige') {
      return { decision: r.type, raison: null, objectif: r.objectif, avant: r.avant, etapes, etape_max: etapeMax, ailleurs };
    }
    // Un refus sur une zone « ailleurs » n'est pas définitif : on essaie la zone suivante.
  }
  return { decision: 'incertain', raison: null, objectif: null, etapes, etape_max: etapeMax, ailleurs };
}
