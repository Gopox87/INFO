// Orchestration : documents -> candidats (extracteur B) -> juge IA -> vérification -> résultats + journaux.

import { readFileSync } from 'node:fs';
import { recupererDocuments } from './registres.js';
import { extraire } from './extracteur.js';
import { resoudre, SEUIL_INCERTAIN } from './elargissement.js';
import { creerJournal, ecrireResume } from './journal.js';
import { construireResultats, ecrireResultats } from './resultats.js';

export const RE_SYMBOLES = /^[A-Z0-9.,-]{1,200}$/;
export const MAX_CANDIDATS_PAR_DOC = 12;

export function lireEntreprises(chemin) {
  return JSON.parse(readFileSync(chemin, 'utf8')).entreprises;
}

export function analyserSymboles(chaine) {
  if (typeof chaine !== 'string' || !RE_SYMBOLES.test(chaine)) throw new Error('liste de symboles invalide');
  return [...new Set(chaine.split(',').filter(Boolean))];
}

function typeSource(t) {
  return ['8-K', '6-K', '10-K', '20-F', 'EX-99', 'ESEF'].includes(t) ? t : 'autre';
}

/**
 * Traite une entreprise. Dépendances injectées : client (registres), juge.
 * @returns {{journal, objectifs, ecrit:boolean}}
 */
export async function traiterEntreprise(entreprise, { client, juge, dossierResultats, dossierJournaux, maintenant = () => Date.now(), genereLe, maxCandidats = MAX_CANDIDATS_PAR_DOC, documents = null }) {
  const journal = creerJournal(entreprise.symbole, { maintenant });
  const objectifs = [];
  if (!documents && !entreprise.cik && !entreprise.lei && !entreprise.nom) {
    journal.note('Aucun identifiant (CIK, LEI, nom) : entreprise ignorée.');
    if (dossierJournaux) journal.ecrire(dossierJournaux);
    return { journal, objectifs, ecrit: false };
  }
  let docs;
  try {
    docs = documents || (await recupererDocuments(client, entreprise, { esefParNom: true }));
  } catch (e) {
    journal.note('Échec de récupération des documents : ' + String(e && e.message).slice(0, 200));
    docs = [];
  }
  journal.documents(docs);
  const vus = new Set();
  for (const doc of docs) {
    if (!doc.texte) continue;
    const { blocs, candidats } = extraire(doc.texte, { dateDocument: doc.date, typeDocument: doc.type });
    for (const cand of candidats.slice(0, maxCandidats)) {
      const t0 = maintenant();
      const res = await resoudre({ blocs, candidat: cand, candidats, juge, dateDocument: doc.date });
      journal.candidat(cand, res, { duree_ms: maintenant() - t0, document: doc.url });
      let obj = null;
      if (res.decision === 'valide' || res.decision === 'corrige') obj = { ...res.objectif, statut: 'confirme' };
      else if (res.decision === 'incertain' && cand.score >= SEUIL_INCERTAIN)
        obj = { metrique: cand.metrique, valeur_min: cand.valeur_min, valeur_max: cand.valeur_max, unite: cand.unite, devise: cand.devise, annee_cible: cand.annee_cible, horizon: cand.horizon, statut: 'incertain' };
      if (!obj) continue;
      const cle = [obj.metrique, obj.valeur_min, obj.valeur_max, obj.unite, obj.annee_cible, obj.horizon].join('|');
      if (vus.has(cle)) continue;
      vus.add(cle);
      objectifs.push({ ...obj, source: { type: typeSource(doc.type), date: doc.date, url: doc.url }, extrait: cand.extrait });
    }
  }
  let ecrit = false;
  if (docs.length) {
    const res = construireResultats(entreprise.symbole, objectifs, genereLe ? { genereLe } : {});
    if (dossierResultats) {
      ecrireResultats(dossierResultats, res);
      ecrit = true;
    }
  } else journal.note('Aucun document : resultats non écrits (pas de fichier vide trompeur).');
  if (dossierJournaux) journal.ecrire(dossierJournaux);
  return { journal, objectifs, ecrit };
}

/** Lance le pipeline pour une liste de symboles. */
export async function lancerPipeline(symboles, entreprises, deps) {
  const journaux = [];
  for (const s of symboles) {
    const e = entreprises.find((x) => x.symbole === s);
    if (!e) {
      console.error('Symbole absent de config/entreprises.json : ' + s);
      continue;
    }
    const r = await traiterEntreprise(e, deps);
    journaux.push(r.journal.terminer());
    console.log(s + ' : ' + r.objectifs.length + ' objectif(s)');
  }
  if (deps.dossierJournaux) ecrireResume(deps.dossierJournaux, journaux);
  return journaux;
}
