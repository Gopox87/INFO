// Lecture des arguments et variables d'environnement de bin/lancer.js (testable sans lancer le pipeline).

import { join, resolve } from 'node:path';
import { creerJugeLlamaServeur, creerJugeLlamaCli, creerJugeOpenAI } from './juge.js';
import { analyserSymboles } from './pipeline.js';

/** Valeur de l'option `--nom valeur` ; null si absente ; erreur si la valeur manque. */
export function lireOption(argv, nom) {
  const i = argv.indexOf(nom);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error('valeur manquante pour ' + nom);
  return v;
}

/**
 * @returns {{symboles:string[], dossierResultats:string, dossierJournaux:string}}
 * `--sortie <dossier>` : écrit resultats/ et journaux/ DANS ce dossier (pour comparer des modèles sans toucher au dépôt).
 */
export function analyserArguments(argv, env, racine) {
  const symboles = analyserSymboles(lireOption(argv, '--symboles') ?? env.SYMBOLES);
  const sortie = lireOption(argv, '--sortie');
  if (sortie !== null) {
    const base = resolve(sortie);
    return { symboles, dossierResultats: join(base, 'resultats'), dossierJournaux: join(base, 'journaux') };
  }
  return { symboles, dossierResultats: join(racine, 'resultats'), dossierJournaux: join(racine, 'journaux') };
}

/**
 * Choisit le juge selon l'environnement :
 * JUGE=openai (+ JUGE_URL, JUGE_MODELE) pour LM Studio / Ollama ; sinon llama-cli (LLAMA_CLI) ou llama-server (LLAMA_URL).
 */
export function creerJugeDepuisEnv(env, options = {}) {
  const type = env.JUGE || '';
  if (type === 'openai') return creerJugeOpenAI({ url: env.JUGE_URL || 'http://127.0.0.1:1234', modele: env.JUGE_MODELE || undefined, ...options });
  if (type && type !== 'llama') throw new Error('JUGE inconnu : ' + type + ' (attendu : openai ou llama)');
  if (env.LLAMA_CLI) return creerJugeLlamaCli({ binaire: env.LLAMA_CLI, modele: env.MODELE_CHEMIN });
  return creerJugeLlamaServeur({ url: env.LLAMA_URL || 'http://127.0.0.1:8080', ...options });
}
