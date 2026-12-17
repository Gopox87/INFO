// Rejoue les règles déterministes (src/regles.js) sur les objectifs déjà publiés dans resultats/*.json.
// Sans réseau, sans IA, sans rien écrire : affiche avant / après par entreprise.
// Usage : node bin/rejouer-regles.js [SYM ...]
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rejouerObjectifs } from '../src/regles.js';
import { dedoublonnerParDate } from '../src/pipeline.js';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const entreprises = JSON.parse(readFileSync(join(racine, 'config', 'entreprises.json'), 'utf8')).entreprises;
const demandes = process.argv.slice(2);
const fmt = (o) => `${o.metrique} ${o.valeur_min ?? ''}${o.valeur_max !== o.valeur_min && o.valeur_max != null ? '–' + o.valeur_max : ''}${o.unite && o.unite !== 'aucune' ? ' ' + o.unite : ''} ${o.annee_cible || o.horizon || '?'} [${o.statut}] (${o.source.date})`;
for (const f of readdirSync(join(racine, 'resultats')).filter((x) => x.endsWith('.json')).sort()) {
  const sym = f.replace(/\.json$/, '');
  if (demandes.length && !demandes.includes(sym)) continue;
  const res = JSON.parse(readFileSync(join(racine, 'resultats', f), 'utf8'));
  const e = entreprises.find((x) => x.symbole === sym) || {};
  const { gardes, exclus } = rejouerObjectifs(res.objectifs, { nom: e.nom, symbole: sym }, dedoublonnerParDate);
  console.log(`\n== ${sym} : ${res.objectifs.length} -> ${gardes.length}`);
  for (const o of gardes) console.log('  GARDE  ' + fmt(o) + '\n         ' + String(o.extrait).slice(0, 110));
  for (const x of exclus) console.log('  exclu  [' + x.raison + '] ' + fmt(x.objet) + '\n         ' + String(x.objet.extrait).slice(0, 110));
}
