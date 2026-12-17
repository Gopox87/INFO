#!/usr/bin/env node
// Régénère journaux/RESUME.md à partir de tous les journaux JSON présents.
// Usage : node bin/resume.js [--dossier journaux]

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { lireJournaux, ecrireResume } from '../src/journal.js';
import { lireOption } from '../src/lancement.js';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const dossier = lireOption(process.argv, '--dossier') ?? join(racine, 'journaux');
const journaux = lireJournaux(dossier);
const s = ecrireResume(dossier, journaux);
console.log('RESUME.md régénéré : ' + s.entreprises + ' entreprise(s).');
