// Analyse d'un document (conversion en texte + extraction des candidats), isolée dans un worker_thread.
//
// Pourquoi : un blocage SYNCHRONE du processeur (expression régulière catastrophique, document gigantesque) empêche toute
// promesse de s'exécuter : ni le délai de requête, ni le garde-fou global ne peuvent reprendre la main. Un worker, lui,
// peut être arrêté de l'extérieur (`terminate()`) quoi qu'il fasse. Le document est alors ignoré et journalisé.

import { Worker } from 'node:worker_threads';
import { ErreurDelai } from './delai.js';
import { htmlVersTexte, pdfVersTexte } from './registres.js';
import { extraire } from './extracteur.js';
import { plafonnerTexte, MAX_TEXTE_ANALYSE } from './plafond.js';

/** Délai d'analyse d'un document HTML / texte (conversion + extraction). */
export const DELAI_ANALYSE_MS = 60_000;
/** Délai d'analyse d'un PDF : l'extraction du texte PDF seule était déjà bornée à 120 s (DELAI_PDF_MS). */
export const DELAI_ANALYSE_PDF_MS = 150_000;
export const RAISON_DELAI_ANALYSE = 'délai d’analyse dépassé';
const LIMITES_WORKER = { maxOldGenerationSizeMb: 3072 };
/** Longueur du début du texte renvoyée au thread principal (détection des documents prioritaires). */
export const DEBUT_RENVOYE = 2500;

/**
 * Exécute `script` (URL d'un module worker) avec `donnees` (workerData) et renvoie le message `{resultat}` ou `{erreur}` qu'il
 * poste. Au-delà de `delaiMs`, le worker est arrêté (`terminate()`) et la promesse rejetée (ErreurDelai).
 * Le worker est toujours arrêté à la fin (succès, erreur ou délai).
 */
export function executerDansWorker(script, donnees, { delaiMs, message = RAISON_DELAI_ANALYSE, transferList = [], resourceLimits = LIMITES_WORKER } = {}) {
  return new Promise((resolve, reject) => {
    let fini = false;
    let minuteur = null;
    const worker = new Worker(script, { workerData: donnees, transferList, resourceLimits });
    const clore = (fn, valeur) => {
      if (fini) return;
      fini = true;
      if (minuteur) clearTimeout(minuteur);
      worker.terminate().catch(() => {});
      fn(valeur);
    };
    if (Number.isFinite(delaiMs) && delaiMs > 0) minuteur = setTimeout(() => clore(reject, new ErreurDelai(message + ' (' + Math.round(delaiMs / 1000) + ' s)')), delaiMs);
    worker.once('message', (m) => (m && m.erreur ? clore(reject, new Error(String(m.erreur))) : clore(resolve, m ? m.resultat : undefined)));
    worker.once('error', (e) => clore(reject, e));
    worker.once('exit', (code) => clore(reject, new Error('worker arrêté (code ' + code + ')')));
  });
}

/**
 * Traitement d'un document dans le thread courant (appelé par le worker ; utilisable directement dans les tests).
 * @param {{genre:'texte'|'html'|'pdf', contenu:string|Uint8Array, dateDocument?:string, typeDocument?:string, maxCaracteres?:number}} entree
 */
export async function analyserDirect(entree) {
  const debut = Date.now();
  let texte;
  if (entree.genre === 'pdf') texte = await pdfVersTexte(entree.contenu);
  else if (entree.genre === 'html') texte = htmlVersTexte(entree.contenu);
  else texte = String(entree.contenu);
  const nbOriginal = texte.length;
  const p = plafonnerTexte(texte, entree.maxCaracteres ?? MAX_TEXTE_ANALYSE);
  const ex = extraire(p.texte, { dateDocument: entree.dateDocument, typeDocument: entree.typeDocument });
  return {
    debut_texte: p.texte.slice(0, DEBUT_RENVOYE),
    nb_caracteres: p.texte.length,
    nb_caracteres_convertis: nbOriginal,
    plafonne: p.plafonne,
    blocs: ex.blocs,
    candidats: ex.candidats,
    exclus: ex.exclus,
    limites: ex.limites,
    duree_ms: Date.now() - debut,
  };
}

/** Analyse isolée dans un worker (délai + `terminate()`). Même contrat que analyserDirect. */
export function analyserDocument(entree, { delaiMs } = {}) {
  const delai = delaiMs ?? (entree.genre === 'pdf' ? DELAI_ANALYSE_PDF_MS : DELAI_ANALYSE_MS);
  const transfert = [];
  let donnees = entree;
  if (entree.genre === 'pdf' && entree.contenu && entree.contenu.buffer) {
    // Copie : le tampon d'origine (celui du client) n'est pas détaché.
    const copie = new Uint8Array(entree.contenu);
    donnees = { ...entree, contenu: copie };
    transfert.push(copie.buffer);
  }
  return executerDansWorker(new URL('./analyse-worker.js', import.meta.url), donnees, { delaiMs: delai, transferList: transfert });
}
