#!/usr/bin/env node
// Usage : node bin/lancer.js --symboles ASML,MSFT [--sortie <dossier>]
//         (ou variable d'environnement SYMBOLES)
// Variables : SEC_USER_AGENT (facultatif), LLAMA_URL (défaut http://127.0.0.1:8080),
//             ou LLAMA_CLI + MODELE_CHEMIN pour le mode binaire,
//             ou JUGE=openai + JUGE_URL (défaut http://127.0.0.1:1234, LM Studio) + JUGE_MODELE (API OpenAI locale).
// --sortie <dossier> : écrit <dossier>/resultats et <dossier>/journaux au lieu de ceux du dépôt.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { creerClient, userAgentSEC } from '../src/registres.js';
import { lireEntreprises, lancerPipeline } from '../src/pipeline.js';
import { analyserArguments, creerJugeDepuisEnv } from '../src/lancement.js';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
let args;
let juge;
try {
  args = analyserArguments(process.argv, process.env, racine);
  juge = creerJugeDepuisEnv(process.env);
} catch (e) {
  console.error('Erreur : ' + e.message);
  console.error('Usage : node bin/lancer.js --symboles ASML,MSFT [--sortie dossier] (caractères A-Z 0-9 . , - uniquement)');
  process.exit(2);
}
const client = creerClient({ userAgent: userAgentSEC() });
const entreprises = lireEntreprises(join(racine, 'config', 'entreprises.json'));
await lancerPipeline(args.symboles, entreprises, {
  client,
  juge,
  dossierResultats: args.dossierResultats,
  dossierJournaux: args.dossierJournaux,
  progression: (ligne) => console.error(ligne),
});
