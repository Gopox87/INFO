// Journal détaillé par entreprise (journaux/<SYM>.md + .json) et résumé global (journaux/RESUME.md).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LIBELLES = {
  valide: 'validé',
  corrige: 'corrigé',
  rejete: 'rejeté',
  incertain: 'incertain / non confirmé',
  contexte_insuffisant: 'contexte insuffisant',
};

const COUPE = 1500;

/** Le dépôt est public : aucune adresse e-mail (ex. celle du User-Agent SEC) ne doit finir dans un journal. */
export function masquerAdresses(texte) {
  return String(texte).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[adresse masquée]');
}

export function creerJournal(symbole, { maintenant = () => Date.now() } = {}) {
  const debut = maintenant();
  const j = {
    symbole,
    demarre_le: new Date(debut).toISOString(),
    documents: [],
    candidats: [],
    notes: [],
    duree_ms: 0,
  };
  return {
    donnees: j,
    note(msg) {
      j.notes.push(masquerAdresses(msg));
    },
    documents(liste) {
      for (const d of liste) j.documents.push({ type: d.type, date: d.date, url: d.url, nb_caracteres: d.texte ? d.texte.length : 0, erreur: d.erreur ? masquerAdresses(d.erreur) : null });
    },
    /** Enregistre un candidat et le résultat de sa résolution. */
    candidat(candidat, resolution, extra = {}) {
      const t0 = extra.duree_ms ?? 0;
      j.candidats.push({
        id: candidat.id,
        document: extra.document || null,
        metrique: candidat.metrique,
        extrait: candidat.extrait,
        score: candidat.score,
        details_score: candidat.details_score || [],
        valeurs: {
          valeur_min: candidat.valeur_min,
          valeur_max: candidat.valeur_max,
          unite: candidat.unite,
          devise: candidat.devise,
          annee_cible: candidat.annee_cible,
          horizon: candidat.horizon,
        },
        decision: resolution.decision,
        raison: resolution.raison || null,
        etape_max: resolution.etape_max,
        etapes: resolution.etapes,
        ailleurs: resolution.ailleurs,
        apres: resolution.objectif || null,
        avant: resolution.avant ? { valeur_min: resolution.avant.valeur_min, valeur_max: resolution.avant.valeur_max, unite: resolution.avant.unite, devise: resolution.avant.devise, annee_cible: resolution.avant.annee_cible } : null,
        duree_ms: t0,
      });
    },
    terminer() {
      j.duree_ms = maintenant() - debut;
      return j;
    },
    ecrire(dossier) {
      const donnees = this.terminer();
      mkdirSync(dossier, { recursive: true });
      writeFileSync(join(dossier, symbole + '.json'), JSON.stringify(donnees, null, 2) + '\n', 'utf8');
      writeFileSync(join(dossier, symbole + '.md'), versMarkdown(donnees), 'utf8');
    },
  };
}

function bloc(texte) {
  let t = String(texte ?? '');
  if (t.length > COUPE) t = t.slice(0, COUPE) + '\n[… tronqué dans le journal …]';
  let f = '```';
  while (t.includes(f)) f += '`';
  return f + '\n' + t + '\n' + f;
}

function fmtValeurs(v) {
  const plage = v.valeur_min === v.valeur_max ? String(v.valeur_min) : (v.valeur_min ?? '…') + ' à ' + (v.valeur_max ?? '…');
  return plage + ' ' + (v.unite || '') + (v.devise ? ' ' + v.devise : '') + ' — ' + (v.annee_cible || v.horizon || 'sans date');
}

export function verdictCandidat(c) {
  if (c.decision === 'valide') return 'validé';
  if (c.decision === 'corrige') return 'corrigé : ' + fmtValeurs(c.avant || c.valeurs) + ' → ' + fmtValeurs(c.apres || c.valeurs);
  if (c.decision === 'rejete') return 'rejeté (' + c.raison + ')';
  return 'incertain / non confirmé';
}

export function versMarkdown(j) {
  const L = [];
  L.push('# Journal ' + j.symbole, '');
  L.push('Démarré le ' + j.demarre_le + ' — durée ' + j.duree_ms + ' ms', '');
  if (j.notes.length) {
    L.push('## Notes', '');
    for (const n of j.notes) L.push('- ' + n);
    L.push('');
  }
  L.push('## Documents trouvés (' + j.documents.length + ')', '');
  for (const d of j.documents) L.push('- ' + d.type + ' — ' + d.date + ' — ' + d.url + (d.erreur ? ' — ERREUR : ' + d.erreur : ''));
  L.push('', '## Candidats (' + j.candidats.length + ')', '');
  for (const c of j.candidats) {
    L.push('### ' + c.id + ' — ' + c.metrique + ' — score ' + c.score, '');
    L.push('Verdict : **' + verdictCandidat(c) + '** — élargissement jusqu’à l’étape ' + c.etape_max + ' — ' + c.duree_ms + ' ms', '');
    L.push('Extrait de l’algorithme :', bloc(c.extrait), '');
    L.push('Valeurs candidates : ' + fmtValeurs(c.valeurs), '');
    for (const e of c.etapes) {
      if (e.borne_atteinte) {
        L.push('- étape ' + e.etape + ' : fin de section atteinte, rien à ajouter');
        continue;
      }
      L.push(
        '- étape ' + e.etape + ' (avant ' + e.nb_avant + ', après ' + e.nb_apres + (e.titres ? ', titres' : '') + (e.notes ? ', notes' : '') + ') : ' +
          (LIBELLES[e.verdict] || e.verdict) + (e.raison && e.raison !== 'aucune' ? ' [' + e.raison + ']' : '') +
          (e.verification ? ' — vérification finale : ' + (e.verification.ok ? 'ok' : 'ÉCHEC ' + e.verification.manquants.join(', ')) : '') +
          (e.erreur ? ' — erreur juge : ' + e.erreur : '') + (e.note ? ' — ' + e.note : '')
      );
      L.push('', 'Contexte envoyé :', bloc(e.contexte_envoye), '');
    }
    if (c.ailleurs.length) {
      L.push('Recherche ailleurs (' + c.ailleurs.length + ' zone(s)) :', '');
      for (const a of c.ailleurs) L.push('- zone ' + a.zone + ' (score ' + a.score + ') : ' + (LIBELLES[a.verdict] || a.verdict) + (a.raison && a.raison !== 'aucune' ? ' [' + a.raison + ']' : '') + (a.verification ? ' — vérification : ' + (a.verification.ok ? 'ok' : 'ÉCHEC') : ''));
      L.push('');
    }
  }
  return L.join('\n') + '\n';
}

/** Statistiques globales sur une liste de journaux (objets .donnees). */
export function calculerStatistiques(journaux) {
  const cands = journaux.flatMap((j) => j.candidats);
  const n = cands.length;
  const compte = (d) => cands.filter((c) => c.decision === d).length;
  const insuffisants = cands.filter((c) => c.etapes.some((e) => e.verdict === 'contexte_insuffisant') || c.ailleurs.some((a) => a.verdict === 'contexte_insuffisant')).length;
  const rejetes = compte('rejete');
  const totalEtapes = cands.reduce((s, c) => s + c.etape_max, 0);
  return {
    entreprises: journaux.length,
    candidats: n,
    valides: compte('valide'),
    corriges: compte('corrige'),
    rejetes,
    incertains: compte('incertain'),
    taux_rejet: n ? rejetes / n : 0,
    candidats_contexte_insuffisant: insuffisants,
    taux_contexte_insuffisant: n ? insuffisants / n : 0,
    elargissement_moyen: n ? totalEtapes / n : 0,
  };
}

export function ecrireResume(dossier, journaux) {
  const s = calculerStatistiques(journaux);
  const pct = (x) => (x * 100).toFixed(1) + ' %';
  const L = [
    '# Résumé des extractions',
    '',
    '- Entreprises traitées : ' + s.entreprises,
    '- Candidats examinés : ' + s.candidats,
    '- Validés : ' + s.valides,
    '- Corrigés : ' + s.corriges,
    '- Rejetés : ' + s.rejetes + ' (taux de rejet ' + pct(s.taux_rejet) + ')',
    '- Incertains / non confirmés : ' + s.incertains,
    '- Candidats ayant eu au moins un « contexte insuffisant » : ' + s.candidats_contexte_insuffisant + ' (' + pct(s.taux_contexte_insuffisant) + ')',
    '- Élargissement moyen par candidat : ' + s.elargissement_moyen.toFixed(2) + ' étape(s) sur 4',
    '',
    '| Entreprise | Candidats | Validés | Corrigés | Rejetés | Incertains |',
    '|---|---|---|---|---|---|',
  ];
  for (const j of journaux) {
    const t = calculerStatistiques([j]);
    L.push('| ' + j.symbole + ' | ' + t.candidats + ' | ' + t.valides + ' | ' + t.corriges + ' | ' + t.rejetes + ' | ' + t.incertains + ' |');
  }
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'RESUME.md'), L.join('\n') + '\n', 'utf8');
  return s;
}
