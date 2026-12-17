// Journal détaillé par entreprise (journaux/<SYM>.md + .json) et résumé global (journaux/RESUME.md).

import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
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
    ecartes: [],
    exclus: [],
    exclusions: [],
    stats: null,
    notes: [],
    interruption: null,
    duree_ms: 0,
  };
  return {
    donnees: j,
    note(msg) {
      j.notes.push(masquerAdresses(msg));
    },
    /** Arrêt anticipé (ex. « délai global dépassé ») : noté et conservé pour le résumé. */
    interrompre(raison) {
      j.interruption = raison;
      j.notes.push(masquerAdresses('Traitement interrompu : ' + raison + ' (résultats et journal partiels).'));
    },
    documents(liste) {
      for (const d of liste)
        j.documents.push({
          type: d.type,
          date: d.date,
          url: d.url,
          nb_caracteres: d.texte ? d.texte.length : d.nb_caracteres || 0,
          erreur: d.erreur ? masquerAdresses(d.erreur) : null,
          prioritaire: !!d.prioritaire,
          tronque: !!d.tronque,
          plafonne: !!d.plafonne,
          nb_caracteres_convertis: d.nb_caracteres_convertis || null,
          nb_candidats: d.nb_candidats || 0,
        });
    },
    /** Candidats non envoyés au juge (pré-tri) : une ligne courte chacun, section repliée dans le .md. */
    ecartes(liste) {
      for (const e of liste) j.ecartes.push({ rang: e.rang, document: e.document, metrique: e.metrique, valeurs: e.valeurs, score: e.score, motif: e.motif || null });
    },
    /** Compteurs globaux : documents lus, candidats trouvés / envoyés au juge. */
    stats(o) {
      j.stats = { ...(j.stats || {}), ...o };
    },
    /** Marque un candidat comme remplacé par une version plus récente (dédoublonnage final). */
    remplace(idJournal, par) {
      const c = j.candidats.find((x) => x.id === idJournal);
      if (c) c.remplace_par = par;
    },
    /** Statut final d'un candidat jugé : « périmé », « incertain non publié »… (journal seulement, pas dans resultats/). */
    final(idJournal, motif) {
      const c = j.candidats.find((x) => x.id === idJournal);
      if (c) c.statut_final = motif;
    },
    /** Exclusion par règle déterministe après le juge (horizon court, marché, scénario, doublon…) : compté dans RESUME.md. */
    exclusion(idJournal, raison, detail, o = {}) {
      j.exclusions.push({ id: idJournal, raison, detail: masquerAdresses(detail || ''), metrique: o.metrique || null, extrait: o.extrait ? masquerAdresses(o.extrait) : null });
      const c = j.candidats.find((x) => x.id === idJournal);
      if (c) c.statut_final = 'exclu : ' + raison + (detail ? ' (' + masquerAdresses(detail) + ')' : '');
    },
    /** Candidats exclus avant le juge par les règles d'extraction (rémunération, marché, carnet, trimestriel). */
    exclus(liste) {
      j.exclus = liste.map((e) => ({ document: e.document, raison: e.raison, metrique: e.metrique, extrait: e.extrait }));
    },
    /** Enregistre un candidat et le résultat de sa résolution. */
    candidat(candidat, resolution, extra = {}) {
      const t0 = extra.duree_ms ?? 0;
      j.candidats.push({
        id: extra.id || candidat.id,
        rang: extra.rang ?? null,
        document: extra.document || null,
        metrique: candidat.metrique,
        extrait: candidat.extrait,
        contexte_regles: candidat.contexte_regles ? masquerAdresses(String(candidat.contexte_regles)) : null,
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
        groupe: extra.groupe > 1 ? extra.groupe : null,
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
  if (c.decision === 'echec') return 'échec du juge (' + c.raison + ')';
  if (c.decision === 'interrompu') return 'non jugé : interrompu (' + c.raison + ')';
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
  if (j.stats) {
    L.push('Documents lus : ' + j.stats.documents_lus + ' sur ' + j.documents.length + ' — candidats trouvés : ' + j.stats.candidats_trouves + ' — envoyés au juge : ' + j.stats.candidats_envoyes, '');
  }
  L.push('## Documents trouvés (tous examinés) (' + j.documents.length + ')', '');
  for (const d of j.documents)
    L.push(
      '- ' + d.type + ' — ' + d.date + ' — ' + d.url +
        (d.prioritaire ? ' — PRIORITAIRE' : '') + ' — ' + d.nb_candidats + ' candidat(s)' +
        (d.tronque ? ' — TRONQUÉ (60 premiers Mo seulement)' : '') +
        (d.plafonne ? ' — TEXTE PLAFONNÉ (' + d.nb_caracteres_convertis + ' -> ' + d.nb_caracteres + ' caractères)' : '') + (d.erreur ? ' — ERREUR : ' + d.erreur : '')
    );
  L.push('', '## Candidats (' + j.candidats.length + ')', '');
  for (const c of j.candidats) {
    L.push('### ' + c.id + ' — ' + c.metrique + ' — score ' + c.score, '');
    if (c.statut_final) L.push('> écarté : ' + c.statut_final, '');
    if (c.remplace_par) L.push('> remplacé par une version plus récente (' + c.remplace_par + ')', '');
    L.push('Verdict : **' + verdictCandidat(c) + '** — élargissement jusqu’à l’étape ' + c.etape_max + ' — ' + c.duree_ms + ' ms' + (c.groupe ? ' — jugé en groupe de ' + c.groupe : ''), '');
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
  if (j.ecartes && j.ecartes.length) {
    L.push('<details>', '<summary>Candidats écartés au pré-tri (' + j.ecartes.length + ')</summary>', '');
    for (const e of j.ecartes)
      L.push('- ' + (e.motif || 'écarté au pré-tri') + ' (rang ' + e.rang + ') — ' + e.metrique + ' ' + fmtValeurs(e.valeurs) + ' — score ' + e.score);
    L.push('', '</details>', '');
  }
  if (j.exclus && j.exclus.length) {
    L.push('<details>', '<summary>Candidats exclus avant le juge : hors sujet (' + j.exclus.length + ')</summary>', '');
    for (const e of j.exclus) L.push('- [' + e.raison + '] ' + e.metrique + ' — ' + String(e.extrait || '').replace(/[\r\n`]+/g, ' ').slice(0, 200));
    L.push('', '</details>', '');
  }
  return L.join('\n') + '\n';
}

/** Statistiques globales sur une liste de journaux (objets .donnees). */
// Libellés communs aux exclusions avant le juge (codes de l'extracteur) et après (règles déterministes).
const LIBELLE_EXCLUSION = { remuneration: 'rémunération', marche: 'marché', carnet: 'carnet de commandes', trimestriel: 'trimestriel' };

/** Décompte des exclusions par raison, tous journaux confondus : {raison: nombre}, trié par nombre décroissant. */
export function compterExclusions(journaux) {
  const n = {};
  for (const j of journaux) for (const e of [...(j.exclus || []), ...(j.exclusions || [])]) {
    const r = LIBELLE_EXCLUSION[e.raison] || e.raison || 'autre';
    n[r] = (n[r] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
}

export function calculerStatistiques(journaux) {
  const cands = journaux.flatMap((j) => j.candidats);
  const n = cands.length;
  const compte = (d) => cands.filter((c) => c.decision === d).length;
  const insuffisants = cands.filter((c) => c.etapes.some((e) => e.verdict === 'contexte_insuffisant') || c.ailleurs.some((a) => a.verdict === 'contexte_insuffisant')).length;
  const rejetes = compte('rejete');
  const totalEtapes = cands.reduce((s, c) => s + c.etape_max, 0);
  const somme = (cle, repli) => journaux.reduce((t, j) => t + (j.stats && j.stats[cle] !== undefined ? j.stats[cle] : repli(j)), 0);
  return {
    documents_lus: somme('documents_lus', (j) => j.documents.filter((d) => d.nb_caracteres > 0).length),
    candidats_trouves: somme('candidats_trouves', (j) => j.candidats.length),
    candidats_envoyes: somme('candidats_envoyes', (j) => j.candidats.length),
    entreprises: journaux.length,
    candidats: n,
    valides: compte('valide'),
    corriges: compte('corrige'),
    rejetes,
    incertains: compte('incertain'),
    echecs: compte('echec'),
    interrompus: compte('interrompu'),
    entreprises_interrompues: journaux.filter((j) => j.interruption).length,
    taux_rejet: n ? rejetes / n : 0,
    candidats_contexte_insuffisant: insuffisants,
    taux_contexte_insuffisant: n ? insuffisants / n : 0,
    elargissement_moyen: n ? totalEtapes / n : 0,
    exclusions: compterExclusions(journaux),
  };
}

/** Lit tous les journaux JSON (<SYM>.json) d'un dossier, triés par symbole ; ignore les fichiers non journaux. */
export function lireJournaux(dossier) {
  const journaux = [];
  for (const f of readdirSync(dossier).filter((x) => x.endsWith('.json')).sort()) {
    let j;
    try {
      j = JSON.parse(readFileSync(join(dossier, f), 'utf8'));
    } catch {
      continue;
    }
    if (j && typeof j.symbole === 'string' && Array.isArray(j.candidats) && Array.isArray(j.documents)) journaux.push(j);
  }
  return journaux.sort((a, b) => (a.symbole < b.symbole ? -1 : a.symbole > b.symbole ? 1 : 0));
}

export function ecrireResume(dossier, journaux) {
  const s = calculerStatistiques(journaux);
  const pct = (x) => (x * 100).toFixed(1) + ' %';
  const L = [
    '# Résumé des extractions',
    '',
    '- Entreprises traitées : ' + s.entreprises,
    '- Documents lus : ' + s.documents_lus,
    '- Candidats trouvés : ' + s.candidats_trouves + ' — envoyés au juge : ' + s.candidats_envoyes,
    '- Candidats examinés : ' + s.candidats,
    '- Validés : ' + s.valides,
    '- Corrigés : ' + s.corriges,
    '- Rejetés : ' + s.rejetes + ' (taux de rejet ' + pct(s.taux_rejet) + ')',
    '- Incertains / non confirmés : ' + s.incertains,
    '- Candidats ayant eu au moins un « contexte insuffisant » : ' + s.candidats_contexte_insuffisant + ' (' + pct(s.taux_contexte_insuffisant) + ')',
    '- Échecs du juge (délai) : ' + s.echecs + ' — non jugés (interrompus) : ' + s.interrompus + ' — entreprises interrompues : ' + s.entreprises_interrompues,
    '- Élargissement moyen par candidat : ' + s.elargissement_moyen.toFixed(2) + ' étape(s) sur 4',
    '',
    '| Entreprise | Candidats | Validés | Corrigés | Rejetés | Incertains |',
    '|---|---|---|---|---|---|',
  ];
  for (const j of journaux) {
    const t = calculerStatistiques([j]);
    L.push('| ' + j.symbole + ' | ' + t.candidats + ' | ' + t.valides + ' | ' + t.corriges + ' | ' + t.rejetes + ' | ' + t.incertains + ' |');
  }
  const total = Object.values(s.exclusions).reduce((a, b) => a + b, 0);
  L.push('', '## Exclusions par raison (règles déterministes, sans IA)', '', '| Raison | Nombre |', '|---|---|');
  for (const [r, c] of Object.entries(s.exclusions)) L.push('| ' + r + ' | ' + c + ' |');
  L.push('| **Total** | **' + total + '** |', '');
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'RESUME.md'), L.join('\n') + '\n', 'utf8');
  return s;
}
