// Orchestration : documents -> candidats (extracteur B) -> juge IA -> vérification -> résultats + journaux.

import { readFileSync } from 'node:fs';
import { listerDocuments, lireDocumentBrut, FENETRE_ANS, jourReference } from './registres.js';
import { cleFamille, metriqueConnue, anneeFin } from './familles.js';
import { raisonFiltre, dedoublonnerIdentiques, departagerScenarios, RAISON_DOUBLON, RAISON_SCENARIO, RAISON_REMPLACE } from './regles.js';
import { raisonExclusion } from './extracteur.js';
import { analyserDocument, RAISON_DELAI_ANALYSE } from './analyse.js';
import { resoudre, construireContexte, SEUIL_INCERTAIN } from './elargissement.js';
import { verifierCoherence, reconcilierEcriture } from './verification.js';
import { estDelai } from './delai.js';
import { creerJournal, ecrireResume, masquerAdresses } from './journal.js';
import { construireResultats, ecrireResultats } from './resultats.js';

export const RE_SYMBOLES = /^[A-Z0-9.,-]{1,200}$/;
/** Candidats gardés par document avant le classement global (le plafond global s'applique ensuite). */
export const MAX_CANDIDATS_PAR_DOC = 20;
/** Plafond global de candidats soumis au juge par entreprise (~35 s chacun sur GitHub : 40 ≈ 25 min). */
export const PLAFOND_JUGE = 40;
/** Budget de temps du juge par entreprise : au-delà, les candidats restants ne sont pas jugés (noté au journal). */
/** Taille maximale d'un groupe (candidats du même paragraphe jugés en un seul appel). */
export const MAX_GROUPE = 6;
export const BUDGET_JUGE_MS = 25 * 60_000;
/** Garde-fou global par entreprise (documents + juge) : au-delà, arrêt propre et résultats/journaux partiels. */
export const DELAI_GLOBAL_MS = 40 * 60_000;
export const RAISON_DELAI_GLOBAL = 'délai global dépassé';
export const RAISON_BUDGET_JUGE = 'budget de temps du juge atteint';

// Documents « stratégiques » : nom de fichier ou début du texte.
const RE_PRIORITE_DOC = /investor[\s_-]*day|capital[\s_-]*markets?[\s_-]*day|analyst[\s_-]*day|strateg(?:y|ic)|(?<![\d.,])20[3]\d(?!\d)|mid[\s_-]?term|medium[\s_-]?term/i;
const DEBUT_TEXTE_PRIORITE = 2500;

/**
 * Regroupe les candidats retenus qui partagent le même contexte de départ (même document, même bloc/paragraphe).
 * L'ordre du classement est conservé : un groupe est placé à la position de son membre le mieux classé.
 * @returns {Array<Array>} groupes de 1 à `max` entrées
 */
export function grouperParParagraphe(retenus, max = MAX_GROUPE) {
  const parCle = new Map();
  const groupes = [];
  for (const e of retenus) {
    const cle = e.docIdx + ':' + e.cand.position.bloc;
    let g = parCle.get(cle);
    if (!g || g.length >= max) {
      g = [];
      parCle.set(cle, g);
      groupes.push(g);
    }
    g.push(e);
  }
  return groupes;
}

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

/** Document « prioritaire » : investor day, capital markets day, analyst day, strategy, 2030/2031, mid/medium-term. */
export function documentPrioritaire(url, texte = '') {
  const nom = String(url || '').split('?')[0].split('/').pop() || '';
  return RE_PRIORITE_DOC.test(nom) || RE_PRIORITE_DOC.test(String(texte).slice(0, DEBUT_TEXTE_PRIORITE));
}

function anneeDe(date) {
  return date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;
}

/** Objectif de long terme : année cible >= année du document + 2, ou horizon pluriannuel (« 3-5 years », « mid-term »). */
export function estLongTerme(cand, date) {
  const a = anneeDe(date);
  if (cand.annee_cible) return a !== null ? cand.annee_cible >= a + 2 : cand.annee_cible >= 2028;
  return !!cand.horizon;
}

/**
 * Pré-tri sans IA : classe les candidats de toute l'entreprise.
 * Ordre : (a) long terme, (b) document prioritaire, (c) score de l'extracteur, (d) date la plus récente.
 * Les doublons exacts (même métrique, valeurs, unité, année/horizon) ne gardent que le mieux classé.
 * @param entrees [{doc:{date,url,prioritaire}, docIdx, cand}]
 * @returns {{retenus:[], ecartes:[]}} retenus = plafond premiers ; chaque entrée reçoit .rang (1 = meilleur)
 */
export function preTrier(entrees, plafond = PLAFOND_JUGE) {
  const cle = (e) => [e.cand.metrique, e.cand.valeur_min, e.cand.valeur_max, e.cand.unite, e.cand.annee_cible, e.cand.horizon].join('|');
  const lt = (e) => (estLongTerme(e.cand, e.doc.date) ? 0 : 1);
  const tri = [...entrees].sort(
    (x, y) =>
      lt(x) - lt(y) ||
      (y.doc.prioritaire ? 1 : 0) - (x.doc.prioritaire ? 1 : 0) ||
      y.cand.score - x.cand.score ||
      (x.doc.date < y.doc.date ? 1 : x.doc.date > y.doc.date ? -1 : 0) ||
      x.docIdx - y.docIdx ||
      x.cand.position.bloc - y.cand.position.bloc
  );
  const vus = new Set();
  const retenus = [];
  const ecartes = [];
  let rang = 0;
  for (const e of tri) {
    const k = cle(e);
    rang++;
    e.rang = rang;
    if (vus.has(k)) {
      e.motif = 'doublon d’un candidat mieux classé';
      ecartes.push(e);
      continue;
    }
    vus.add(k);
    if (retenus.length < plafond) retenus.push(e);
    else {
      e.motif = 'écarté au pré-tri';
      ecartes.push(e);
    }
  }
  return { retenus, ecartes };
}

// Un document qui présente un NOUVEAU cadre d'objectifs (nouveau cadre d'allocation du capital, objectifs mis à jour, Capital Markets Day)
// remplace les objectifs plus anciens de la même famille, même si les années diffèrent.
export const RE_NOUVEAU_CADRE = /(?<![A-Za-z])(?:new\s+(?:capital\s+allocation\s+|financial\s+|strategic\s+|medium[\s-]term\s+)*(?:framework|frame|targets?|ambitions?|plan)|updated\s+(?:financial\s+|capital\s+allocation\s+|medium[\s-]term\s+)*(?:targets?|framework|frame|ambitions?)|capital\s+markets?\s+(?:day|event)|investor\s+day|analyst\s+day|strategy\s+(?:update|day))(?![A-Za-z])/i;
/** Objectif issu d'un nouveau cadre : marqueur posé sur le document (`_cadre`) ou présent dans l'extrait / le contexte. */
export function estNouveauCadre(o) {
  return !!(o && (o._cadre || o.cadre || RE_NOUVEAU_CADRE.test(String(o.extrait || '')) || RE_NOUVEAU_CADRE.test(String(o.contexte_regles || ''))));
}
// Les objectifs d'allocation du capital (investissements, distributions, levier) forment un seul cadre : un nouveau cadre d'allocation
// remplace les anciennes distributions même si la famille de la nouvelle valeur est « capex ».
const GROUPE_CADRE = { capex: 'allocation', distributions: 'allocation', levier: 'allocation' };
const groupeCadre = (o) => GROUPE_CADRE[cleFamille(o)] || cleFamille(o);

/**
 * Dédoublonnage final par FAMILLE de métrique (synonymes normalisés, voir familles.js) : un objectif est « remplacé »
 * lorsqu'un document plus récent donne un objectif de la même famille (même unité) dont l'année de fin est >= la sienne,
 * même si l'année cible diffère (ex. 2026–2031 remplace 2025–2030). Sans année de fin des deux côtés, seule
 * l'identité exacte (même année cible / même horizon) remplace ; un ancien objectif sans année de fin (horizon vague) est remplacé par une version plus récente datée. Un objectif « confirmé » n'est jamais remplacé par un « incertain ».
 * @returns {{gardes:[], remplaces:[{ancien, nouveau}]}}
 */
export function dedoublonnerParDate(objectifs) {
  const remplaces = [];
  const supprimes = new Set();
  const echeance = (o) => (o.annee_cible ? 'a' + o.annee_cible : 'h' + (o.horizon || ''));
  const remplace = (ancien, n) => {
    if (n === ancien || !(n.source.date > ancien.source.date)) return false;
    if (ancien.statut === 'confirme' && n.statut !== 'confirme') return false;
    // Croissance dont la famille est ambiguë dans la phrase du nouveau cadre (« low-single-digit organic net sales growth and mid-single-digit
    // organic operating profit growth ») : un nouveau cadre remplace l'ancienne croissance du groupe.
    const croissance = (o) => o.metrique === 'cagr' || o.metrique === 'croissance' || o.metrique === 'croissance_bpa';
    if (cleFamille(n) !== cleFamille(ancien) && !(estNouveauCadre(n) && croissance(n) && croissance(ancien)))
      return estNouveauCadre(n) && groupeCadre(n) === groupeCadre(ancien) && groupeCadre(n) === 'allocation';
    if (echeance(n) === echeance(ancien)) return true;
    if ((n.unite || 'aucune') !== (ancien.unite || 'aucune')) return false;
    if (estNouveauCadre(n)) return true;
    const fn = anneeFin(n);
    const fa = anneeFin(ancien);
    if (fn === null && fa === null) return true;
    // Ancien objectif sans année de fin (« long-term », « through the cycle ») : une version plus récente DATÉE de la même famille le remplace.
    if (fa === null) return true;
    return fn !== null && fn >= fa;
  };
  for (const ancien of objectifs) {
    const nouveau = objectifs.find((n) => remplace(ancien, n));
    if (nouveau) {
      supprimes.add(ancien);
      remplaces.push({ ancien, nouveau });
    }
  }
  return { gardes: objectifs.filter((o) => !supprimes.has(o)), remplaces };
}

/**
 * Traite une entreprise. Dépendances injectées : client (registres), juge.
 * Étapes : liste des documents (3 ans) -> lecture + extracteur sur TOUS -> pré-tri global (plafond) -> juge
 * -> cohérence métrique/unité -> dédoublonnage par date.
 * @returns {{journal, objectifs, ecrit:boolean}}
 */
export async function traiterEntreprise(entreprise, { client, juge, dossierResultats, dossierJournaux, maintenant = () => Date.now(), genereLe, maxCandidats = MAX_CANDIDATS_PAR_DOC, plafond = PLAFOND_JUGE, budgetMs = BUDGET_JUGE_MS, delaiGlobalMs = DELAI_GLOBAL_MS, ans = FENETRE_ANS, dateReference = null, documents = null, analyseur = analyserDocument, progression = () => {} }) {
  const journal = creerJournal(entreprise.symbole, { maintenant });
  // Une ligne de progression par document et par groupe jugé (stderr via `progression`) : un blocage désigne son coupable dans le log.
  const prog = (msg) => {
    try {
      progression(masquerAdresses('[' + entreprise.symbole + '] ' + msg));
    } catch (e) {
      /* la progression ne doit jamais interrompre le traitement */
    }
  };
  const objectifs = [];
  const debutGlobal = maintenant();
  let debutJuge = null;
  // Raison d'arrêt (ou null) : délai global, puis budget du juge une fois la phase juge commencée.
  const limite = () => {
    if (maintenant() - debutGlobal > delaiGlobalMs) return RAISON_DELAI_GLOBAL;
    if (debutJuge !== null && maintenant() - debutJuge > budgetMs) return RAISON_BUDGET_JUGE;
    return null;
  };
  let interrompu = false;
  if (!documents && !entreprise.cik && !entreprise.lei && !entreprise.nom) {
    journal.note('Aucun identifiant (CIK, LEI, nom) : entreprise ignorée.');
    if (dossierJournaux) journal.ecrire(dossierJournaux);
    return { journal, objectifs, ecrit: false };
  }
  let docs;
  try {
    docs = documents || (await listerDocuments(client, entreprise, { esefParNom: true, sec: { ans, reference: dateReference } }));
  } catch (e) {
    journal.note('Échec de récupération des documents : ' + String(e && e.message).slice(0, 200));
    docs = [];
  }
  prog(docs.length + ' document(s) à lire et analyser');
  // 1. Lecture de tous les documents + extracteur (aucune IA).
  const infos = [];
  const entrees = [];
  const exclusTous = [];
  const prioParUrl = new Map();
  // Année de référence (génération) : un objectif dont l'année cible est antérieure est périmé.
  const aujourdhui = jourReference(dateReference || genereLe || null);
  const anneeRef = Number(aujourdhui.slice(0, 4));
  let nbLus = 0;
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    if (limite() === RAISON_DELAI_GLOBAL && !interrompu) {
      interrompu = true;
      journal.interrompre(RAISON_DELAI_GLOBAL + ' pendant la lecture des documents : ' + (docs.length - i) + ' document(s) non lu(s)');
    }
    const info = { type: doc.type, date: doc.date, url: doc.url, nb_caracteres: 0, erreur: doc.erreur || null, prioritaire: false, tronque: !!doc.tronque, nb_candidats: 0 };
    infos.push(info);
    let entree = typeof doc.texte === 'string' && doc.texte ? { genre: 'texte', contenu: doc.texte } : null;
    const nomDoc = String(doc.url || '').split('?')[0].split('/').pop() || '?';
    const ligneDoc = (suite) => `document ${i + 1}/${docs.length} ${doc.type} ${doc.date} ${nomDoc} : ${suite}`;
    const t0Lecture = maintenant();
    if (interrompu && !entree && typeof doc.texte !== 'string') {
      info.erreur = 'non lu : ' + RAISON_DELAI_GLOBAL;
      continue;
    }
    if (!entree && typeof doc.texte !== 'string' && !doc.erreur && client) {
      try {
        const r = await lireDocumentBrut(client, doc);
        entree = { genre: r.genre, contenu: r.contenu };
        if (r.tronque) info.tronque = true;
      } catch (e) {
        info.erreur = String(e && e.message).slice(0, 200);
        prog(ligneDoc('lecture impossible (' + masquerAdresses(info.erreur) + ')'));
      }
    }
    const dureeLecture = maintenant() - t0Lecture;
    if (!entree) {
      prioParUrl.set(doc.url, documentPrioritaire(doc.url, ''));
      if (!info.erreur && !doc.erreur) prog(ligneDoc('vide, ignoré'));
      else if (doc.erreur) prog(ligneDoc('erreur : ' + String(doc.erreur).slice(0, 120)));
      continue;
    }
    const tailleBrute = entree.contenu.length;
    // Conversion en texte + extraction : dans un worker avec délai (un blocage synchrone ne peut pas être interrompu autrement).
    const t0Analyse = maintenant();
    let ex;
    try {
      ex = await analyseur({ ...entree, dateDocument: doc.date, typeDocument: doc.type });
    } catch (e) {
      const raison = estDelai(e) ? RAISON_DELAI_ANALYSE : 'analyse impossible : ' + String(e && e.message).slice(0, 150);
      info.erreur = estDelai(e) ? RAISON_DELAI_ANALYSE + ' (document ignoré)' : raison;
      prioParUrl.set(doc.url, documentPrioritaire(doc.url, ''));
      journal.note('Document ignoré (' + doc.type + ' ' + doc.date + ' ' + nomDoc + ', ' + tailleBrute + ' octets/caractères) : ' + raison + '.');
      prog(ligneDoc(raison + ' — document ignoré, ' + tailleBrute + ' octets/caractères, ' + ((maintenant() - t0Analyse) / 1000).toFixed(1) + ' s'));
      continue;
    }
    nbLus++;
    info.nb_caracteres = ex.nb_caracteres;
    if (ex.plafonne) {
      info.plafonne = true;
      info.nb_caracteres_convertis = ex.nb_caracteres_convertis;
      journal.note('Texte plafonné (' + doc.type + ' ' + doc.date + ' ' + nomDoc + ') : ' + ex.nb_caracteres_convertis + ' -> ' + ex.nb_caracteres + ' caractères (début + passages d’objectifs conservés).');
    }
    if (ex.limites && (ex.limites.valeurs_non_notees || ex.limites.exclus_non_listes))
      journal.note('Limites de sécurité atteintes (' + doc.type + ' ' + doc.date + ' ' + nomDoc + ') : ' + ex.limites.valeurs_non_notees + ' valeur(s) non notée(s), ' + ex.limites.exclus_non_listes + ' exclusion(s) non listée(s).');
    // Une pièce annexe hérite de la priorité du dépôt parent (ex. 6-K « Investor Day » dont le contenu est dans les pièces).
    info.cadre = RE_NOUVEAU_CADRE.test(String(ex.debut_texte || ''));
    info.prioritaire = documentPrioritaire(doc.url, ex.debut_texte) || !!(doc.parent && (prioParUrl.get(doc.parent) || documentPrioritaire(doc.parent, '')));
    prioParUrl.set(doc.url, info.prioritaire);
    for (const x of ex.exclus || []) exclusTous.push({ ...x, document: doc.url });
    const propres = [];
    for (const cand of ex.candidats.slice(0, maxCandidats)) {
      // Règles déterministes avant le juge (horizon court, marché, réalisé/passé, métrique non liée) : le juge n'y gaspille pas son budget.
      const f = raisonFiltre(cand, cand.extrait, { date: doc.date, nom: entreprise.nom, symbole: entreprise.symbole, contexte: cand.contexte_regles, aujourdhui });
      if (f) exclusTous.push({ raison: f.raison, metrique: cand.metrique, extrait: cand.extrait, document: doc.url, detail: f.detail });
      else propres.push(cand);
    }
    info.nb_candidats = propres.length;
    prog(ligneDoc(`${tailleBrute} ${entree.genre === 'pdf' ? 'octets' : 'caractères'} -> ${ex.nb_caracteres} caractères${ex.plafonne ? ' (plafonné)' : ''}, ${ex.candidats.length} candidat(s) extrait(s), ${propres.length} retenu(s) après règles, lecture ${(dureeLecture / 1000).toFixed(1)} s, analyse ${((maintenant() - t0Analyse) / 1000).toFixed(1)} s`));
    for (const cand of propres) entrees.push({ doc: { type: doc.type, date: doc.date, url: doc.url, prioritaire: info.prioritaire, cadre: !!info.cadre }, docIdx: i, cand, blocs: ex.blocs, candidats: ex.candidats });
  }
  journal.documents(infos);
  if (infos.some((d) => d.tronque)) journal.note('Document(s) HTML plus gros que la limite : seuls les premiers octets ont été lus (voir « TRONQUÉ »).');
  // 2. Pré-tri global : seuls les meilleurs candidats vont au juge.
  const { retenus, ecartes } = preTrier(entrees, plafond);
  const x0 = (e) => String(e.doc.url || '').split('?')[0].split('/').pop() || '?';
  const idJ = (e) => 'd' + (e.docIdx + 1) + '-' + e.cand.id;
  journal.stats({ documents_lus: nbLus, candidats_trouves: entrees.length, candidats_envoyes: retenus.length, candidats_exclus: exclusTous.length });
  journal.exclus(exclusTous);
  journal.ecartes(
    ecartes.map((e) => ({
      rang: e.rang,
      document: e.doc.url,
      metrique: e.cand.metrique,
      valeurs: { valeur_min: e.cand.valeur_min, valeur_max: e.cand.valeur_max, unite: e.cand.unite, devise: e.cand.devise, annee_cible: e.cand.annee_cible, horizon: e.cand.horizon },
      score: e.cand.score,
      motif: e.motif,
    }))
  );
  // 3. Juge, dans l'ordre du classement.
  const vus = new Set();
  debutJuge = maintenant();
  const groupes = grouperParParagraphe(retenus);
  let nbJuges = 0;
  const arreter = (raison) => {
    if (raison === RAISON_DELAI_GLOBAL) {
      if (!interrompu) journal.interrompre(RAISON_DELAI_GLOBAL + ' : ' + (retenus.length - nbJuges) + ' candidat(s) non jugé(s)');
      interrompu = true;
    } else journal.note(`Budget de temps du juge atteint : ${retenus.length - nbJuges} candidat(s) non jugé(s).`);
  };
  const echec = (e, decision, raison, t0) => {
    journal.candidat(e.cand, { decision, raison, objectif: null, etapes: [], etape_max: 0, ailleurs: [] }, { duree_ms: maintenant() - t0, document: e.doc.url, id: idJ(e), rang: e.rang, groupe: 1 });
  };
  // Une ligne au démarrage de chaque groupe (le coupable d'un blocage est la dernière ligne « démarrage ») et une à sa fin.
  let groupeEnCours = null;
  const cloreGroupe = () => {
    if (groupeEnCours) prog(`juge groupe ${groupeEnCours.n}/${groupes.length} terminé en ${((maintenant() - groupeEnCours.t0) / 1000).toFixed(1)} s (${nbJuges} candidat(s) jugé(s) au total)`);
    groupeEnCours = null;
  };
  groupes: for (const [gi, g] of groupes.entries()) {
    cloreGroupe();
    const arret0 = limite();
    if (arret0) {
      arreter(arret0);
      break;
    }
    groupeEnCours = { n: gi + 1, t0: maintenant() };
    prog(`juge groupe ${gi + 1}/${groupes.length} démarrage : rang ${g[0].rang}, ${g.length} candidat(s), ${[...new Set(g.map((x) => x.cand.metrique))].join('/')}, document ${x0(g[0])}`);
    // Un seul appel pour tous les candidats du paragraphe (étape 0) ; en cas d'échec, repli : un appel par candidat.
    let sorties = null;
    let partGroupe = 0;
    if (g.length > 1 && typeof juge.evaluerGroupe === 'function') {
      const tg = maintenant();
      try {
        const ctx0 = construireContexte(g[0].blocs, g[0].cand, 0);
        const r = await juge.evaluerGroupe({ contexte: ctx0.texte, candidats: g.map((x) => x.cand), dateDocument: g[0].doc.date });
        if (Array.isArray(r) && r.length === g.length) sorties = r;
      } catch (err) {
        sorties = null;
        // Délai dépassé : échec journalisé pour tout le groupe, sans repli candidat par candidat (pas de boucle d'attente).
        if (estDelai(err)) {
          for (const e of g) echec(e, 'echec', 'delai_juge', tg);
          journal.note('Appel du juge sans réponse dans le délai (groupe de ' + g.length + ' candidats, rang ' + g[0].rang + ') : échec journalisé.');
          nbJuges += g.length;
          continue;
        }
      }
      if (sorties) partGroupe = Math.round((maintenant() - tg) / g.length);
    }
    for (const [k, e] of g.entries()) {
      const { doc, cand } = e;
      const t0 = maintenant();
      const res = await resoudre({ blocs: e.blocs, candidat: cand, candidats: e.candidats, juge, dateDocument: doc.date, sortieEtape0: sorties ? sorties[k] : null, limite });
      if (res.decision === 'interrompu') {
        // Arrêt en cours de candidat (budget du juge ou délai global) : journalisé, puis on s'arrête.
        journal.candidat(cand, res, { duree_ms: maintenant() - t0 + partGroupe, document: doc.url, id: idJ(e), rang: e.rang, groupe: sorties ? g.length : 1 });
        arreter(res.raison);
        break groupes;
      }
      nbJuges++;
      journal.candidat(cand, res, { duree_ms: maintenant() - t0 + partGroupe, document: doc.url, id: idJ(e), rang: e.rang, groupe: sorties ? g.length : 1 });
      let obj = null;
      if (res.decision === 'valide' || res.decision === 'corrige') {
        obj = { ...res.objectif, statut: 'confirme' };
        // Correction du juge qui remplace les valeurs du candidat par celles d'un AUTRE candidat de la même phrase (« volume growth ≥ 2 % »
        // devenu « sales growth 4–6 % ») : le candidat est un objectif distinct, on garde ses valeurs propres.
        if (res.decision === 'corrige' && (obj.valeur_min !== cand.valeur_min || obj.valeur_max !== cand.valeur_max)) {
          const memeValeurs = (a, b) => a.valeur_min === b.valeur_min && a.valeur_max === b.valeur_max;
          const autre = (e.candidats || []).some((c) => c !== cand && c.extrait === cand.extrait && memeValeurs(c, obj));
          if (autre) {
            obj = { ...obj, valeur_min: cand.valeur_min, valeur_max: cand.valeur_max, unite: cand.unite, devise: cand.devise };
            journal.final(idJ(e), 'correction du juge écartée : valeurs identiques à un autre candidat de la même phrase, valeurs du candidat conservées');
          }
        }
      }
      else if (res.decision === 'incertain') {
        // Un incertain n'est publié que si sa métrique est une famille connue, qu'il n'est pas hors sujet et que son score suffit.
        const exclu = raisonExclusion(cand.extrait, cand.contexte && cand.contexte.titre_section);
        if (cand.score < SEUIL_INCERTAIN) journal.final(idJ(e), 'incertain non publié : score ' + cand.score + ' < ' + SEUIL_INCERTAIN + ' (journal seulement)');
        else if (!metriqueConnue(cand)) journal.final(idJ(e), 'incertain non publié : métrique ambiguë (famille inconnue), journal seulement');
        else if (exclu) journal.final(idJ(e), 'incertain non publié : hors sujet (' + exclu + '), journal seulement');
        else {
          const coh = verifierCoherence(cand);
          if (coh.ok) obj = { metrique: cand.metrique, valeur_min: cand.valeur_min, valeur_max: cand.valeur_max, unite: cand.unite, devise: coh.devise, annee_cible: cand.annee_cible, horizon: cand.horizon, statut: 'incertain' };
        }
      }
      if (!obj) continue;
      // Cohérence valeur / unité / devise avec l'écriture du texte (« £15bn » = 15 Md GBP, jamais « 15 M GBP »).
      {
        const rec = reconcilierEcriture(obj, cand.contexte_regles || cand.extrait);
        if (rec.action === 'unite_corrigee') {
          const corrige = { ...obj, ...rec.valeurs };
          if (verifierCoherence({ metrique: corrige.metrique, unite: corrige.unite, devise: corrige.devise }).ok) {
            obj = corrige;
            journal.final(idJ(e), 'cohérence valeur / écriture : ' + rec.detail);
          }
        }
      }
      // Règles déterministes après le juge (il peut avoir corrigé l'année ou les valeurs).
      const filtre = raisonFiltre({ ...obj, extrait: cand.extrait }, cand.extrait, { date: doc.date, nom: entreprise.nom, symbole: entreprise.symbole, contexte: cand.contexte_regles, aujourdhui });
      if (filtre) {
        journal.exclusion(idJ(e), filtre.raison, filtre.detail, cand);
        continue;
      }
      // Objectif échu : l'année cible doit être postérieure à l'année de génération (l'année en cours est échue).
      if (obj.annee_cible && obj.annee_cible <= anneeRef) {
        journal.final(idJ(e), 'échu : année cible ' + obj.annee_cible + ' <= ' + anneeRef);
        continue;
      }
      const cle = [obj.metrique, obj.valeur_min, obj.valeur_max, obj.unite, obj.annee_cible, obj.horizon].join('|');
      if (vus.has(cle)) continue;
      vus.add(cle);
      objectifs.push({ ...obj, source: { type: typeSource(doc.type), date: doc.date, url: doc.url }, extrait: cand.extrait, contexte_regles: cand.contexte_regles, _idj: idJ(e), _cadre: !!doc.cadre });
    }
  }
  cloreGroupe();
  // 4. Doublons identiques, bornes de scénario, puis version la plus récente de la même famille.
  const ident = dedoublonnerIdentiques(objectifs);
  for (const r of ident.retires) journal.exclusion(r.objet._idj, RAISON_DOUBLON, 'identique à ' + r.par._idj + ' (' + r.par.source.date + ')', r.objet);
  const scen = departagerScenarios(ident.gardes);
  for (const r of scen.retires) journal.exclusion(r.objet._idj, RAISON_SCENARIO, 'autre borne présentée comme objectif : ' + r.par._idj, r.objet);
  const { gardes, remplaces } = dedoublonnerParDate(scen.gardes);
  for (const r of remplaces) {
    journal.remplace(r.ancien._idj, r.nouveau.source.date + ', ' + r.nouveau._idj);
    journal.exclusion(r.ancien._idj, RAISON_REMPLACE, r.nouveau.source.date + ', ' + r.nouveau._idj, r.ancien);
  }
  if (remplaces.length) journal.note(remplaces.length + ' objectif(s) remplacé(s) par une version plus récente.');
  const finaux = gardes.map(({ _idj, _cadre, contexte_regles, ...o }) => o);
  let ecrit = false;
  if (docs.length) {
    const res = construireResultats(entreprise.symbole, finaux, genereLe ? { genereLe } : {});
    if (dossierResultats) {
      ecrireResultats(dossierResultats, res);
      ecrit = true;
    }
  } else journal.note('Aucun document : resultats non écrits (pas de fichier vide trompeur).');
  if (dossierJournaux) journal.ecrire(dossierJournaux);
  return { journal, objectifs: finaux, ecrit };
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
