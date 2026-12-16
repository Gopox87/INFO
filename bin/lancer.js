#!/usr/bin/env node
// Usage : node bin/lancer.js --symboles ASML,MSFT
//         (ou variable d'environnement SYMBOLES)
// Variables : SEC_USER_AGENT (facultatif), LLAMA_URL (défaut http://127.0.0.1:8080),
//             ou LLAMA_CLI + MODELE_CHEMIN pour le mode binaire.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { creerClient, userAgentSEC } from '../src/registres.js';
import { creerJugeLlamaServeur, creerJugeLlamaCli } from '../src/juge.js';
import { analyserSymboles, lireEntreprises, lancerPipeline } from '../src/pipeline.js';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--symboles');
const brut = i >= 0 ? process.argv[i + 1] : process.env.SYMBOLES;
let symboles;
try {
  symboles = analyserSymboles(brut);
} catch (e) {
  console.error('Usage : node bin/lancer.js --symboles ASML,MSFT (caractères A-Z 0-9 . , - uniquement)');
  process.exit(2);
}
const juge = process.env.LLAMA_CLI
  ? creerJugeLlamaCli({ binaire: process.env.LLAMA_CLI, modele: process.env.MODELE_CHEMIN })
  : creerJugeLlamaServeur({ url: process.env.LLAMA_URL || 'http://127.0.0.1:8080' });
const client = creerClient({ userAgent: userAgentSEC() });
const entreprises = lireEntreprises(join(racine, 'config', 'entreprises.json'));
await lancerPipeline(symboles, entreprises, {
  client,
  juge,
  dossierResultats: join(racine, 'resultats'),
  dossierJournaux: join(racine, 'journaux'),
});
