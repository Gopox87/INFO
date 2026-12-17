// Règles déterministes (sans IA) appliquées aux objectifs : horizon, marché, rattachement du chiffre à la métrique,
// chiffre réalisé / passé, année cible absente du texte, doublons, scénarios, versions plus récentes.
// Les données récupérées restent inertes : ce module ne fait que lire des chaînes et comparer.

import { cleFamille } from './familles.js';
import { nombresPresents, cleNombre } from './nombres.js';

const L = 'A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF';
const re = (src, flags = 'i') => new RegExp(src.replace(/\{L\}/g, L), flags);

// Raisons journalisées (valeurs stables, reprises telles quelles dans RESUME.md).
export const RAISON_HORIZON = 'horizon court';
export const RAISON_MARCHE = 'marché';
export const RAISON_FINANCEMENT = 'financement';
export const RAISON_NON_LIEE = 'métrique non liée';
export const RAISON_REALISE = 'réalisé/passé';
export const RAISON_ANNEE = 'année absente du texte';
export const RAISON_SCENARIO = 'scénario';
export const RAISON_DOUBLON = 'doublon';
export const RAISON_CLIMAT = 'climat/risque';
export const RAISON_VALEUR = 'valeur absente du texte';
export const RAISON_TRONQUE = 'contexte tronqué';
export const RAISON_REMPLACE = 'remplacé par une version plus récente';

// ----------------------------------------------------------------------------------------- outils texte

/** Découpe en mots (avec positions) ; un mot qui se termine par . ; : ! ? ou le puce « • » ferme le segment. */
function mots(texte) {
  const m = [];
  const r = /\S+/g;
  let x;
  while ((x = r.exec(texte)) !== null) m.push({ t: x[0], d: x.index, f: x.index + x[0].length });
  return m;
}
const FIN_SEG = /[.;:!?]$/;
const FIN_CLAUSE = /[.;:!?,]$/;

/** Fenêtre autour du mot i : au plus `n` mots de chaque côté, bornée par la ponctuation forte (et la virgule si `virgule`). */
function fenetre(ws, i, n, virgule = false) {
  const fin = virgule ? FIN_CLAUSE : FIN_SEG;
  let lo = i;
  while (lo > 0 && i - lo < n && !fin.test(ws[lo - 1].t) && ws[lo - 1].t !== '•') lo--;
  let hi = i;
  while (hi < ws.length - 1 && hi - i < n && !fin.test(ws[hi].t) && ws[hi + 1].t !== '•') hi++;
  return [lo, hi];
}

const RE_NOMBRE = /(?<![\d.,A-Za-z])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g;

/** Indice du mot qui porte la valeur (en % : suivie d'un « % » ou d'une fourchette en %), ou -1. */
function positionValeur(texte, ws, obj) {
  const cibles = [obj.valeur_min, obj.valeur_max].filter((v) => typeof v === 'number');
  if (!cibles.length) return -1;
  const pct = obj.unite === '%';
  const r = new RegExp(RE_NOMBRE.source, 'g');
  let x;
  while ((x = r.exec(texte)) !== null) {
    const v = Number(x[1].replace(/,/g, ''));
    if (!cibles.some((c) => Math.abs(c - v) < 1e-9)) continue;
    if (pct) {
      const suite = texte.slice(x.index + x[1].length, x.index + x[1].length + 14);
      if (!/^\s?(?:%|percent|(?:-|–|to)\s?\d+(?:\.\d+)?\s?%)/i.test(suite)) continue;
    }
    const k = ws.findIndex((w) => x.index >= w.d && x.index < w.f);
    if (k >= 0) return k;
  }
  return -1;
}

/** Indices de mots des occurrences d'une regex dans [lo, hi]. */
function occurrences(texte, ws, lo, hi, regex) {
  const r = new RegExp(regex.source, 'gi');
  const sous = texte.slice(ws[lo].d, ws[hi].f);
  const base = ws[lo].d;
  const res = [];
  let x;
  while ((x = r.exec(sous)) !== null) {
    if (x[0].length === 0) {
      r.lastIndex++;
      continue;
    }
    const pos = base + x.index;
    const k = ws.findIndex((w, idx) => idx >= lo && idx <= hi && pos >= w.d && pos < w.f);
    if (k >= 0) res.push(k);
  }
  return res;
}

const anneeDe = (date) => (date && /^\d{4}/.test(String(date)) ? Number(String(date).slice(0, 4)) : null);

// ----------------------------------------------------------------------------------------- vocabulaires

// Marché / secteur / dépense du secteur / demande / TAM.
const RE_MARCHE_LOC = re(
  "(?<![{L}])(?:(?:semi(?:conductors?)?|pharma(?:ceutical)?|drug|global|industry)\\s+(?:sales|market|industry|spending)|(?:end[\\s-]+)?markets?|industry|industries|sector|spending|wafers?|demand|TAM|SAM|SOM|total\\s+addressable|serviceable\\s+(?:addressable|available)|addressable|march[ée]s?|Markt)(?![{L}])"
);
const RE_CAPITAL_MARKETS = /capital\s+markets?(?:\s+day)?|stock\s+markets?|financial\s+markets?|marchés\s+de\s+capitaux/gi;
// Sujet « nous » seul : ne suffit pas à lever un doute de marché (« we expect semi sales to grow… »).
const RE_NOUS = re("(?<![{L}])(?:we|us)(?![{L}])");
// Possessif : n'a de poids que devant une métrique (« our revenue »).
const RE_NOTRE = re("(?<![{L}])(?:our|ours|notre|nos|unser(?:e|en)?|the\\s+company['’]s|company['’]s|group['’]s)(?![{L}])");
const RE_ENTREPRISE_FORTE = re("(?<![{L}])(?:total\\s+company|the\\s+company|the\\s+group|le\\s+groupe)(?![{L}])");

// Mots de métrique (rattachement du chiffre) par métrique de l'objectif.
const MOTS_METRIQUE = {
  chiffre_affaires: "revenues?|net\\s+sales|sales|turnover|top[\\s-]?line|chiffre\\s+d['’]affaires|Umsatz|ingresos|ventas",
  croissance: 'growth|grow|grows|growing|CAGR|TCAC|croissance|expansion|Wachstum',
  cagr: 'growth|grow|grows|growing|CAGR|TCAC|croissance|expansion|Wachstum',
  marge_brute: 'margins?|marges?|GM',
  marge_ebitda: 'margins?|marges?',
  marge_operationnelle: 'margins?|marges?',
  marge_nette: 'margins?|marges?',
  marge: 'margins?|marges?',
  ebitda: 'EBITDA',
  ebit: 'EBIT',
  bpa: "EPS|earnings|b[ée]n[ée]fices?|BPA",
  fcf: "free\\s+cash|FCF|cash[\\s-]*flow",
  resultat_net: "net\\s+income|net\\s+profit|net\\s+earnings|r[ée]sultat",
  roic: 'ROIC|return\\s+on\\s+invested',
};
// Tous les mots de métrique (ancrage d'un chiffre dans sa phrase), quelle que soit la métrique.
const RE_TOUTE_METRIQUE = re(
  "(?<![{L}])(?:revenues?|net\\s+sales|sales|turnover|growth|grow|grows|CAGR|TCAC|margins?|EBITDA|EBIT|EPS|earnings|income|cash[\\s-]*flow|FCF|ROIC|croissance|marges?|chiffre\\s+d['’]affaires)(?![{L}])"
);

// Financement : taux d'intérêt, marges de crédit, dette (« SOFR plus a margin between 0.575% and 1.20% »). Jamais un objectif.
// Ancres FORTES : excluent à elles seules (mots entiers). « notes » seul n'en est pas une (notes de bas de tableau) : seules
// les obligations (« senior notes », « notes due »).
const RE_FIN_FORT = re(
  "(?<![{L}])(?:loans?|SOFR|LIBOR|EURIBOR|SONIA|credit\\s+(?:facilit(?:y|ies)|agreements?|lines?)|(?:senior|convertible|subordinated|unsecured|secured|promissory|fixed[\\s-]rate|floating[\\s-]rate|term|debt|bond)\\s+notes?|notes\\s+(?:due|payable|offering)|coupons?|indentures?|revolving|revolvers?|(?:plus|over|above|spread\\s+of|\\+)\\s*\\d+(?:\\.\\d+)?\\s*(?:bps|basis\\s+points?)|\\d+(?:\\.\\d+)?\\s*(?:bps|basis\\s+points?)\\s+(?:over|above|plus))(?![{L}])"
);
// Mots FAIBLES : « 4–6 % per annum » est un objectif légitime, « strong customer interest » aussi ; « basis points » seul est un
// écart d'objectif. Ils n'excluent que s'ils côtoient un indice de taux / dette dans la même phrase.
const RE_FIN_FAIBLE = re("(?<![{L}])(?:interest|per\\s+annum|bps|basis\\s+points?)(?![{L}])");
const RE_FIN_TAUX = re("(?<![{L}])(?:rates?|borrow(?:ing|ings|ed|s)?|debts?|bear(?:s|ing)?|lenders?|spreads?|floating|fixed|prime|mortgages?|bonds?)(?![{L}])");
// « Earnings before interest and taxes » : définition de l'EBIT, pas un financement.
const RE_DEF_EBIT = re("before\\s+(?:net\\s+)?interest|interest\\s*,?\\s*(?:and\\s+)?tax(?:es)?|interest\\s*,?\\s*(?:and\\s+)?depreciation");

// Prévisions trimestrielles / à un an.
const RE_TRIM = re(
  "(?<![{L}\\d])(?:next\\s+quarter|(?:first|second|third|fourth|current|coming|last|previous)\\s+quarter|for\\s+the\\s+quarter|quarter[\\s-]over[\\s-]quarter|sequential(?:ly)?|as\\s+provided\\s+on|Q[1-4]|[1-4]Q|(?:fiscal\\s+year|FY)\\s*['’]?\\d{2,4}\\s+(?:outlook|guidance))(?![{L}])"
);

// Chiffre passé ou réalisé.
const RE_REALISE = re(
  "(?<![{L}])(?:exceeded|surpassed|outperformed|achieved|reached|generated|recorded|combined\\s+sales\\s+of|were\\s+up|ended\\s+(?:the\\s+year|up))(?![{L}])"
);
const RE_ANNEE_VENTES = /(?<![\d.,])(20[0-4]\d)\s+(?:net\s+sales|sales|revenues?)(?![A-Za-z])/gi;

// Produit / chiffre de ventes réalisé : « Pluvicto … saw continued growth with USD 1.0 billion in sales, up 261% (cc) ».
const RE_REALISE_PRODUIT = re(
  "(?<![{L}])saw\\s+[^.;]{0,100}?(?:growth|increase|sales)|(?<![{L}])(?:up|down)\\s+\\d+(?:\\.\\d+)?\\s?%\\s*\\((?:cc|cer|usd|constant)|in\\s+sales,\\s+(?:up|down)\\s+\\d"
);
// Libellés de tableaux de résultats historiques.
const RE_TABLE_PASSE = re("(?<![{L}])(?:Actual\\s+growth|CER\\s+growth|Reported\\s+EPS|Reported\\s+growth|%\\s+change|n/m)(?![{L}])");

// Analyse de risque climatique / scénarios climatiques : jamais un objectif financier.
const RE_CLIMAT = re(
  "(?<![{L}])(?:(?:GHG\\s+)?emissions?|pathways?|IEA|(?:announced\\s+pledges|stated\\s+policies|net[\\s-]zero(?:\\s+emissions)?|sustainable\\s+development)\\s+scenario|(?:climate|transition|physical)\\s+(?:scenarios?|risks?|change)|scenario\\s+analys[ie]s|carbon\\s+(?:pricing|tax|price)|net[\\s-]zero|physical\\s+risks?|precipitation|(?:river\\s+|coastal\\s+|flash\\s+)?flood(?:s|ing)?|(?:tropical\\s+)?cyclones?|temperature\\s+(?:rise|increase)|TCFD|climate[\\s-]related|water\\s+stress|heat\\s+stress|sea[\\s-]level)(?![{L}])"
);

// Croissance du groupe exprimée sans mot de chiffre d'affaires (« we aim to achieve mid-single-digit growth »).
// (voir familles.js : classée croissance_ca)

// Objectif présenté comme tel (par opposition à un scénario / une prévision).
const RE_EXPLICITE = re("opportunity\\s+to\\s+achieve|(?<![{L}])(?:targets?|ambitions?|objectives?|goals?|opportunity)(?![{L}])");

// ----------------------------------------------------------------------------------------- horizon

/** Horizon pluriannuel explicite dans le texte : une année >= année du document + 2, ou « 3-5 years » (fin >= 2). */
function horizonExplicite(extrait, annee) {
  if (annee !== null) {
    const r = /(?<![\d.,€$£])(20[2-9]\d|2100)(?!\d)/g;
    let x;
    while ((x = r.exec(extrait)) !== null) if (Number(x[1]) >= annee + 2) return true;
  }
  const m = extrait.match(/(\d+)\s*(?:[-–]|to|à|bis)?\s*(\d+)?\s*(?:years|ans|Jahre|a[ñn]os)/i);
  if (m) {
    const n = Number(m[2] || m[1]);
    if (n >= 2) return true;
  }
  return false;
}

const MOIS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const RE_CA_MOT = re("(?<![{L}])(?:revenues?|net\\s+sales|sales|turnover)(?![{L}])");

/**
 * Texte où chaque période d'années (« 2026-2031 », « 2025 to 2030 », « between 2025 and 2030 ») est remplacée par son année de fin
 * et où la date complète du document (« November 19, 2026 », « 2026-11-19 ») est supprimée.
 */
export function texteSansPeriodes(texte, anneeDoc = null) {
  let t = texte;
  if (anneeDoc !== null) {
    const d = String(anneeDoc);
    t = t.replace(new RegExp('\\b(?:' + MOIS + ')\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+' + d + '(?!\\d)', 'gi'), ' ');
    t = t.replace(new RegExp('\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:' + MOIS + ')\\.?,?\\s+' + d + '(?!\\d)', 'gi'), ' ');
    t = t.replace(new RegExp('(?<![\\d.,])' + d + '-\\d\\d-\\d\\d(?!\\d)', 'g'), ' ');
  }
  const fin = (a, b) => (b.length === 2 ? a.slice(0, 2) + b : b);
  t = t.replace(/between\s+(?:FY\s?)?(20\d\d)\s+and\s+(?:FY\s?)?(20\d\d)(?!\d)/gi, (m, a, b) => b);
  t = t.replace(/(?<![\d.,])(?:FY\s?)?(20\d\d)\s*(?:[-–—]|to|through|until|thru)\s*(?:FY\s?)?(20\d\d|\d\d)(?![\d%])/gi, (m, a, b) => fin(a, b));
  return t;
}

/** Horizon explicite compatible avec l'année cible : « 3-5 years » (année du document + 3..5, ±1) ou « this decade ». */
function horizonCompatible(texte, annee, anneeDoc) {
  if (/(?<![A-Za-z])(?:this|the\s+current|the\s+next|end\s+of\s+the)\s+decade(?![A-Za-z])/i.test(texte) && annee % 10 === 0) return true;
  const m = texte.match(/(\d+)\s*(?:(?:[-–]|to|à|bis)\s*(\d+))?\s*(?:years|ans|Jahre|a[ñn]os)(?![A-Za-z])/i);
  if (m) {
    const lo = Number(m[1]);
    const hi = Number(m[2] || m[1]);
    if (hi >= 2) return anneeDoc === null || (annee >= anneeDoc + lo - 1 && annee <= anneeDoc + hi + 1);
  }
  return false;
}

/** Première suite d'au moins 3 années consécutives décroissantes (« 2023 +81% 2022 n/m 2021 »), passées ; null sinon. */
function suiteAnneesDecroissantes(texte, anneeDoc) {
  const ys = [...texte.matchAll(/(?<![\d.,])(20\d\d)(?!\d)/g)].map((x) => Number(x[1]));
  for (let k = 0; k + 2 < ys.length; k++) {
    if (ys[k] - 1 === ys[k + 1] && ys[k + 1] - 1 === ys[k + 2] && (anneeDoc === null || ys[k] <= anneeDoc)) return ys[k] + ' ' + ys[k + 1] + ' ' + ys[k + 2];
  }
  return null;
}

// ----------------------------------------------------------------------------------------- règle principale

/**
 * Raison d'exclusion d'un objectif (ou candidat) selon des règles déterministes, ou null.
 * @param {{metrique:string, valeur_min?:number|null, valeur_max?:number|null, unite?:string, annee_cible?:number|null, horizon?:string|null, statut?:string}} o
 * @param {string} extrait phrase / segment porteur du chiffre
 * @param {{date?:string|null, nom?:string, symbole?:string}} ctx date du document (YYYY-MM-DD) et noms de l'entreprise
 * @returns {{raison:string, detail:string}|null}
 */
export function raisonFiltre(o, extrait, ctx = {}) {
  // Les règles voient le contexte complet de la phrase (contexte_regles) ; l'extrait affiché peut être plus court.
  const texte = String(ctx.contexte || extrait || '').replace(/\s+/g, ' ').trim();
  const ws = mots(texte);
  const i = ws.length ? positionValeur(texte, ws, o) : -1;
  const anneeDoc = anneeDe(ctx.date);

  // --- 0. financement (intérêts, prêts, SOFR, dette) : jamais un objectif de l'entreprise (phrase du chiffre)
  {
    let seg = texte;
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, false);
      seg = texte.slice(ws[lo].d, ws[hi].f);
    }
    seg = seg.replace(RE_DEF_EBIT, ' ');
    const fort = seg.match(RE_FIN_FORT);
    if (fort) return { raison: RAISON_FINANCEMENT, detail: '« ' + fort[0].trim() + ' »' };
    const faible = seg.match(RE_FIN_FAIBLE);
    const taux = faible && seg.match(RE_FIN_TAUX);
    if (taux) return { raison: RAISON_FINANCEMENT, detail: '« ' + faible[0].trim() + ' » avec « ' + taux[0].trim() + ' »' };
  }

  // --- 5. chiffre réalisé / passé (clause du chiffre, sinon tout l'extrait)
  {
    let seg = texte;
    let large = texte;
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, true);
      seg = texte.slice(ws[lo].d, ws[hi].f);
      const [lo2, hi2] = fenetre(ws, i, 30, false);
      large = texte.slice(ws[lo2].d, ws[hi2].f);
    }
    const m = seg.match(RE_REALISE);
    if (m) return { raison: RAISON_REALISE, detail: '« ' + m[0] + ' »' };
    const prod = seg.match(RE_REALISE_PRODUIT);
    if (prod) return { raison: RAISON_REALISE, detail: 'ventes réalisées « ' + prod[0].trim() + ' »' };
    const tab = large.match(RE_TABLE_PASSE);
    if (tab) return { raison: RAISON_REALISE, detail: 'tableau de résultats passés « ' + tab[0] + ' »' };
    const suite = suiteAnneesDecroissantes(large, anneeDoc);
    if (suite) return { raison: RAISON_REALISE, detail: 'suite d’années décroissantes « ' + suite + ' » (tableau de résultats passés)' };
    if (i >= 0 && anneeDoc !== null) {
      const avant = /(?<![\d.,])(20\d\d)\s*[:(]?\s*$/.exec(texte.slice(Math.max(0, ws[i].d - 14), ws[i].d));
      if (avant && Number(avant[1]) < anneeDoc) return { raison: RAISON_REALISE, detail: 'valeur collée à l’année passée ' + avant[1] };
    }
    const r = new RegExp(RE_ANNEE_VENTES.source, 'gi');
    let y;
    while ((y = r.exec(seg)) !== null) if (anneeDoc !== null && Number(y[1]) < anneeDoc) return { raison: RAISON_REALISE, detail: '« ' + y[0] + ' » (année passée)' };
  }

  // --- 0 bis. analyse de risque climatique / scénarios climatiques
  {
    let seg = texte;
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, false);
      seg = texte.slice(ws[lo].d, ws[hi].f);
    }
    const m = seg.match(RE_CLIMAT);
    if (m) return { raison: RAISON_CLIMAT, detail: '« ' + m[0].trim() + ' »' };
  }

  // --- 1. horizon long terme
  const long = horizonExplicite(texte, anneeDoc);
  if (!long) {
    let seg = texte;
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, false);
      seg = texte.slice(ws[lo].d, ws[hi].f);
    }
    const m = seg.match(RE_TRIM);
    if (m) return { raison: RAISON_HORIZON, detail: 'marqueur trimestriel « ' + m[0] + ' »' };
  }
  if (anneeDoc !== null) {
    if (o.annee_cible) {
      if (o.annee_cible < anneeDoc + 2 && !long) return { raison: RAISON_HORIZON, detail: 'année cible ' + o.annee_cible + ' < ' + (anneeDoc + 2) + ' (document ' + anneeDoc + ')' };
    } else if (o.horizon) {
      const nb = String(o.horizon).match(/\d+/g);
      if (nb && Number(nb[nb.length - 1]) < 2) return { raison: RAISON_HORIZON, detail: 'horizon « ' + o.horizon + ' »' };
    } else return { raison: RAISON_HORIZON, detail: 'ni année cible ni horizon pluriannuel' };
  }

  // --- 2. marché plutôt qu'entreprise
  const noms = [ctx.symbole, ...String(ctx.nom || '').split(/[\s,.]+/)].filter((s) => s && s.length >= 4 && !/^(?:holding|group|corp|corporation|company|inc|plc|ltd|limited|n\.?v\.?|s\.?a\.?|ag|se|ab)$/i.test(s));
  const reNom = noms.length ? new RegExp('(?<![A-Za-z])(?:' + noms.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![A-Za-z])', 'i') : null;
  const sansCM = texte.replace(RE_CAPITAL_MARKETS, (s) => ' '.repeat(s.length));
  const marche = marcheLocal(sansCM, ws, i, o, reNom);
  if (marche) return { raison: RAISON_MARCHE, detail: marche };

  // --- 3. chiffre rattaché à la bonne métrique (même segment, à moins de 8 mots)
  if (i >= 0 && MOTS_METRIQUE[o.metrique]) {
    const [lo, hi] = fenetre(ws, i, 8);
    if (!occurrences(texte, ws, lo, hi, re('(?<![{L}])(?:' + MOTS_METRIQUE[o.metrique] + ')(?![{L}])')).length) return { raison: RAISON_NON_LIEE, detail: 'aucun mot « ' + o.metrique + ' » à moins de 8 mots du chiffre' };
  }
  // --- 5 bis. année cible : doit figurer dans le contexte de la valeur (tous statuts) ou découler d'un horizon explicite.
  // Une période « 2026-2031 », « 2025 to 2030 », « from 2026 to 2031 » ne vaut que par son année de fin ; la date du document
  // (« November 19, 2026 ») n'est jamais l'année cible.
  if (o.annee_cible) {
    const a = o.annee_cible;
    const t2 = texteSansPeriodes(texte, anneeDoc);
    const present = new RegExp('(?<![\\d.,])' + a + '(?!\\d)').test(t2) || new RegExp("(?<![A-Za-z\\d])(?:FY|GJ|AF)\\s?['’]?" + String(a).slice(2) + '(?!\\d)', 'i').test(t2) || new RegExp("['’]" + String(a).slice(2) + '(?!\\d)').test(t2);
    if (!present && !horizonCompatible(texte, a, anneeDoc)) {
      const debut = new RegExp('(?<![\\d.,])' + a + '\\s*(?:[-–—]|to|through|until)\\s*(?:20)?\\d\\d(?!\\d)', 'i').test(texte);
      return { raison: RAISON_ANNEE, detail: 'année cible ' + a + (debut ? ' = début d’une période (l’année cible est l’année de fin)' : ' absente du texte') };
    }
  }

  // --- 5 ter. la valeur retenue doit figurer dans le contexte (« mid-30s » donne 34 et 36)
  {
    const presents = nombresPresents(texte);
    for (const champ of ['valeur_min', 'valeur_max']) {
      const v = o[champ];
      if (typeof v === 'number' && Number.isFinite(v) && !presents.has(cleNombre(v))) return { raison: RAISON_VALEUR, detail: champ + ' = ' + v + ' absente du contexte' };
    }
  }

  // --- 5 ter bis. croissance d'un segment / d'une activité (« The Holistic Lithography business is expected to grow at >15% CAGR »)
  // sans possessif ni sujet groupe : opportunité de segment, pas un objectif clairement rattaché à l'entreprise.
  if ((o.metrique === 'cagr' || o.metrique === 'croissance') && i >= 0) {
    const [lo] = fenetre(ws, i, 14, true);
    const avant = texte.slice(ws[lo].d, ws[i].d);
    const seg = /\bthe\s+(?:(?!our\b|company\b|group\b)[^\s,;.]+\s+){1,5}?(?:business|segment|division|unit|opportunity|franchise)\s+(?:is|are|will|should|could|may)\s+(?:be\s+)?(?:expected\s+to\s+)?(?:grow|expand)/i.exec(avant);
    if (seg && !RE_NOUS.test(avant) && !RE_NOTRE.test(avant) && !RE_ENTREPRISE_FORTE.test(avant)) return { raison: RAISON_MARCHE, detail: 'croissance d’un segment / d’une activité « ' + seg[0].trim() + ' », non rattachée à un objectif du groupe' };
  }

  // --- 5 quater. fragment tronqué (« of a 9% CAGR between 2025-2030 ») sans sujet : on ne sait pas de qui est la croissance
  if ((o.metrique === 'cagr' || o.metrique === 'croissance') && /^[a-z\u00DF-\u00FF]/.test(texte)) {
    const noms0 = [ctx.symbole, ...String(ctx.nom || '').split(/[\s,.]+/)].filter((x) => x && x.length >= 4);
    const sujet = RE_NOUS.test(texte) || RE_NOTRE.test(texte) || RE_ENTREPRISE_FORTE.test(texte) || RE_CA_MOT.test(texte) || noms0.some((n) => new RegExp('(?<![A-Za-z])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z])', 'i').test(texte));
    if (!sujet) return { raison: RAISON_TRONQUE, detail: 'fragment commençant en minuscule, sans sujet (marché ou entreprise ?)' };
  }
  return null;
}

/** Détail de l'exclusion « marché » (ou null). Local : le mot de métrique le plus proche du chiffre et son voisinage. */
function marcheLocal(texte, ws, i, o, reNom) {
  const globalMarche = texte.match(RE_MARCHE_LOC);
  if (!globalMarche) return null;
  if (i >= 0) {
    const [lo, hi] = fenetre(ws, i, 8);
    const marches = occurrences(texte, ws, lo, hi, RE_MARCHE_LOC);
    const metriques = occurrences(texte, ws, lo, hi, RE_TOUTE_METRIQUE).filter((k) => Math.abs(k - i) <= 6);
    // Chiffre de tableau (≥ 4 nombres voisins : « 11.2 15.1 2025 2030 5% 5-8% Growth ») dont la légende est un mot de marché
    // (« Wafer capacity: … ») : sans sujet entreprise hors mention de source (« Source: ASML analysis »), c'est le marché.
    if (metriques.length) {
      const nb = ws.slice(Math.max(0, i - 6), Math.min(ws.length, i + 7)).filter((w) => /^[\p{Sc}~<>≈]?\d[\d.,]*(?:[-–]\d[\d.,]*)?%?\W*$/u.test(w.t)).length;
      if (nb >= 4) {
        const sansSource = texte.replace(/\bSources?\s*:.*$/i, ' ');
        const sujetE = RE_NOUS.test(sansSource) || RE_NOTRE.test(sansSource) || RE_ENTREPRISE_FORTE.test(sansSource) || (reNom && reNom.test(sansSource));
        if (!sujetE) return 'chiffre de tableau avec mot de marché « ' + globalMarche[0] + ' » sans sujet entreprise';
      }
    }
    if (metriques.length) {
      // Un mot de marché accolé (± 3 mots) à une métrique proche du chiffre, sans possessif / nom d'entreprise plus près.
      let meilleur = null;
      for (const km of metriques) {
        for (const mk of marches) {
          const d = Math.abs(mk - km);
          if (d <= 3 && (meilleur === null || d < meilleur.d)) meilleur = { d, mot: ws[mk].t };
        }
      }
      if (meilleur) {
        for (const km of metriques) {
          const [a, b] = [Math.max(lo, km - 3), Math.min(hi, km + 3)];
          const sous = texte.slice(ws[a].d, ws[b].f);
          const possessif = RE_NOTRE.test(sous) || RE_ENTREPRISE_FORTE.test(sous) || (reNom && reNom.test(sous));
          if (possessif) {
            // plus proche que le mot de marché ?
            const mots = occurrences(texte, ws, a, b, re('(?<![{L}])(?:our|ours|notre|nos|company|group|total)(?![{L}])'));
            const dn = mots.length ? Math.min(...mots.map((k) => Math.abs(k - km))) : reNom ? 1 : 99;
            if (dn <= meilleur.d) return null;
          }
        }
        return 'mot de marché « ' + meilleur.mot + ' » accolé à la métrique';
      }
      // « the microchip market will continue to grow in line with a 9% CAGR » : le marché est le sujet du verbe de croissance,
      // même s'il en est à plus de 3 mots (ni possessif ni nom d'entreprise entre les deux).
      const sujet = marcheSujetCroissance(ws, metriques.filter((k) => k <= i));
      if (sujet) return 'mot de marché « ' + sujet + ' » sujet de la croissance';
      return null;
    }
    // Aucune métrique à proximité (chiffre de tableau, « 5-8 % extra wafer capacity ») : un mot de marché proche suffit.
    const proches = marches.filter((k) => Math.abs(k - i) <= 6);
    if (proches.length) return 'mot de marché « ' + ws[proches[0]].t + ' » près du chiffre';
  }
  // Repli (chiffre introuvable ou isolé) : mot de marché dans l'extrait et aucun sujet entreprise nulle part.
  const sujet = RE_NOUS.test(texte) || RE_NOTRE.test(texte) || RE_ENTREPRISE_FORTE.test(texte) || (reNom && reNom.test(texte));
  if (!sujet) return 'mot de marché « ' + globalMarche[0] + ' » sans sujet entreprise';
  return null;
}

const RE_MOT_CROISSANCE = /^(?:grow|grows|growing|growth|CAGR|TCAC|expand|expands|expanding|croissance|Wachstum)\W*$/i;
const RE_MOT_MARCHE = /^(?:markets?|industry|industries|sector|TAM|SAM|SOM|marchés?|Markt)\W*$/i;
const RE_MOT_ENTREPRISE = /^(?:our|ours|notre|nos|unser|unsere|company['’]?s?|group['’]?s?|total)\W*$/i;

/**
 * Mot de marché sujet d'un verbe / nom de croissance : un mot de marché dans les 8 mots qui précèdent « grow / growth / CAGR »
 * (même clause, sans ponctuation forte ni virgule entre les deux), sans possessif ni mot d'entreprise entre eux (ni dans les
 * 2 mots avant le mot de marché). `metriques` = indices des mots de métrique proches du chiffre et qui le précèdent (un mot de croissance qui suit appartient à une autre proposition).
 */
function marcheSujetCroissance(ws, metriques) {
  for (const km of metriques) {
    if (!RE_MOT_CROISSANCE.test(ws[km].t)) continue;
    for (let j = km - 1; j >= 0 && km - j <= 8; j--) {
      if (FIN_CLAUSE.test(ws[j].t) && !RE_MOT_MARCHE.test(ws[j].t)) break;
      if (RE_MOT_ENTREPRISE.test(ws[j].t)) break;
      if (RE_MOT_MARCHE.test(ws[j].t)) {
        const avant = [ws[j - 1], ws[j - 2]].filter(Boolean);
        if (avant.some((w) => RE_MOT_ENTREPRISE.test(w.t))) break;
        return ws[j].t.replace(/\W+$/, '');
      }
      if (j < km - 1 && FIN_CLAUSE.test(ws[j].t)) break;
    }
  }
  return null;
}

// ----------------------------------------------------------------------------------------- doublons / scénarios

const num = (v) => (v === null || v === undefined ? '' : String(v));
const cleValeurs = (o) => [cleFamille(o), num(o.valeur_min), num(o.valeur_max), o.unite || '', o.annee_cible || o.horizon || ''].join('|');

/**
 * Objectifs identiques (même famille, mêmes valeurs, même année) : garde la source la plus récente
 * (à date égale : le « confirmé », puis le premier).
 * @returns {{gardes:[], retires:[{objet, par}]}}
 */
export function dedoublonnerIdentiques(objectifs) {
  const meilleurs = new Map();
  for (const o of objectifs) {
    const k = cleValeurs(o);
    const m = meilleurs.get(k);
    if (!m) meilleurs.set(k, o);
    else if (o.source.date > m.source.date || (o.source.date === m.source.date && m.statut !== 'confirme' && o.statut === 'confirme')) meilleurs.set(k, o);
  }
  const gardes = [];
  const retires = [];
  for (const o of objectifs) {
    const m = meilleurs.get(cleValeurs(o));
    if (m === o) gardes.push(o);
    else retires.push({ objet: o, par: m });
  }
  return { gardes, retires };
}

/**
 * Bornes de scénarios d'un même objectif (même famille, même année, même document, valeurs différentes) :
 * si une seule est présentée comme objectif / « opportunity » / « target », les autres sont des scénarios.
 * @returns {{gardes:[], retires:[{objet, par}]}}
 */
export function departagerScenarios(objectifs) {
  const groupes = new Map();
  for (const o of objectifs) {
    const k = [cleFamille(o), o.unite || '', o.annee_cible || o.horizon || '', o.source.url, o.source.date].join('|');
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(o);
  }
  const retires = [];
  for (const g of groupes.values()) {
    const valeurs = new Set(g.map((o) => num(o.valeur_min) + '..' + num(o.valeur_max)));
    if (valeurs.size < 2) continue;
    const explicites = g.filter((o) => RE_EXPLICITE.test(String(o.extrait || '')));
    if (explicites.length !== 1) continue;
    for (const o of g) if (o !== explicites[0] && num(o.valeur_min) + '..' + num(o.valeur_max) !== num(explicites[0].valeur_min) + '..' + num(explicites[0].valeur_max)) retires.push({ objet: o, par: explicites[0] });
  }
  const out = new Set(retires.map((r) => r.objet));
  return { gardes: objectifs.filter((o) => !out.has(o)), retires };
}

// ----------------------------------------------------------------------------------------- rejeu hors IA

/**
 * Applique toutes les règles à une liste d'objectifs publiés ({..., source:{date,url}, extrait, statut}) :
 * filtres unitaires, doublons identiques, scénarios, puis version plus récente de la même famille.
 * @param {Function} [remplacer] dedoublonnerParDate (injecté : évite une dépendance circulaire avec pipeline.js)
 * @returns {{gardes:[], exclus:[{objet, raison, detail}]}}
 */
export function rejouerObjectifs(objectifs, ctx = {}, remplacer = null) {
  const exclus = [];
  let reste = [];
  for (const o of objectifs) {
    const f = raisonFiltre(o, o.extrait, { ...ctx, date: o.source && o.source.date, contexte: o.contexte_regles });
    if (f) exclus.push({ objet: o, raison: f.raison, detail: f.detail });
    else reste.push(o);
  }
  const d = dedoublonnerIdentiques(reste);
  for (const r of d.retires) exclus.push({ objet: r.objet, raison: RAISON_DOUBLON, detail: 'identique, source plus récente ou équivalente gardée' });
  const s = departagerScenarios(d.gardes);
  for (const r of s.retires) exclus.push({ objet: r.objet, raison: RAISON_SCENARIO, detail: 'autre borne présentée comme objectif' });
  let gardes = s.gardes;
  if (remplacer) {
    const r = remplacer(gardes);
    for (const x of r.remplaces) exclus.push({ objet: x.ancien, raison: RAISON_REMPLACE, detail: x.nouveau.source.date });
    gardes = r.gardes;
  }
  return { gardes, exclus };
}
