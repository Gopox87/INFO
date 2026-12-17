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
  // Rendement des fonds propres (ROE, ROTE, RoCET1), ratio coûts/revenus, FCF par action, distributions, réduction de coûts, capex.
  ['roe', re("(?<![{L}])(?:ROTE|ROCET\\s?1|ROE|ROTCE)(?![{L}])|return\\s+on\\s+(?:average\\s+|allocated\\s+)?(?:tangible\\s+|common\\s+|total\\s+|shareholders['’]?\\s+)*equity|return\\s+on\\s+(?:tangible\\s+)?CET\\s?1(?:\\s+capital)?|rentabilit[ée]\\s+des\\s+capitaux\\s+propres|Eigenkapitalrendite")],
  // Levier financier : dette nette / EBITDA, ratio de levier, gearing (multiple « 2.5x » ou %). Avant « ebitda » (le mot y est compris).
  ['levier', re("net\\s+debt\\s*(?:/|to|-to-)\\s*(?:adjusted\\s+)?EBITDA(?:\\s+(?:ratio|multiple|leverage))?|(?:debt|leverage)[\\s-]*to[\\s-]*EBITDA|(?<![{L}])(?:(?:adjusted\\s+|net\\s+|financial\\s+)?leverage\\s+ratio|(?<!operating\\s)(?<!operational\\s)leverage|gearing)(?![{L}])|ratio\\s+d['’]endettement|Verschuldungsgrad")],
  ['ratio_cout_revenu', re("cost[\\s/-]*(?:to[\\s/-]*)?income(?:\\s+ratio)?|cost[\\s/-]*(?:to[\\s/-]*)?revenues?\\s+ratio|efficiency\\s+ratio|coefficient\\s+d['’]exploitation|Aufwand[\\s/-]*Ertrags?[\\s-]*(?:Verh[äa]ltnis|Quote)")],
  ['fcf_par_action', re("(?:free\\s+cash[\\s-]*flow|FCF)(?:\\s+growth)?\\s+per[\\s-]*share|FCF\\s*/\\s*share|cash[\\s-]*flow\\s+(?:growth\\s+)?per\\s+share")],
  ['distributions', re("(?:shareholder|total|cash)\\s+distributions?|distributions?\\s+(?:to|for)\\s+(?:our\\s+)?(?:share|stock)holders|(?:dividend\\s+)?payout\\s+ratio|(?:cash\\s+|capital\\s+)?returns?\\s+to\\s+(?:share|stock)holders|(?:share|stock)holder\\s+returns?")],
  [
    'reduction_couts',
    re(
      "(?:structural\\s+|gross\\s+|net\\s+)?(?:costs?|expenses?)\\s+(?:reductions?|savings?|cuts?|efficienc(?:y|ies))|(?:cost|efficiency|productivity)\\s+savings?|(?:cumulative|annual|annualized|annualised|run[\\s-]rate|incremental)\\s+(?:cost\\s+|gross\\s+)?savings|reduc(?:e|ing)\\s+(?:structural\\s+|operating\\s+)?costs|r[ée]duction\\s+des\\s+co[uû]ts|[ée]conomies\\s+de\\s+co[uû]ts|Kosteneinsparungen"
    ),
  ],
  ['capex', re("capital\\s+expenditures?|capital\\s+spending|(?<![{L}])capex(?![{L}])|d[ée]penses\\s+d['’]investissement|Investitionsausgaben")],
  ['marge_brute', re("gross\\s+(?:profit\\s+)?margins?|marges?\\s+brutes?|Bruttomarge|margen\\s+bruto")],
  ['marge_ebitda', re("EBITDA[\\s-]*(?:margins?|marges?|Marge|margen)|(?:margins?|marges?|Marge)\\s+(?:d['’]\\s*)?EBITDA")],
  [
    'marge_operationnelle',
    re(
      "(?:operating|EBITA?|operational)\\s*(?:profit\\s+)?margins?|EBITA?[\\s-]*(?:marges?|Marge)|marges?\\s+(?:op[ée]rationnelles?|d['’]exploitation|d['’]EBIT)|Betriebsmarge|margen\\s+(?:operativo|operacional|de\\s+explotaci[oó]n)"
    ),
  ],
  ['marge_nette', re("net\\s+margins?|marges?\\s+nettes?|Nettomarge|margen\\s+neto")],
  ['marge', re("(?<![{L}])(?:margins?|marges?|Marge|m[aá]rgenes|margen)(?![{L}])")],
  ['ebitda', re("(?<![{L}])EBITDA(?![{L}])")],
  ['ebit', re("(?<![{L}])EBITA?(?![{L}])|(?<![{L}])operating\\s+(?:profit|income|result)(?![{L}])")],
  [
    'bpa',
    re(
      "(?<![{L}])EPS(?![{L}])|earnings\\s+per\\s+share|(?<![{L}])BPA(?![{L}])|b[ée]n[ée]fices?\\s+par\\s+action|Ergebnis\\s+je\\s+Aktie|Gewinn\\s+je\\s+Aktie|beneficio\\s+por\\s+acci[oó]n"
    ),
  ],
  // « we expect to generate around $8 billion of cash over 3 years » : trésorerie générée = flux de trésorerie disponible cumulé.
  ['fcf', re("(?<![{L}])generat(?:e|es|ed|ing)(?![{L}])(?=[^.;]{0,60}?\\d[^.;]{0,30}?\\s+of\\s+(?:free\\s+|operating\\s+)?cash(?![\\s-]*(?:costs?|outflows?|charges?|returns?)))|free\\s+cash[\\s-]*flow|(?<![{L}])FCF(?![{L}])|cash[\\s-]*flow\\s+libre|freier\\s+Cashflow|Free\\s+Cashflow|flujo\\s+de\\s+caja\\s+libre")],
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
/** Expressions d'horizon (jamais un nom propre : « Deepwater Horizon » n'en est pas une). */
export const RE_HORIZON = re(
  "through[\\s-]+the[\\s-]+cycle|(?:over|across|throughout)\\s+the\\s+cycle|(?:early|mid|late)[\\s-]+20[2-9]0s|(?<![\\d.,])20[2-9]0s(?![{L}\\d])|d['’]ici|(?<![{L}])mid[\\s-]?term|medium[\\s-]?term|long[\\s-]?term|moyen\\s+terme|long\\s+terme|mittelfristig|langfristig|a\\s+medio\\s+plazo|a\\s+largo\\s+plazo|(?:within|over|in)\\s+(?:the\\s+)?(?:next|coming)?\\s*\\d+\\s*(?:[-–]\\s*\\d+\\s*)?(?:years|ans|Jahren?|a[ñn]os)|\\d+\\s*(?:[-–]|to|à|bis)\\s*\\d+\\s*(?:years|ans|Jahre|a[ñn]os)|(?<![{L}])bis\\s+(?:zum\\s+)?(?:Ende\\s+)?20\\d\\d"
);
const RE_ANNEE = /(?<![\d.,€$£])(?:20[2-9]\d|2100)(?!\d)(?!s(?![A-Za-z]))/g;
const RE_ANNEE_FY = /(?<![A-Za-z\d])(?:FY|GJ|AF|fiscal(?:\s+year)?)\s?['’]?(\d{2})(?!\d)/gi;
// Préfixe d'un exercice (« fiscal », « FY ») placé juste avant une année à 4 chiffres : fait partie de l'écriture de l'année.
const RE_PREFIXE_EXERCICE = /(?<![A-Za-z\d])(?:fiscal(?:\s+year)?|FY|GJ|AF)\s?['’]?$/i;

// ------------------------------------------------------------ hors sujet (exclu AVANT le juge)
// Rémunération des dirigeants, marchés/industries, carnet de commandes, prévisions trimestrielles.
const RE_REMUNERATION = re(
  "(?<![{L}])(?:incentives?|compensation|(?<!dividend\\s)(?<!shareholder\\s)(?<!distribution\\s)payouts?(?!\\s+ratio)|awards?|awarded|vesting|vested|vests|LTIPs?|PSUs?|RSUs?|change[\\s-]+(?:of|in)[\\s-]+control|bonus(?:es)?|remun[ée]ration|R[ée]mun[ée]ration|Verg[üu]tung)(?![{L}])|%\\s+of\\s+target|percent\\s+of\\s+target|performance[\\s-]+shares?"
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

// Sensibilités, hypothèses comptables (test de dépréciation, goodwill, valeur terminale, taux d'actualisation) et coût du carbone :
// « a CO 2 cost of $200 /t … would have an additional negative impact of $0.5 billion », « long-term growth rate assumption of 1.9 percent to 2.2 ».
export const RE_SENSIBILITE = re(
  "(?<![{L}])(?:sensitivit(?:y|ies)|would\\s+have\\s+(?:an?\\s+)?(?:(?:additional|further|negative|positive|adverse|favou?rable|net|estimated|annual)\\s+)*impacts?|(?:an?\\s+)?(?:additional\\s+)?(?:negative|positive|adverse)\\s+impact\\s+of|impairments?|goodwill|terminal\\s+(?:value|growth(?:\\s+rate)?)|discount\\s+rates?|WACC|weighted\\s+average\\s+cost\\s+of\\s+capital|(?:(?:long|medium)[\\s-]term\\s+)?growth\\s+rate\\s+assumptions?|growth\\s+assumptions?|CO\\s?2\\s+(?:cost|price)s?|carbon\\s+(?:price|cost)s?)(?![{L}])"
);

const RE_PERIODE_TRIMESTRES = /\(\s*Q[1-4]\s*['’]?\s*\d{2,4}\s*(?:-{1,2}|[–—]|to)\s*Q[1-4]\s*['’]?\s*\d{2,4}\s*\)/gi;

/**
 * Raison d'exclusion d'un candidat selon la phrase (et le titre de section) : 'remuneration' | 'marche' | 'carnet' |
 * 'trimestriel' | null. Sert à écarter ces candidats AVANT le juge (et de raison de rejet si le juge en reçoit quand même).
 */
export function raisonExclusion(phrase, titre = '') {
  const p = String(phrase || '');
  const t = String(titre || '');
  if (RE_REMUNERATION.test(p) || RE_REMUNERATION.test(t)) return 'remuneration';
  if (RE_CARNET.test(p)) return 'carnet';
  if (RE_SENSIBILITE.test(p)) return 'sensibilite';
  // « (Q4’24-Q3’25) » : libellé de la période des douze derniers mois, pas une prévision trimestrielle.
  if (RE_TRIMESTRIEL.test(p.replace(RE_PERIODE_TRIMESTRES, ' '))) return 'trimestriel';
  const sansCM = p.replace(RE_CAPITAL_MARKETS, ' ');
  if (RE_MARCHE.test(sansCM) && !RE_SUJET_ENTREPRISE.test(sansCM)) return 'marche';
  return null;
}

const ABREV = /^(?:approx|ca|c|Mrd|Mio|Mill|Md|Mds|bn|mn|vs|no|nr|inc|corp|ltd|co|etc|fig|pp?|St|Dr|Mr|Ms|Mrs|U\.S|U\.K|e\.g|i\.e)$/i;

const MOT_LONG = 'mot-trop-long';
// Puces de listes (PDF / diapositives aplatis) : chaque puce est sa propre « phrase » (un chiffre n'emprunte ni la métrique ni l'année d'une puce voisine).
export const PUCES = '•▪￮●◦■○◆▸◾◼';
const RE_PUCE_DEBUT = new RegExp('^\\s*[' + PUCES + ']');
const RE_PUCE_G = new RegExp('(?<=\\s|^)[' + PUCES + '](?=\\s)', 'g');

/** Découpe un texte en phrases, retourne des intervalles [debut, fin) relatifs au texte. Linéaire (aucune copie du préfixe). */
export function decouperPhrases(texte) {
  const coupures = [];
  // (?<![.!?;]) : on ne démarre qu'au début d'une suite de ponctuation (sinon O(n²) sur « ........ »).
  const rg = /(?<![.!?;])[.!?;]+(?=\s+["“(]?[A-Z\u00C0-\u00DE0-9€$£])/g;
  let m;
  while ((m = rg.exec(texte))) {
    // Dernier mot avant la ponctuation, borné à 40 caractères (un mot plus long n'est jamais une abréviation).
    let d = m.index;
    const borne = Math.max(0, d - 40);
    while (d > borne && !/\s/.test(texte[d - 1])) d--;
    const mot = d === borne && d > 0 && !/\s/.test(texte[d - 1]) ? MOT_LONG : texte.slice(d, m.index);
    if (ABREV.test(mot) || /^[A-Z]$/.test(mot)) continue;
    coupures.push(m.index + m[0].length);
  }
  let pm;
  RE_PUCE_G.lastIndex = 0;
  while ((pm = RE_PUCE_G.exec(texte))) if (pm.index > 0) coupures.push(pm.index);
  coupures.sort((x, y) => x - y);
  const out = [];
  let d = 0;
  for (const c of coupures) {
    if (c <= d) continue;
    out.push([d, c]);
    d = c;
  }
  out.push([d, texte.length]);
  return out;
}

/** Taille maximale d'un bloc : au-delà, un paragraphe est découpé (document aplati, PDF sans sauts de ligne). */
export const TAILLE_MAX_BLOC = 6000;
const TAILLE_CIBLE_BLOC = 3500;
/** Une « ligne de tableau » plus longue que cela est un texte aplati, pas une ligne de tableau. */
const TAILLE_MAX_LIGNE_TABLEAU = 6000;

/** Découpe un texte trop long en morceaux d'environ `cible` caractères (de préférence en fin de phrase, sinon à un espace). */
export function decouperLong(t, max = TAILLE_MAX_BLOC, cible = TAILLE_CIBLE_BLOC) {
  if (t.length <= max) return [t];
  const out = [];
  let d = 0;
  while (t.length - d > max) {
    const fin = d + cible;
    let c = -1;
    const zone = t.slice(d + Math.floor(cible * 0.6), fin);
    const p = Math.max(zone.lastIndexOf('. '), zone.lastIndexOf('; '));
    if (p >= 0) c = d + Math.floor(cible * 0.6) + p + 1;
    else {
      const e = t.slice(d, fin).lastIndexOf(' ');
      c = e > 0 ? d + e : fin;
    }
    out.push(t.slice(d, c).trim());
    d = c;
  }
  const reste = t.slice(d).trim();
  if (reste) out.push(reste);
  return out.filter(Boolean);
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
        if (t) for (const morceau of decouperLong(t)) push({ type: 'paragraphe', texte: morceau, debut: para.debut, fin: para.fin });
        para = null;
      }
    };
    for (const l of lignes) {
      if (!l.t.trim()) continue;
      if (l.t.length <= TAILLE_MAX_LIGNE_TABLEAU && estLigneTableau(l.t) && !/^#{1,6}\s/.test(l.t)) {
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

// Versions globales précompilées (une seule construction, lastIndex remis à 0 à chaque usage).
const METRIQUES_G = METRIQUES.map(([metrique, rx]) => [metrique, new RegExp(rx.source, 'gi')]);

function trouverMotsCles(texte) {
  const trouves = [];
  // Occupation caractère par caractère : un mot-clé déjà couvert par un motif plus spécifique n'est pas compté deux fois
  // (test en O(longueur du mot-clé), sans balayage des mots-clés déjà trouvés).
  const occupe = new Uint8Array(texte.length);
  for (const [metrique, g] of METRIQUES_G) {
    g.lastIndex = 0;
    let m;
    while ((m = g.exec(texte))) {
      const d = m.index;
      const f = d + m[0].length;
      if (m[0].length === 0) {
        g.lastIndex++;
        continue;
      }
      let pris = false;
      for (let i = d; i < f; i++) if (occupe[i]) {
        pris = true;
        break;
      }
      if (pris) continue;
      occupe.fill(1, d, f);
      trouves.push({ metrique, debut: d, fin: f });
    }
  }
  return trouves;
}

// Un mot-clé qui SUIT la valeur compte moins (+15) ; s'il est séparé de la valeur par une virgule,
// « with », « and »… c'est une autre proposition (« …between €44bn and €45bn, with a gross margin… »),
// il compte encore moins (+30) : la métrique qui précède l'emporte.
const RE_SEPARATEUR = /[,;:]|(?<![A-Za-z])(?:with|and|while|whereas|but|et|und|avec|mit)(?![A-Za-z])/i;

const RE_PUCE_ENTRE = new RegExp('[' + PUCES + ']');
// Modificateurs qui suivent un chiffre dans une énumération : « 53% and higher gross margin », « 25% or more return on equity ».
const RE_MODIF_APRES = /^\s*(?:(?:and|or)\s+(?:higher|above|more|greater|better|lower|below|less|up)|(?:and|or)\s+(?:at\s+least)|plus|\+)\s*/i;
// Qualificatifs d'un libellé de métrique qui suit le chiffre : « mid-teens Adjusted EBITA margin », « 5% core operating margin ».
const RE_QUALIF_LIBELLE = /(?<![A-Za-z])(?:adjusted|comparable|core|underlying|reported|organic|non-GAAP|constant[\s-]+currency|currency[\s-]+neutral|total|group|full[\s-]+year)(?![A-Za-z])/gi;

function metriquePlusProche(motsCles, debutVal, finVal, phrase = '') {
  let meilleur = null;
  let dmin = Infinity;
  for (const k of motsCles) {
    // Une puce entre le mot-clé et le chiffre : le mot-clé appartient à une autre ligne.
    if (k.fin <= debutVal && RE_PUCE_ENTRE.test(phrase.slice(k.fin, debutVal))) continue;
    if (k.debut >= finVal && RE_PUCE_ENTRE.test(phrase.slice(finVal, k.debut))) continue;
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
  // Énumération « …, 53% and higher gross margin, and 25% and higher return on equity » : le libellé qui SUIT immédiatement le chiffre
  // l'emporte sur le libellé de l'élément précédent (séparé du chiffre par une virgule / « and »).
  if (meilleur && meilleur.fin <= debutVal && RE_SEPARATEUR.test(phrase.slice(meilleur.fin, debutVal))) {
    const apres = motsCles.filter((k) => k.debut >= finVal).sort((a, b) => a.debut - b.debut)[0];
    if (apres && /^\s*$/.test(phrase.slice(finVal, apres.debut).replace(RE_MODIF_APRES, ' ').replace(RE_QUALIF_LIBELLE, ' '))) return apres;
  }
  return meilleur;
}

/** Années d'un texte : {annee, pos (début des chiffres), fin (fin des chiffres), deb (début du préfixe « fiscal / FY » s'il y en a)}. */
function anneesDe(texte) {
  const out = [];
  for (const m of texte.matchAll(RE_ANNEE)) {
    const pre = RE_PREFIXE_EXERCICE.exec(texte.slice(Math.max(0, m.index - 14), m.index));
    out.push({ annee: Number(m[0]), pos: m.index, fin: m.index + 4, deb: pre ? m.index - pre[0].length : m.index });
  }
  for (const m of texte.matchAll(RE_ANNEE_FY)) {
    const pos = m.index + m[0].length - 2;
    out.push({ annee: 2000 + Number(m[1]), pos, fin: pos + 2, deb: m.index });
  }
  return out.sort((a, b) => a.pos - b.pos);
}

function anneeDuDocument(opts) {
  if (opts.anneeDocument) return Number(opts.anneeDocument);
  if (opts.dateDocument && /^\d{4}/.test(opts.dateDocument)) return Number(opts.dateDocument.slice(0, 4));
  return null;
}

function tronquer(s, n = 400) {
  s = s.slice(0, 4000).replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
}

// Année « cible » : introduite par by/in/until/through/d'ici/en/bis… ; une année précédée de from/since/beyond/after/vs
// (point de départ ou de comparaison) n'est une cible qu'à défaut d'autre.
const RE_AVANT_CIBLE = /(?:\b(?:by|in|until|till|through|thru|for|to|than|d['’]ici|en|pour|jusqu['’]?(?:en|à|au)|bis|zum)|FY|GJ)\s*(?:the\s+(?:end\s+of|year)\s+)?['’]?$/i;
const RE_AVANT_REPERE = /(?:\b(?:from|since|beyond|after|vs\.?|versus|compared\s+(?:to|with)|depuis|apr[èe]s|au-del[àa]\s+de|ab|seit)|[-–]\s*|\b(?:in|on|of|since|from|as\s+of)\s+(?:early\s+|mid\s+|late\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s*)?)\s*$/i;

const RE_VALEUR_SUIVANTE = /(?<![\d.,A-Za-z])[$€£~]?\d[\d.,]*\s?(?:%|percent|bn|billion|million|mn|m\b)/i;

/** Choisit l'année cible parmi des années futures d'une phrase : cible explicite d'abord, puis la plus proche de la valeur. */
function choisirAnnee(futures, phrase, posVal, finVal = null) {
  // Énumération « 2026, 2027 and 2028 » : seule la dernière année est la cible.
  const terminales = futures.filter((a) => !futures.some((b) => b.pos > a.pos && b.deb - a.fin <= 14 && b.deb >= a.fin && RE_LIAISON_ANNEES.test(phrase.slice(a.fin, b.pos))));
  if (terminales.length) futures = terminales;
  const proche = (liste) => liste.reduce((x, y) => (Math.abs(x.pos - posVal) <= Math.abs(y.pos - posVal) ? x : y));
  const avant = (a) => phrase.slice(Math.max(0, a.deb - 24), a.deb);
  // Période « 2025--2028 », « 2025 to 2028 » : elle ne vaut que par son année de fin (le début n'est ni une cible ni un repère à lui seul).
  const RE_SUITE_PERIODE = /^\s*(?:-{1,2}|[–—]|to|through|until|thru)\s*(?:FY\s?|fiscal\s+(?:year\s+)?)?['’]?(?:20)?\d\d(?!\d)/i;
  const debuts = futures.filter((a) => RE_SUITE_PERIODE.test(phrase.slice(a.fin, a.fin + 20)));
  const fins = futures.filter((a) => debuts.some((d) => a !== d && a.pos > d.pos && a.deb - d.fin <= 14 && /^\s*(?:-{1,2}|[–—]|to|through|until|thru)\s*(?:FY\s?|fiscal\s+(?:year\s+)?)?['’]?$/i.test(phrase.slice(d.fin, a.pos))));
  if (fins.length) return proche(fins);
  const explicites = futures.filter((a) => RE_AVANT_CIBLE.test(avant(a)) && !RE_AVANT_REPERE.test(avant(a)));
  if (explicites.length) {
    // « AOI margin of 5 percent by 2028 and 7 percent by 2030 » : chaque valeur garde l'année explicite qui la SUIT, avant la valeur suivante
    // (sinon le 2028 qui précède le « 7 percent » lui serait attribué).
    if (finVal !== null && finVal !== undefined && explicites.length > 1) {
      const suivante = RE_VALEUR_SUIVANTE.exec(phrase.slice(finVal, finVal + 400));
      const limite = suivante ? finVal + suivante.index : phrase.length;
      const siennes = explicites.filter((a) => a.deb >= finVal && a.pos < limite);
      if (siennes.length && siennes.length < explicites.length) return proche(siennes);
    }
    return proche(explicites);
  }
  const neutres = futures.filter((a) => !RE_AVANT_REPERE.test(avant(a)));
  return proche(neutres.length ? neutres : futures);
}

// Horizon cyclique (« through the cycle ») : une distribution / un ratio « through the cycle » n'a pas d'année cible.
const RE_CYCLE = /through[\s-]+the[\s-]+cycle|(?:over|across|throughout)\s+the\s+cycle/i;
// Une expression d'horizon qui sert de point de COMPARAISON n'est pas l'horizon de l'objectif :
// « 9 % to 10 %, which consists of operating performance at the high end of the company's long-term growth model ».
const RE_REFERENCE_AVANT = /(?:(?:high(?:er)?|low(?:er)?|top|bottom|upper|lower)\s+end\s+of|in\s+line\s+with|consistent\s+with|compared\s+(?:to|with)|relative\s+to|versus|vs\.?|which\s+(?:is|are|consists?|reflects?|includes?)|based\s+on)(?![A-Za-z])[^.;]{0,70}$/i;
/** Expressions d'horizon textuelles de `phrase` qui ne sont pas un point de comparaison (correspondances regex, dans l'ordre). */
export function horizonsTextuels(phrase) {
  const g = new RegExp(RE_HORIZON.source, 'gi');
  const out = [];
  let m;
  while ((m = g.exec(phrase))) {
    if (m[0].length === 0) {
      g.lastIndex++;
      continue;
    }
    if (RE_REFERENCE_AVANT.test(phrase.slice(Math.max(0, m.index - 90), m.index))) continue;
    out.push(m);
  }
  return out;
}
/** Première expression d'horizon textuelle de `phrase` qui n'est pas un point de comparaison (ou null). */
export function horizonTextuel(phrase) {
  return horizonsTextuels(phrase)[0] || null;
}
/** Libellé « CAGR target » (objectif de croissance composée sans année) trouvé dans `phrase`, ou null. */
export function horizonCagrCible(phrase) {
  const mc = String(phrase).match(RE_CAGR_CIBLE);
  return mc ? mc[0].replace(/[()]/g, '').replace(/\s+/g, ' ').trim() : null;
}
/** L'année `annee` n'apparaît dans `texte` que comme année de base (« with fiscal 2027 as the base ») : ce n'est pas une cible. */
export function estAnneeDeBase(texte, annee) {
  const g = new RegExp('(?<![\\d.,])' + annee + '(?!\\d)', 'g');
  let m;
  let n = 0;
  while ((m = g.exec(texte))) {
    n++;
    if (!(RE_ANNEE_DE_BASE_APRES.test(texte.slice(m.index + 4, m.index + 40)) || RE_ANNEE_DE_BASE_AVANT.test(texte.slice(Math.max(0, m.index - 30), m.index)))) return false;
  }
  return n > 0;
}
// Objectif de croissance annuelle composée « sans année » : « our 5 to 7 percent CAGR target » (la croissance est pluriannuelle par nature).
const RE_CAGR_CIBLE = /(?<![A-Za-z])(?:CAGR|TCAC|compound(?:ed)?\s+annual\s+growth(?:\s+rate)?)\)?\s+(?:target|ambition|goal|objective)(?![A-Za-z])|(?<![A-Za-z])(?:target|ambition|goal|objective)\s+(?:of\s+|for\s+)?(?:an?\s+)?(?:[\w$€£.,–-]+\s+){0,5}?(?:CAGR|compound(?:ed)?\s+annual\s+growth)(?![A-Za-z])/i;
// Énumération / période d'années : seule la dernière vaut (« for 2026, 2027 and 2028 », « from 2026 to 2028 »).
const RE_LIAISON_ANNEES = /^\s*(?:,\s*(?:and\s+|or\s+)?|and\s+|&\s*|(?:-{1,2}|[–—]|to|through|until|thru)\s*)(?:FY\s?|fiscal\s+(?:year\s+)?)?['’]?$/i;
// Année de base d'un cadre financier (« with fiscal 2027 as the base ») : point de départ, jamais une cible.
const RE_ANNEE_DE_BASE_APRES = /^\s*(?:as\s+(?:the\s+)?base(?![A-Za-z])|(?:as\s+(?:the\s+)?)?base[\s-]*year|as\s+(?:the\s+)?baseline|as\s+(?:the\s+)?starting\s+point)/i;
const RE_ANNEE_DE_BASE_AVANT = /(?:base[\s-]*year(?:\s+of)?|baseline(?:\s+of)?|base\s+of|starting\s+point\s+of)\s*(?:fiscal\s+|FY\s?)?['’]?$/i;
const RE_FIN_CLAUSE_TXT = /[.;:!?](?=\s)|[•▪￮●◦■○◆▸]|\[[A-Za-z0-9]{1,2}\]/g;

/** Clause du chiffre : texte de `phrase` autour de `pos`, borné par la ponctuation forte, les puces et les renvois « [A] ». */
function clauseAutour(phrase, pos) {
  let debut = 0;
  let fin = phrase.length;
  RE_FIN_CLAUSE_TXT.lastIndex = 0;
  let m;
  while ((m = RE_FIN_CLAUSE_TXT.exec(phrase))) {
    if (m.index + m[0].length <= pos) debut = m.index + m[0].length;
    else if (m.index >= pos) {
      fin = m.index;
      break;
    }
  }
  return { debut, fin, texte: phrase.slice(debut, fin) };
}

// Cadre de pilotage des coûts : « operating expenses to grow at 80% to 90% of total revenue growth » (croissance des coûts rapportée à celle du CA).
// Entre le libellé « EPS » et le mot de croissance : seulement des qualificatifs (« EPS: compound annual growth rate », « EPS annual growth »).
const RE_LIEN_BPA = /^\s*(?:\([^)]{0,20}\)\s*)?[:–—-]?\s*(?:(?:annual|annualized|average|compound(?:ed)?|underlying|adjusted|comparable|core|cc|currency[\s-]neutral|constant[\s-]currency|non-GAAP)\s+)*$/i;
const RE_LIBELLE_CHARGES = /(?<![A-Za-z])(?:operating\s+(?:expenditure|expenses|costs)|opex|cost\s+base)(?![A-Za-z])/gi;
const RE_BAISSE_APRES = /^\s*(?:billion|million|bn|mn|m)?\s*(?:lower|less|reduction|savings?|cuts?|down|below|decrease|reduc|of\s+(?:savings|reductions))/i;
const RE_BAISSE_AVANT = /(?:reduc\w*|cuts?|lower|savings?|decrease\w*|down)\s+(?:of|by|to|:)?\s*(?:around|about|approximately|~)?\s*$/i;
const RE_COUTS_RELATIFS = /(?:operating\s+(?:expenses|costs)|opex|(?:total\s+)?(?:costs|expenses))\s+(?:to\s+|will\s+|should\s+)?(?:grow|increase|rise)[^.;]{0,40}?\d[^.;]{0,30}?%\s+(?:to\s+\d+(?:\.\d+)?%\s+)?of\s+(?:total\s+)?(?:revenues?|sales)\s+growth/i;

function noter({ phrase, v, posVal, finVal, anneeDoc, titreSection, enTableau, entetesTexte, voisines = [], mots: motsPre = null, annees: anneesPre = null, kt: ktPre = null }) {
  const detail = [];
  let score = 0;
  const mots = motsPre || trouverMotsCles(phrase);
  const kw = metriquePlusProche(mots, posVal, finVal, phrase);
  let metrique = kw ? kw.metrique : null;
  // « 15-20% revenue compound annual growth rate » : un pourcentage suivi de « revenue » puis d'un mot de croissance est une croissance
  // (cagr), pas un chiffre d'affaires.
  if (kw && metrique === 'chiffre_affaires' && v.unite === '%') {
    const suivant = mots.filter((k) => k.debut >= kw.fin && (k.metrique === 'cagr' || k.metrique === 'croissance')).sort((a, b) => a.debut - b.debut)[0];
    if (suivant && /^\s{0,3}$/.test(phrase.slice(kw.fin, suivant.debut))) metrique = suivant.metrique;
  }
  if (kw) {
    score += 3;
    detail.push('mot-clé métrique dans la phrase +3');
  } else {
    const kt = ktPre || trouverMotsCles(entetesTexte + ' ' + (titreSection || ''));
    if (kt.length) {
      metrique = kt[0].metrique;
      score += 1;
      detail.push('mot-clé métrique dans en-tête/titre +1');
    }
  }
  if (!metrique) return null;
  if ((metrique === 'croissance' || metrique === 'cagr') && RE_COUTS_RELATIFS.test(phrase)) metrique = 'croissance_couts_relative';
  // « Underlying operating expenditure: around $6 billion lower than 2025 to around $16 billion by 2030 » : le 16 Md$ est un NIVEAU de charges
  // (charges_exploitation), le 6 Md$ une baisse (reduction_couts). Un montant de réduction de coûts précédé d'un libellé de charges et
  // qui n'est ni suivi de « lower / reduction / savings » ni précédé d'un mot de baisse est un niveau.
  if (kw && metrique === 'reduction_couts' && ['Md', 'M', 'k', 'T'].includes(v.unite) && !(kw.fin <= posVal && /reduc|saving|cut|efficien/i.test(phrase.slice(kw.debut, kw.fin)))) {
    const avantV = phrase.slice(0, posVal);
    const lib = [...avantV.matchAll(RE_LIBELLE_CHARGES)].pop();
    const apresV = phrase.slice(finVal, finVal + 30);
    const juste = avantV.slice(-25);
    if (lib && lib.index + lib[0].length >= avantV.length - 160 && !RE_BAISSE_APRES.test(apresV) && !RE_BAISSE_AVANT.test(juste)) metrique = 'charges_exploitation';
  }
  // « a $7.5 billion savings program (Capex + Opex) » : le montant suivi de « savings » est une économie de coûts, quel que soit le mot de métrique voisin.
  if (metrique !== 'reduction_couts' && metrique !== 'charges_exploitation' && ['Md', 'M', 'k', 'T'].includes(v.unite) && /^\s*(?:billion|million|bn|mn|m)?\s*(?:(?:annual|annualised|annualized|run[\s-]rate|cumulative|cost|gross|net|total)\s+){0,2}(?:savings?|cost\s+reductions?)(?![A-Za-z])/i.test(phrase.slice(finVal, finVal + 50))) metrique = 'reduction_couts';
  // « Adjusted earnings per share: compound annual growth rate above 10% a year », « EPS growth of 8% » : croissance du BPA, pas une croissance sans sujet.
  if (kw && (metrique === 'croissance' || metrique === 'cagr')) {
    const bpa = mots.filter((k) => k.metrique === 'bpa' && k.fin <= kw.debut).sort((a, b) => b.fin - a.fin)[0];
    if (bpa && RE_LIEN_BPA.test(phrase.slice(bpa.fin, kw.debut))) metrique = 'croissance_bpa';
  }

  const minAn = anneeDoc || 2020;
  const annees = anneesPre || anneesDe(phrase);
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
  let futures = annees.filter((a) => a.annee >= minAn);
  // Année de base d'un cadre (« with fiscal 2027 as the base ») : ce n'est pas une cible.
  futures = futures.filter((a) => !(RE_ANNEE_DE_BASE_APRES.test(phrase.slice(a.fin, a.fin + 36)) || RE_ANNEE_DE_BASE_AVANT.test(phrase.slice(Math.max(0, a.deb - 30), a.pos))));
  // « our 5 to 7 percent CAGR target … in 2026 » : la croissance composée est pluriannuelle ; une année proche (celle de la prévision
  // annuelle) n'est pas son horizon.
  let cagrCible = null;
  {
    const mc = phrase.match(RE_CAGR_CIBLE);
    if (mc && futures.length && futures.every((a) => anneeDoc && a.annee < anneeDoc + 2)) {
      futures = [];
      cagrCible = [mc[0].replace(/[()]/g, '').replace(/\s+/g, ' ').trim()];
    } else if (mc && !futures.length) cagrCible = [mc[0].replace(/[()]/g, '').replace(/\s+/g, ' ').trim()];
  }
  // L'année doit être dans la même clause que la valeur : « 40–50 % … through the cycle [A] Capex … 2025--2028 » n'a pas d'année cible
  // (le 2028 est celui du capex), l'horizon est textuel.
  let cycle = null;
  {
    const cl = clauseAutour(phrase, posVal);
    cycle = cl.texte.match(RE_CYCLE);
    if (cycle && futures.some((a) => a.pos >= cl.debut && a.pos < cl.fin)) cycle = null;
    if (cycle) futures = [];
  }
  // Ordre de préférence pour l'année : même phrase, puis même paragraphe (phrases voisines), puis titre de section.
  let voisine = null;
  // Horizon exprimé dans la phrase du chiffre (« through the cycle », « long-term ») : il l'emporte sur une année empruntée à une phrase voisine.
  const horizonPropre = !futures.length ? cycle || cagrCible || horizonTextuel(phrase) : null;
  if (!futures.length && !horizonPropre) {
    for (const vo of typeof voisines === 'function' ? voisines() : voisines) {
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
    const f = choisirAnnee(futures, phrase, posVal, finVal);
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
    const mh = cycle || cagrCible || horizonTextuel(phrase);
    if (mh) {
      horizon = mh[0].trim();
      score += 2;
      detail.push('expression d’horizon +2');
    }
  }
  if (!anneeCible && !horizon) {
    const tAn = anneesDe(titreSection || '').filter((a) => a.annee >= minAn);
    const th = horizonTextuel(titreSection || '');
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

// ------------------------------------------------------------ bornes de travail (documents pathologiques)

/** Phrase plus longue que cela (document aplati) : chaque valeur n'est notée que sur une fenêtre autour d'elle. */
export const FENETRE_MAX = 1500;
const RAYON_FENETRE = 600;
/** Valeurs notées au plus par document (filet de sécurité : un tableau de millions de chiffres ne bloque pas l'extraction). */
export const MAX_VALEURS_NOTEES = 60_000;
/** Valeurs notées au plus par bloc : un tableau dense n'épuise pas le budget des paragraphes suivants (où sont les objectifs). */
export const MAX_VALEURS_PAR_BLOC = 80;
const RE_DENSE = /[%$€£]|(?<![A-Za-z])(?:bn|billion|million|mn)(?![A-Za-z])/gi;
const SEUIL_DENSE = 40;
/** Candidats conservés par document après dédoublonnage et tri / exclusions journalisées. */
export const MAX_CANDIDATS_EXTRAITS = 500;
export const MAX_EXCLUS_EXTRAITS = 1000;
/** Phrases voisines (de chaque côté) consultées pour retrouver une année dans le même paragraphe. */
const MAX_VOISINES = 6;

/** Contexte maximal transmis aux règles déterministes (hors affichage). */
export const CONTEXTE_REGLES_MAX = 1400;
const RAYON_REGLES = 400;

/**
 * Contexte des règles déterministes : la phrase complète de la valeur (bornée aux limites de phrase), ramenée à ± RAYON_REGLES
 * caractères autour de la valeur si elle est très longue (alignés sur des espaces). Un fragment qui commence par une minuscule
 * (phrase coupée par la mise en page : « of a 9% CAGR… ») est précédé de la phrase / du bloc précédent, pour ne pas perdre le sujet.
 * `avant` : texte qui précède la phrase (phrase précédente du bloc, ou fin du bloc précédent), éventuellement vide.
 */
export function contexteRegles(phrase, posVal, finVal, avant = '') {
  let s = phrase;
  let a = 0;
  let b = s.length;
  if (s.length > 2 * RAYON_REGLES + 200) {
    a = Math.max(0, posVal - RAYON_REGLES);
    b = Math.min(s.length, finVal + RAYON_REGLES);
    if (a > 0) {
      const k = s.indexOf(' ', a);
      if (k >= 0 && k < posVal) a = k + 1;
    }
    if (b < s.length) {
      const k = s.lastIndexOf(' ', b);
      if (k > finVal) b = k;
    }
  }
  let out = s.slice(a, b);
  if (a === 0 && /^\s*(?:[a-z\u00DF-\u00FF]|\([A-Za-z])/.test(out) && avant) out = avant.slice(-RAYON_REGLES) + ' ' + out;
  return out.replace(/\s+/g, ' ').trim().slice(0, CONTEXTE_REGLES_MAX);
}

const RE_CHIFFRE_ECHELLE = /(?<![\d.,])\d[\d.,]*(?:\s?(?:-{1,2}|[–—]|to)\s?\d[\d.,]*)?\s?(?:%|percent\b|(?:bn|billion|million|mn|m)\b)/gi;
/** Fin (≈ 200 caractères) de l'introduction d'une liste à puces, sans ses chiffres à valeur (restent les années) ni sa puce de tête. */
function introCourte(t, sansChiffres = true) {
  let x = (sansChiffres ? t.replace(RE_CHIFFRE_ECHELLE, ' ') : t).replace(new RegExp('[' + PUCES + ']', 'g'), ' ').replace(/\s+/g, ' ').trim();
  if (x.length > 200) {
    x = x.slice(-200);
    const k = x.indexOf(' ');
    if (k >= 0) x = x.slice(k + 1);
  }
  return x;
}

function bornerMots(mots, a, b) {
  // `mots` triés par début : plage [a, b) par recherche dichotomique
  let lo = 0;
  let hi = mots.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (mots[m].debut < a) lo = m + 1;
    else hi = m;
  }
  const out = [];
  for (let i = lo; i < mots.length && mots[i].debut < b; i++) if (mots[i].fin <= b) out.push({ ...mots[i], debut: mots[i].debut - a, fin: mots[i].fin - a });
  return out;
}

/**
 * Prépare une phrase : mots-clés et années cherchés UNE fois (O(longueur)), puis une fenêtre par valeur.
 * Phrase <= FENETRE_MAX : fenêtre = phrase entière (comportement inchangé). Au-delà : ± RAYON_FENETRE autour de la valeur.
 */
function creerFenetreur(phrase) {
  const mots = trouverMotsCles(phrase);
  const annees = anneesDe(phrase);
  const long = phrase.length > FENETRE_MAX;
  const motsTries = long ? [...mots].sort((x, y) => x.debut - y.debut) : null;
  const anneesTriees = long ? [...annees].sort((x, y) => x.pos - y.pos) : null;
  return (posVal, finVal) => {
    if (!long) return { phrase, mots, annees, posVal, finVal, extrait: phrase };
    let a = Math.max(0, posVal - RAYON_FENETRE);
    let b = Math.min(phrase.length, finVal + RAYON_FENETRE);
    if (a > 0) {
      const k = phrase.indexOf(' ', a);
      if (k >= 0 && k < posVal) a = k + 1;
    }
    if (b < phrase.length) {
      const k = phrase.lastIndexOf(' ', b);
      if (k > finVal) b = k;
    }
    const w = phrase.slice(a, b);
    const ya = anneesTriees.filter((y) => y.pos >= a && y.pos < b).map((y) => ({ annee: y.annee, pos: y.pos - a, fin: y.fin - a, deb: y.deb - a }));
    const e0 = Math.max(0, posVal - 200);
    return { phrase: w, mots: bornerMots(motsTries, a, b), annees: ya, posVal: posVal - a, finVal: finVal - a, extrait: phrase.slice(e0, Math.min(phrase.length, finVal + 200)) };
  };
}

/**
 * Extrait les candidats-objectifs d'un document.
 * opts : {dateDocument:'AAAA-MM-JJ', anneeDocument?, typeDocument?, seuil?}
 * Retourne {blocs, candidats, exclus, limites} ; candidats triés par score décroissant.
 * `limites` : bornes de sécurité atteintes (valeurs non notées, exclusions non listées), pour le journal.
 * Coût linéaire en la taille du texte : blocs <= TAILLE_MAX_BLOC, mots-clés cherchés une fois par phrase,
 * fenêtre bornée autour de chaque valeur, plafond de valeurs notées.
 */
export function extraire(texte, opts = {}) {
  const blocs = decouperBlocs(texte);
  const anneeDoc = anneeDuDocument(opts);
  const seuil = opts.seuil ?? SEUIL_CANDIDAT;
  const maxValeurs = opts.maxValeurs ?? MAX_VALEURS_NOTEES;
  const maxParBloc = opts.maxParBloc ?? MAX_VALEURS_PAR_BLOC;
  const meilleurs = new Map(); // dédoublonnage incrémental : même métrique + mêmes valeurs + même année/horizon, meilleur score
  const exclus = [];
  const limites = { valeurs_non_notees: 0, exclus_non_listes: 0 };
  let nbNotees = 0;

  const titreDe = (b) => (b.section >= 0 && blocs[b.section] ? blocs[b.section].texte : '');

  const ajouter = (b, v, extraitBrut, note, entetes, phraseExcl, ctxRegles = '') => {
    if (!note || note.score < seuil) return;
    // Hors sujet (rémunération, marché, carnet de commandes, trimestriel) : jamais transmis au juge.
    const raisonExcl = raisonExclusion(phraseExcl, titreDe(b));
    if (raisonExcl) {
      if (exclus.length < MAX_EXCLUS_EXTRAITS) exclus.push({ raison: raisonExcl, metrique: note.metrique, extrait: tronquer(extraitBrut), bloc: b.idx });
      else limites.exclus_non_listes++;
      return;
    }
    const cle = [note.metrique, v.min, v.max, v.unite, note.anneeCible, note.horizon].join('|');
    const score = Math.round(note.score * 10) / 10;
    const e = meilleurs.get(cle);
    if (e && !(score > e.score)) return; // le premier de meilleur score l'emporte (comportement historique)
    const avant = [];
    const apres = [];
    for (let i = b.idx - 1, n = 0; i >= 0 && avant.length < 1 && n < 20; i--, n++) if (blocs[i].type !== 'titre') avant.unshift(blocs[i].texte);
    for (let i = b.idx + 1, n = 0; i < blocs.length && apres.length < 1 && n < 20; i++, n++) if (blocs[i].type !== 'titre') apres.push(blocs[i].texte);
    meilleurs.set(cle, {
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
      contexte_regles: ctxRegles || tronquer(extraitBrut),
      position: { bloc: b.idx, debut: b.debut, fin: b.fin },
      score,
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

  const traiterBloc = (b) => {
    if (b.type === 'titre') return;
    if (nbNotees >= maxValeurs) {
      // Plafond atteint : les valeurs des blocs restants ne sont pas notées (comptées pour le journal).
      limites.valeurs_non_notees += extraireValeurs(b.texte).length;
      return;
    }
    const titre = titreDe(b);
    let notesBloc = 0;
    if (b.type === 'paragraphe') {
      const phrases = decouperPhrases(b.texte);
      const vals = extraireValeurs(b.texte);
      if (!vals.length) return;
      const ktBloc = trouverMotsCles(' ' + titre);
      const fenetreurs = new Map();
      // Listes à puces : une puce est une phrase à part ; elle hérite de l'introduction de la liste (« …, management expects: ») mais
      // pas des puces voisines (ni leur métrique, ni leur année).
      const estPuce = (j) => j >= 0 && j < phrases.length && RE_PUCE_DEBUT.test(b.texte.slice(phrases[j][0], phrases[j][0] + 8));
      const intro = (j) => {
        for (let q = j - 1; q >= 0 && j - q <= 12; q--) if (/:\s*$/.test(b.texte.slice(phrases[q][0], phrases[q][1]))) return q;
        for (let q = j - 1; q >= 0; q--) if (!estPuce(q)) return q;
        return -1;
      };
      const tout = [0, b.texte.length];
      let p = 0;
      for (const v of vals) {
        if (nbNotees >= maxValeurs || notesBloc >= maxParBloc) {
          limites.valeurs_non_notees++;
          continue;
        }
        while (p < phrases.length - 1 && phrases[p][1] <= v.debut) p++;
        // Les valeurs sont triées par début : l'indice de phrase ne recule jamais.
        const ph = v.debut >= phrases[p][0] && v.debut < phrases[p][1] ? phrases[p] : tout;
        const idxPh = ph === phrases[p] ? p : -1;
        let fen = fenetreurs.get(ph);
        if (!fen) {
          fen = creerFenetreur(b.texte.slice(ph[0], ph[1]));
          fenetreurs.set(ph, fen);
        }
        const w = fen(v.debut - ph[0], v.fin - ph[0]);
        // Aucun mot-clé de métrique ni dans la fenêtre, ni dans le titre : noter() renverrait null.
        if (!w.mots.length && !ktBloc.length) continue;
        nbNotees++;
        notesBloc++;
        const voisines = () => {
          const out = [];
          const dePuce = idxPh >= 0 && estPuce(idxPh);
          if (dePuce) {
            const q = intro(idxPh);
            if (q >= 0) out.push(b.texte.slice(phrases[q][0], Math.min(phrases[q][1], phrases[q][0] + FENETRE_MAX)));
          }
          for (let k = 1; k <= MAX_VOISINES && idxPh >= 0; k++)
            for (const j of [idxPh + k, idxPh - k]) if (j >= 0 && j < phrases.length && !(dePuce && estPuce(j))) out.push(b.texte.slice(phrases[j][0], Math.min(phrases[j][1], phrases[j][0] + FENETRE_MAX)));
          return out;
        };
        const note = noter({
          phrase: w.phrase,
          voisines,
          v,
          posVal: w.posVal,
          finVal: w.finVal,
          anneeDoc,
          titreSection: titre,
          enTableau: false,
          entetesTexte: '',
          mots: w.mots,
          annees: w.annees,
          kt: ktBloc,
        });
        // Contexte des règles : phrase complète (et phrase / bloc précédent si le fragment commence en minuscule).
        const sphr = b.texte.slice(ph[0], ph[1]);
        let avantTxt = '';
        if (/^\s*(?:[a-z\u00DF-\u00FF]|\([A-Za-z])/.test(sphr)) {
          if (idxPh > 0) avantTxt = b.texte.slice(phrases[idxPh - 1][0], phrases[idxPh - 1][1]);
          else for (let k = b.idx - 1, n = 0; k >= 0 && n < 20; k--, n++) if (blocs[k].type !== 'titre') { avantTxt = blocs[k].texte; break; }
        }
        let ctxR = contexteRegles(sphr, v.debut - ph[0], v.fin - ph[0], avantTxt);
        let extraitV = w.extrait;
        if (idxPh >= 0 && estPuce(idxPh)) {
          const q = intro(idxPh);
          if (q >= 0) {
            const tete = introCourte(b.texte.slice(phrases[q][0], phrases[q][1]));
            if (tete) {
              ctxR = (tete + ' ' + ctxR).slice(0, CONTEXTE_REGLES_MAX);
              extraitV = (introCourte(b.texte.slice(phrases[q][0], phrases[q][1]), false) + ' ' + extraitV).slice(0, 2000);
            }
          }
        }
        ajouter(b, v, extraitV, note, [], ctxR, ctxR);
      }
    } else {
      const entete = entetesTab.get(b.tableau);
      const enteteCells = entete && entete.idx !== b.idx ? entete.cellules : [];
      const enteteTexte = enteteCells.join(' ').slice(0, 2000);
      const etiquette = b.cellules[0] || '';
      let ktLigne = null;
      for (let i = 0; i < b.cellules.length; i++) {
        const cell = b.cellules[i];
        const vals = extraireValeurs(cell);
        if (!vals.length) continue;
        // une cellule seule, ou étiquette + cellule : le tout dans la "phrase"
        const phrase = i === 0 ? cell : (enteteCells[i] ? enteteCells[i] + ' ' : '') + etiquette + ' ' + cell;
        const fen = creerFenetreur(phrase);
        if (ktLigne === null) ktLigne = trouverMotsCles(enteteTexte + ' ' + titre);
        const enteteJoint = enteteCells.join(' | ');
        for (const v of vals) {
          if (nbNotees >= maxValeurs || notesBloc >= maxParBloc) {
            limites.valeurs_non_notees++;
            continue;
          }
          const posVal = phrase.length - cell.length + v.debut;
          const w = fen(posVal, phrase.length - cell.length + v.fin);
          if (!w.mots.length && !ktLigne.length) continue;
          nbNotees++;
          notesBloc++;
          const note = noter({
            phrase: w.phrase,
            v,
            posVal: w.posVal,
            finVal: w.finVal,
            anneeDoc,
            titreSection: titre,
            enTableau: true,
            entetesTexte: enteteTexte,
            mots: w.mots,
            annees: w.annees,
            kt: ktLigne,
          });
          const extrait = (enteteCells.length ? enteteJoint.slice(0, 600) + ' // ' : '') + b.texte.slice(0, 2000);
          ajouter(b, v, extrait, note, enteteCells, w.phrase + ' ' + enteteTexte, (enteteJoint.slice(0, 300) + ' // ' + w.phrase).replace(/\s+/g, ' ').trim().slice(0, CONTEXTE_REGLES_MAX));
        }
      }
    }
  };
  // Ordre de traitement : paragraphes de prose d'abord (là sont les objectifs), puis lignes de tableau, puis blocs « denses »
  // (des dizaines de valeurs : tableau aplati, annexe chiffrée). Ni un grand tableau ni un bloc dense ne peuvent épuiser le
  // budget de valeurs notées avant la prose.
  const tableaux = [];
  const denses = [];
  for (const b of blocs) {
    if (b.type === 'ligne_tableau') tableaux.push(b);
    else if (b.type === 'paragraphe' && (b.texte.match(RE_DENSE) || []).length > SEUIL_DENSE) denses.push(b);
    else traiterBloc(b);
  }
  for (const b of tableaux) traiterBloc(b);
  for (const b of denses) traiterBloc(b);
  const res = [...meilleurs.values()].sort((a, b) => b.score - a.score || a.position.bloc - b.position.bloc);
  if (res.length > MAX_CANDIDATS_EXTRAITS) res.length = MAX_CANDIDATS_EXTRAITS;
  res.forEach((c, i) => (c.id = 'c' + (i + 1)));
  return { blocs, candidats: res, exclus, limites };
}
