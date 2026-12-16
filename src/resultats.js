// Construction et écriture de resultats/<SYMBOLE>.json (contrat lu par l'app mobile).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validerResultats, EXTRAIT_MAX, TAILLE_MAX, longueurOctets, OBJECTIFS_MAX } from './valider-resultats.js';

function extraitSur(s) {
  let t = String(s)
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ')
    .replace(/<\s*(?=[A-Za-z\/!?])/g, '‹')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > EXTRAIT_MAX) t = t.slice(0, EXTRAIT_MAX - 1).trimEnd() + '…';
  return t;
}

/**
 * @param {string} symbole
 * @param {Array} objectifs  [{metrique, valeur_min, valeur_max, unite, devise, annee_cible|horizon, statut, source, extrait}]
 */
export function construireResultats(symbole, objectifs, { genereLe = new Date().toISOString() } = {}) {
  const liste = objectifs.slice(0, OBJECTIFS_MAX).map((o) => {
    const r = {
      metrique: o.metrique,
      valeur_min: o.valeur_min ?? null,
      valeur_max: o.valeur_max ?? null,
      unite: o.unite || 'aucune',
      devise: o.devise ?? null,
    };
    if (o.annee_cible) r.annee_cible = o.annee_cible;
    else r.horizon = o.horizon;
    r.statut = o.statut;
    r.source = { type: o.source.type, date: o.source.date, url: o.source.url };
    r.extrait = extraitSur(o.extrait);
    return r;
  });
  // Ordre stable : confirmés d'abord ; on retire les derniers si la taille dépasse 64 Ko.
  liste.sort((a, b) => (a.statut === b.statut ? 0 : a.statut === 'confirme' ? -1 : 1));
  const res = { version: 1, symbole, genere_le: genereLe.replace(/\.\d{3}Z$/, 'Z'), objectifs: liste };
  while (res.objectifs.length && longueurOctets(JSON.stringify(res, null, 2)) > TAILLE_MAX) res.objectifs.pop();
  return res;
}

export function ecrireResultats(dossier, resultats) {
  const v = validerResultats(resultats);
  if (!v.ok) throw new Error('résultats invalides : ' + v.erreurs.slice(0, 5).join(' ; '));
  mkdirSync(dossier, { recursive: true });
  const chemin = join(dossier, resultats.symbole + '.json');
  const texte = JSON.stringify(resultats, null, 2) + '\n';
  if (longueurOctets(texte) > TAILLE_MAX) throw new Error('résultats > 64 Ko');
  writeFileSync(chemin, texte, 'utf8');
  return chemin;
}
