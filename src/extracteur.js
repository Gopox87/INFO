// Extracteur à règles (B).
// Contrainte : compatible Node 18 SANS ICU (copié dans une app Android).
// Aucune dépendance autre que ./nombres.js (lui-même sans dépendance).

import { extraireValeurs } from './nombres.js';

const L = 'A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF';
const re = (src, flags = 'i') => new RegExp(src.replace(/\{L\}/g, L), flags);

export const SEUIL_CANDIDAT = 5;

// Ordre = spécificité décroissante (un mot-clé déjà couvert par un motif plus
// spécifique n'est pas compté deux fois).
const METRIQUES = [
  ['marge_brute', re("gross\\s+(?:profit\\s+)?margins?|marges?\\s+brutes?|Bruttomarge|margen\\s+bruto")],
  ['marge_ebitda', re("EBITDA[\\s-]*(?:margins?|marges?|Marge|margen)|(?:margins?|marges?|Marge)\\s+(?:d['’]\\s*)?EBITDA")],
  [
    'marge_operationnelle',
    re(
      "(?:operating|EBIT|operational)\\s*(?:profit\\s+)?margins?|EBIT[\\s-]*(?:marges?|Marge)|marges?\\s+(?:op[ée]rationnelles?|d['’]exploitation|d['’]EBIT)|Betriebsmarge|margen\\s+(?:operativo|operacional|de\\s+explotaci[oó]n)"
    ),
  ],
  ['marge_nette', re("net\\s+margins?|marges?\\s+nettes?|Nettomarge|margen\\s+neto")],
  ['marge', re("(?<![{L}])(?:margins?|marges?|Marge|m[aá]rgenes|margen)(?![{L}])")],
  ['ebitda', re("(?<![{L}])EBITDA(?![{L}])")],
  ['ebit', re("(?<![{L}])EBIT(?![{L}])")],
  [
    'bpa',
    re(
      "(?<![{L}])EPS(?![{L}])|earnings\\s+per\\s+share|(?<![{L}])BPA(?![{L}])|b[ée]n[ée]fices?\\s+par\\s+action|Ergebnis\\s+je\\s+Aktie|Gewinn\\s+je\\s+Aktie|beneficio\\s+por\\s+acci[oó]n"
    ),
  ],
  ['fcf', re("free\\s+cash[\\s-]*flow|(?<![{L}])FCF(?![{L}])|cash[\\s-]*flow\\s+libre|freier\\s+Cashflow|Free\\s+Cashflow|flujo\\s+de\\s+caja\\s+libre")],
  ['roic', re("(?<![{L}])ROIC(?![{L}])|return\\s+on\\s+invested\\s+capital|rentabilit[ée]\\s+du\\s+capital\\s+investi")],
  [
    'cagr',
    re(
      "(?<![{L}])(?:CAGR|TCAC)(?![{L}])|compound(?:ed)?\\s+annual\\s+growth|taux\\s+de\\s+croissance\\s+annuel|croissance\\s+annuelle\\s+moyenne|durchschnittliche[sn]?\\s+j[äa]hrliche[sn]?\\s+Wachstum"
    ),
  ],
  ['resultat_net', re("net\\s+income|net\\s+profit|net\\s+earnings|r[ée]sultat\\s+net|Nettoergebnis|Konzernergebnis|beneficio\\s+neto|resultado\\s+neto")],
  [
    'chiffre_affaires',
    re(
      "(?<![{L}])(?:revenues?|net\\s+sales|sales|turnover)(?![{L}])|chiffre\\s+d['’]affaires|Umsatz|Ums[äa]tze|Erl[öo]se|ingresos|(?<![{L}])ventas|cifra\\s+de\\s+negocios?|facturaci[oó]n"
    ),
  ],
  ['croissance', re("(?<![{L}])(?:growth|croissance|Wachstum|crecimiento)(?![{L}])")],
];

const RE_CIBLE = re(
  "(?<![{L}])(?:targets?|targeted|ambitions?|objectives?|goals?|aims?|aspires?|aspirations?|expects?|expected|guidance|outlook|commit(?:s|ted|ment)?|plans?\\s+to|vision|objectifs?|vise|viser|ambitionne|Ziele?|strebt|anvisiert|Zielsetzung|objetivos?|meta)(?![{L}])"
);
const RE_HISTO = re(
  "(?<![{L}])(?:was|were|reached|achieved|increased|decreased|grew|rose|fell|declined|reported|compared\\s+(?:to|with)|versus|vs\\.?|a\\s+atteint|a\\s+progress[ée]|s['’]est\\s+[ée]lev[ée]|erreichte|stieg|lag\\s+bei|alcanz[oó]|creci[oó])(?![{L}])"
);
const RE_HORIZON = re(
  "d['’]ici|(?<![{L}])mid[\\s-]?term|medium[\\s-]?term|long[\\s-]?term|moyen\\s+terme|long\\s+terme|mittelfristig|langfristig|a\\s+medio\\s+plazo|a\\s+largo\\s+plazo|(?:within|over|in)\\s+(?:the\\s+)?(?:next|coming)?\\s*\\d+\\s*(?:[-–]\\s*\\d+\\s*)?(?:years|ans|Jahren?|a[ñn]os)|\\d+\\s*(?:[-–]|to|à|bis)\\s*\\d+\\s*(?:years|ans|Jahre|a[ñn]os)|(?<![{L}])horizon(?![{L}])|(?<![{L}])bis\\s+(?:zum\\s+)?(?:Ende\\s+)?20\\d\\d"
);
const RE_ANNEE = /(?<![\d.,€$£])(?:20[2-9]\d|2100)(?!\d)/g;
const RE_ANNEE_FY = /(?<![A-Za-z\d])(?:FY|GJ|AF)\s?'?(\d{2})(?!\d)/gi;

// ------------------------------------------------------------ hors sujet (exclu AVANT le juge)
// Rémunération des dirigeants, marchés/industries, carnet de commandes, prévisions trimestrielles.
const RE_REMUNERATION = re(
  "(?<![{L}])(?:incentives?|compensation|payouts?|awards?|awarded|vesting|vested|vests|LTIPs?|PSUs?|RSUs?|change[\\s-]+(?:of|in)[\\s-]+control|bonus(?:es)?|remun[ée]ration|R[ée]mun[ée]ration|Verg[üu]tung)(?![{L}])|%\\s+of\\s+target|percent\\s+of\\s+target|performance[\\s-]+shares?"
);
const RE_MARCHE = re(
  "(?<![{L}])(?:markets?|industry|industries|sector|TAM|SAM|SOM|total\\s+addressable|serviceable\\s+(?:addressable|available)|addressable|estimated\\s+pharmaceutical\\s+sales|pharmaceutical\\s+sales|semiconductor\\s+industry|march[ée]s?|Markt)(?![{L}])"
);
const RE_CAPITAL_MARKETS = re("capital\\s+markets?(?:\\s+day)?|marchés\\s+de\\s+capitaux|stock\\s+markets?|financial\\s+markets?", 'gi');
// Sujet = l'entreprise elle-même : le chiffre est alors le sien, pas celui du marché.
const RE_SUJET_ENTREPRISE = re("(?<![{L}])(?:we|our|ours|us|the\\s+company|the\\s+group|company['’]s|group['’]s|notre|nos|nous|le\\s+groupe|la\\s+soci[ée]t[ée]|wir|unser(?:e|en)?)(?![{L}])");
const RE_CARNET = re(
  "(?<![{L}])(?:backlog|order\\s+book|order\\s+backlog|orders\\s+backlog|remaining\\s+performance\\s+obligations?|RPO|carnet\\s+de\\s+commandes|Auftragsbestand|cartera\\s+de\\s+pedidos)(?![{L}])"
);
const RE_TRIMESTRIEL = re(
  "(?<![{L}\\d])(?:Q[1-4]|[1-4]Q|(?:first|second|third|fourth|next|current|coming|last|previous)\\s+quarter|quarterly|quarters?|trimestr(?:e|es|iel|ielle|ielles)|Quartal|Quartals|quartal|trimestre)(?![{L}])"
);

/**
 * Raison d'exclusion d'un candidat selon la phrase (et le titre de section) : 'remuneration' | 'marche' | 'carnet' |
 * 'trimestriel' | null. Sert à écarter ces candidats AVANT le juge (et de raison de rejet si le juge en reçoit quand même).
 */
export function raisonExclusion(phrase, titre = '') {
  const p = String(phrase || '');
  const t = String(titre || '');
  if (RE_REMUNERATION.test(p) || RE_REMUNERATION.test(t)) return 'remuneration';
  if (RE_CARNET.test(p)) return 'carnet';
  if (RE_TRIMESTRIEL.test(p)) return 'trimestriel';
  const sansCM = p.replace(RE_CAPITAL_MARKETS, ' ');
  if (RE_MARCHE.test(sansCM) && !RE_SUJET_ENTREPRISE.test(sansCM)) return 'marche';
  return null;
}

const ABREV = /^(?:approx|ca|c|Mrd|Mio|Mill|Md|Mds|bn|mn|vs|no|nr|inc|corp|ltd|co|etc|fig|pp?|St|Dr|Mr|Ms|Mrs|U\.S|U\.K|e\.g|i\.e)$/i;

/** Découpe un texte en phrases, retourne des intervalles [debut, fin) relatifs au texte. */
export function decouperPhrases(texte) {
  const coupures = [];
  const rg = /[.!?;]+(?=\s+["“(]?[A-Z\u00C0-\u00DE0-9€$£])/g;
  let m;
  while ((m = rg.exec(texte))) {
    const avant = texte.slice(0, m.index);
    const mot = (avant.match(/(\S+)$/) || [, ''])[1];
    if (ABREV.test(mot) || /^[A-Z]$/.test(mot)) continue;
    coupures.push(m.index + m[0].length);
  }
  const out = [];
  let d = 0;
  for (const c of coupures) {
    out.push([d, c]);
    d = c;
  }
  out.push([d, texte.length]);
  return out;
}

function estLigneTableau(ligne) {
  if (/\|/.test(ligne) && ligne.split('|').filter((c) => c.trim()).length >= 2) return true;
  if (/\t/.test(ligne) && ligne.split('\t').filter((c) => c.trim()).length >= 2) return true;
  const cols = ligne.trim().split(/ {2,}/).filter((c) => c.trim());
  return cols.length >= 3 && /\d/.test(ligne) && ligne.length < 200;
}

function decouperCellules(ligne) {
  let cells;
  if (/\|/.test(ligne)) cells = ligne.split('|');
  else if (/\t/.test(ligne)) cells = ligne.split('\t');
  else cells = ligne.trim().split(/ {2,}/);
  return cells.map((c) => c.trim()).filter((c) => c !== '');
}

function detecterTitre(ligne, suivantExiste) {
  const t = ligne.trim();
  const md = t.match(/^(#{1,6})\s+(.+)$/);
  if (md) return { niveau: md[1].length, texte: md[2].trim() };
  if (t.length === 0 || t.length > 90) return null;
  if (/[.;,:]$/.test(t)) return null;
  if (/^\d{1,4}$/.test(t)) return null;
  const mots = t.split(/\s+/);
  if (mots.length > 10) return null;
  if (extraireValeurs(t).length > 0) return null;
  const num = t.match(/^((?:\d+\.)+\d*|\d+[.)]|[IVX]+[.)])\s+\S/);
  if (num) return { niveau: Math.min(4, (num[1].match(/\d+/g) || [1]).length), texte: t };
  const lettres = t.replace(/[^A-Za-z\u00C0-\u00FF]/g, '');
  if (lettres.length >= 4 && lettres === lettres.toUpperCase() && suivantExiste) return { niveau: 1, texte: t };
  return null;
}

/**
 * Découpe un texte en blocs : titres, paragraphes, lignes de tableau.
 * Chaque bloc : {idx, type, texte, debut, fin, niveau?, section, tableau, ligne, cellules?}
 */
export function decouperBlocs(texte) {
  const src = String(texte).replace(/\r\n?/g, '\n');
  const blocs = [];
  const push = (b) => {
    b.idx = blocs.length;
    blocs.push(b);
  };
  const rgSep = /\n[ \t]*\n+/g;
  const chunks = [];
  let d = 0;
  let m;
  while ((m = rgSep.exec(src))) {
    chunks.push([d, m.index]);
    d = m.index + m[0].length;
  }
  chunks.push([d, src.length]);

  let tableauId = 0;
  for (let ci = 0; ci < chunks.length; ci++) {
    const [cd, cf] = chunks[ci];
    const chunk = src.slice(cd, cf);
    if (!chunk.trim()) continue;
    // lignes avec offsets
    const lignes = [];
    let off = cd;
    for (const l of chunk.split('\n')) {
      lignes.push({ t: l, debut: off, fin: off + l.length });
      off += l.length + 1;
    }
    let para = null;
    let tabLigne = 0;
    let dansTab = false;
    const fermerPara = () => {
      if (para) {
        const t = para.parts.join(' ').replace(/\s+/g, ' ').trim();
        if (t) push({ type: 'paragraphe', texte: t, debut: para.debut, fin: para.fin });
        para = null;
      }
    };
    for (const l of lignes) {
      if (!l.t.trim()) continue;
      if (estLigneTableau(l.t) && !/^#{1,6}\s/.test(l.t)) {
        fermerPara();
        if (!dansTab) {
          tableauId++;
          tabLigne = 0;
          dansTab = true;
        }
        const cellules = decouperCellules(l.t);
        // ligne de séparation markdown |---|---|
        if (cellules.every((c) => /^:?-{2,}:?$/.test(c))) continue;
        push({
          type: 'ligne_tableau',
          texte: cellules.join(' | '),
          cellules,
          debut: l.debut,
          fin: l.fin,
          tableau: tableauId,
          ligne: tabLigne++,
        });
        continue;
      }
      dansTab = false;
      const suivant = ci < chunks.length - 1;
      if (lignes.length === 1 || /^#{1,6}\s/.test(l.t)) {
        const tit = detecterTitre(l.t, suivant);
        if (tit) {
          fermerPara();
          push({ type: 'titre', texte: tit.texte, niveau: tit.niveau, debut: l.debut, fin: l.fin });
          continue;
        }
      }
      if (!para) para = { parts: [], debut: l.debut, fin: l.fin };
      para.parts.push(l.t.trim());
      para.fin = l.fin;
    }
    fermerPara();
  }
  // Section de chaque bloc = dernier titre rencontré (-1 si aucun).
  let section = -1;
  for (const b of blocs) {
    b.section = section;
    if (b.type === 'titre') {
      section = b.idx;
      b.section = b.idx;
    }
  }
  return blocs;
}

function trouverMotsCles(texte) {
  const trouves = [];
  const pris = [];
  for (const [metrique, rx] of METRIQUES) {
    const g = new RegExp(rx.source, 'gi');
    let m;
    while ((m = g.exec(texte))) {
      const d = m.index;
      const f = d + m[0].length;
      if (m[0].length === 0) {
        g.lastIndex++;
        continue;
      }
      if (pris.some(([a, b]) => d < b && f > a)) continue;
      pris.push([d, f]);
      trouves.push({ metrique, debut: d, fin: f });
    }
  }
  return trouves;
}

// Un mot-clé qui SUIT la valeur compte moins (+15) ; s'il est séparé de la valeur par une virgule,
// « with », « and »… c'est une autre proposition (« …between €44bn and €45bn, with a gross margin… »),
// il compte encore moins (+30) : la métrique qui précède l'emporte.
const RE_SEPARATEUR = /[,;:]|(?<![A-Za-z])(?:with|and|while|whereas|but|et|und|avec|mit)(?![A-Za-z])/i;

function metriquePlusProche(motsCles, debutVal, finVal, phrase = '') {
  let meilleur = null;
  let dmin = Infinity;
  for (const k of motsCles) {
    let dist;
    if (k.fin <= debutVal) dist = debutVal - k.fin;
    else {
      dist = k.debut - finVal + 15;
      if (RE_SEPARATEUR.test(phrase.slice(finVal, k.debut))) dist += 30;
    }
    if (dist < dmin) {
      dmin = dist;
      meilleur = k;
    }
  }
  return meilleur;
}

function anneesDe(texte) {
  const out = [];
  for (const m of texte.matchAll(RE_ANNEE)) out.push({ annee: Number(m[0]), pos: m.index });
  for (const m of texte.matchAll(RE_ANNEE_FY)) out.push({ annee: 2000 + Number(m[1]), pos: m.index });
  return out;
}

function anneeDuDocument(opts) {
  if (opts.anneeDocument) return Number(opts.anneeDocument);
  if (opts.dateDocument && /^\d{4}/.test(opts.dateDocument)) return Number(opts.dateDocument.slice(0, 4));
  return null;
}

function tronquer(s, n = 400) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
}

// Année « cible » : introduite par by/in/until/through/d'ici/en/bis… ; une année précédée de from/since/beyond/after/vs
// (point de départ ou de comparaison) n'est une cible qu'à défaut d'autre.
const RE_AVANT_CIBLE = /(?:\b(?:by|in|until|till|through|thru|for|to|than|d['’]ici|en|pour|jusqu['’]?(?:en|à|au)|bis|zum)|FY|GJ)\s*(?:the\s+(?:end\s+of|year)\s+)?['’]?$/i;
const RE_AVANT_REPERE = /(?:\b(?:from|since|beyond|after|vs\.?|versus|compared\s+(?:to|with)|depuis|apr[èe]s|au-del[àa]\s+de|ab|seit)|[-–]\s*)\s*$/i;

/** Choisit l'année cible parmi des années futures d'une phrase : cible explicite d'abord, puis la plus proche de la valeur. */
function choisirAnnee(futures, phrase, posVal) {
  const proche = (liste) => liste.reduce((x, y) => (Math.abs(x.pos - posVal) <= Math.abs(y.pos - posVal) ? x : y));
  const avant = (a) => phrase.slice(Math.max(0, a.pos - 24), a.pos);
  const explicites = futures.filter((a) => RE_AVANT_CIBLE.test(avant(a)) && !RE_AVANT_REPERE.test(avant(a)));
  if (explicites.length) return proche(explicites);
  const neutres = futures.filter((a) => !RE_AVANT_REPERE.test(avant(a)));
  return proche(neutres.length ? neutres : futures);
}

function noter({ phrase, v, posVal, finVal, anneeDoc, titreSection, enTableau, entetesTexte, voisines = [] }) {
  const detail = [];
  let score = 0;
  const mots = trouverMotsCles(phrase);
  const kw = metriquePlusProche(mots, posVal, finVal, phrase);
  let metrique = kw ? kw.metrique : null;
  if (kw) {
    score += 3;
    detail.push('mot-clé métrique dans la phrase +3');
  } else {
    const kt = trouverMotsCles(entetesTexte + ' ' + (titreSection || ''));
    if (kt.length) {
      metrique = kt[0].metrique;
      score += 1;
      detail.push('mot-clé métrique dans en-tête/titre +1');
    }
  }
  if (!metrique) return null;

  const minAn = anneeDoc || 2020;
  const annees = anneesDe(phrase);
  let anneeCible = null;
  let horizon = null;
  // année la plus proche de la valeur
  let proche = null;
  let dmin = Infinity;
  for (const a of annees) {
    const dist = Math.abs(a.pos - posVal);
    if (dist < dmin) {
      dmin = dist;
      proche = a;
    }
  }
  const futures = annees.filter((a) => a.annee >= minAn);
  // Ordre de préférence pour l'année : même phrase, puis même paragraphe (phrases voisines), puis titre de section.
  let voisine = null;
  if (!futures.length) {
    for (const vo of voisines) {
      const af = anneesDe(vo).filter((a) => a.annee >= minAn);
      if (af.length) {
        voisine = choisirAnnee(af, vo, 0);
        break;
      }
    }
  }
  if (!futures.length && voisine) {
    anneeCible = voisine.annee;
    score += 2.5;
    detail.push('année cible dans le même paragraphe +2.5');
    if (anneeDoc && voisine.annee >= anneeDoc + 2) {
      score += 1;
      detail.push('horizon >= 2 ans +1');
    }
  } else if (futures.length) {
    const f = choisirAnnee(futures, phrase, posVal);
    anneeCible = f.annee;
    if (anneeDoc && f.annee === anneeDoc) {
      score += 1;
      detail.push('année cible = année du document +1');
    } else {
      score += 3;
      detail.push('année cible >= année du document +3');
    }
    if (anneeDoc && f.annee >= anneeDoc + 2) {
      score += 1;
      detail.push('horizon >= 2 ans +1');
    }
  } else {
    const mh = phrase.match(RE_HORIZON);
    if (mh) {
      horizon = mh[0].trim();
      score += 2;
      detail.push('expression d’horizon +2');
    }
  }
  if (!anneeCible && !horizon) {
    const tAn = anneesDe(titreSection || '').filter((a) => a.annee >= minAn);
    const th = (titreSection || '').match(RE_HORIZON);
    if (tAn.length) {
      anneeCible = tAn[tAn.length - 1].annee;
      score += 2;
      detail.push('année cible dans le titre de section +2');
    } else if (th) {
      horizon = th[0].trim();
      score += 1.5;
      detail.push('horizon dans le titre de section +1.5');
    }
  }
  if (!anneeCible && !horizon && proche && proche.annee < minAn) {
    score -= 3;
    detail.push('année passée -3');
  }
  const cible = RE_CIBLE.test(phrase);
  if (cible) {
    score += 2;
    detail.push('vocabulaire d’objectif +2');
  } else if (titreSection && RE_CIBLE.test(titreSection)) {
    score += 1;
    detail.push('vocabulaire d’objectif dans le titre +1');
  }
  if (RE_HISTO.test(phrase)) {
    const p = cible ? 0.5 : 2;
    score -= p;
    detail.push('vocabulaire historique -' + p);
  }
  if (enTableau && annees.length) {
    score += 0.5;
    detail.push('tableau avec année +0.5');
  }
  return { score, metrique, anneeCible, horizon, detail };
}

/**
 * Extrait les candidats-objectifs d'un document.
 * opts : {dateDocument:'AAAA-MM-JJ', anneeDocument?, typeDocument?, seuil?}
 * Retourne {blocs, candidats} ; candidats triés par score décroissant.
 */
export function extraire(texte, opts = {}) {
  const blocs = decouperBlocs(texte);
  const anneeDoc = anneeDuDocument(opts);
  const seuil = opts.seuil ?? SEUIL_CANDIDAT;
  const candidats = [];
  const exclus = [];

  const titreDe = (b) => (b.section >= 0 && blocs[b.section] ? blocs[b.section].texte : '');

  const ajouter = (b, v, extraitBrut, note, entetes, phraseExcl) => {
    if (!note || note.score < seuil) return;
    // Hors sujet (rémunération, marché, carnet de commandes, trimestriel) : jamais transmis au juge.
    const raisonExcl = raisonExclusion(phraseExcl, titreDe(b));
    if (raisonExcl) {
      exclus.push({ raison: raisonExcl, metrique: note.metrique, extrait: tronquer(extraitBrut), bloc: b.idx });
      return;
    }
    const avant = [];
    const apres = [];
    for (let i = b.idx - 1; i >= 0 && avant.length < 1; i--) if (blocs[i].type !== 'titre') avant.unshift(blocs[i].texte);
    for (let i = b.idx + 1; i < blocs.length && apres.length < 1; i++) if (blocs[i].type !== 'titre') apres.push(blocs[i].texte);
    candidats.push({
      metrique: note.metrique,
      valeur_min: v.min,
      valeur_max: v.max,
      unite: v.unite,
      devise: v.devise,
      operateur: v.operateur,
      approx: v.approx,
      annee_cible: note.anneeCible,
      horizon: note.horizon,
      extrait: tronquer(extraitBrut),
      position: { bloc: b.idx, debut: b.debut, fin: b.fin },
      score: Math.round(note.score * 10) / 10,
      details_score: note.detail,
      contexte: {
        titre_section: titreDe(b),
        avant,
        apres,
        en_tetes: entetes,
        date_document: opts.dateDocument || null,
      },
    });
  };

  // En-tête de chaque tableau = première ligne du tableau.
  const entetesTab = new Map();
  for (const b of blocs) if (b.type === 'ligne_tableau' && b.ligne === 0) entetesTab.set(b.tableau, b);

  for (const b of blocs) {
    if (b.type === 'titre') continue;
    if (b.type === 'paragraphe') {
      const phrases = decouperPhrases(b.texte);
      const vals = extraireValeurs(b.texte);
      for (const v of vals) {
        const ph = phrases.find(([d, f]) => v.debut >= d && v.debut < f) || [0, b.texte.length];
        const phrase = b.texte.slice(ph[0], ph[1]);
        const idxPh = phrases.indexOf(ph);
        const voisines = [];
        for (let k = 1; k < phrases.length; k++) {
          for (const j of [idxPh + k, idxPh - k]) if (j >= 0 && j < phrases.length) voisines.push(b.texte.slice(phrases[j][0], phrases[j][1]));
        }
        const note = noter({
          phrase,
          voisines,
          v,
          posVal: v.debut - ph[0],
          finVal: v.fin - ph[0],
          anneeDoc,
          titreSection: titreDe(b),
          enTableau: false,
          entetesTexte: '',
        });
        ajouter(b, v, phrase, note, [], phrase);
      }
    } else {
      const entete = entetesTab.get(b.tableau);
      const enteteCells = entete && entete.idx !== b.idx ? entete.cellules : [];
      const etiquette = b.cellules[0] || '';
      for (let i = 0; i < b.cellules.length; i++) {
        const cell = b.cellules[i];
        const vals = extraireValeurs(cell);
        if (!vals.length) continue;
        // une cellule seule, ou étiquette + cellule : le tout dans la "phrase"
        const phrase = i === 0 ? cell : (enteteCells[i] ? enteteCells[i] + ' ' : '') + etiquette + ' ' + cell;
        for (const v of vals) {
          const posVal = phrase.length - cell.length + v.debut;
          const note = noter({
            phrase,
            v,
            posVal,
            finVal: phrase.length - cell.length + v.fin,
            anneeDoc,
            titreSection: titreDe(b),
            enTableau: true,
            entetesTexte: enteteCells.join(' '),
          });
          const extrait = (enteteCells.length ? enteteCells.join(' | ') + ' // ' : '') + b.texte;
          ajouter(b, v, extrait, note, enteteCells, phrase + ' ' + enteteCells.join(' '));
        }
      }
    }
  }
  // dédoublonnage : même métrique + mêmes valeurs + même année/horizon, on garde le meilleur score
  const meilleurs = new Map();
  for (const c of candidats) {
    const cle = [c.metrique, c.valeur_min, c.valeur_max, c.unite, c.annee_cible, c.horizon].join('|');
    const e = meilleurs.get(cle);
    if (!e || c.score > e.score) meilleurs.set(cle, c);
  }
  const res = [...meilleurs.values()].sort((a, b) => b.score - a.score || a.position.bloc - b.position.bloc);
  res.forEach((c, i) => (c.id = 'c' + (i + 1)));
  return { blocs, candidats: res, exclus };
}
