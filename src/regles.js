// Règles déterministes (sans IA) appliquées aux objectifs : horizon, marché, rattachement du chiffre à la métrique,
// chiffre réalisé / passé, année cible absente du texte, doublons, scénarios, versions plus récentes.
// Les données récupérées restent inertes : ce module ne fait que lire des chaînes et comparer.

import { cleFamille, anneeFin } from './familles.js';
import { nombresPresents, cleNombre, extraireValeurs } from './nombres.js';
import { reconcilierEcriture } from './verification.js';
import { RE_HORIZON, RE_SENSIBILITE, horizonsTextuels, horizonCagrCible, estAnneeDeBase } from './extracteur.js';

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
export const RAISON_QUESTION = 'question/transcription';
export const RAISON_CONTRAT = 'engagement contractuel';
export const RAISON_OPERATION = 'effet d’une opération';
export const RAISON_ANCIEN = 'valeur de départ / ancien objectif';
export const RAISON_ECHU = 'échu';
export const RAISON_AJUSTEMENT = 'ajustement / composante';
export const RAISON_NON_FINANCIER = 'non financier';
export const RAISON_PART = 'part / proportion';
export const RAISON_SENSIBILITE = 'sensibilité / hypothèse';
export const RAISON_VARIATION = 'variation de guidance';

/**
 * Année courante pour la règle « échu » : `ctx.aujourdhui` (Date, timestamp ou « AAAA-MM-JJ », injectable pour les tests),
 * sinon l'horloge du système.
 */
let horloge = () => new Date();
/** Remplace l'horloge par défaut de la règle « échu » (tests) ; sans argument, rétablit l'horloge du système. */
export function definirHorloge(f = null) {
  horloge = typeof f === 'function' ? f : () => new Date();
}

export function anneeCourante(ctx = {}) {
  const a = ctx.aujourdhui;
  if (a instanceof Date && !Number.isNaN(a.getTime())) return a.getUTCFullYear();
  if (typeof a === 'number' && Number.isFinite(a)) return new Date(a).getUTCFullYear();
  if (typeof a === 'string' && /^\d{4}/.test(a)) return Number(a.slice(0, 4));
  return horloge().getUTCFullYear();
}

// ----------------------------------------------------------------------------------------- outils texte

/** Découpe en mots (avec positions) ; un mot qui se termine par . ; : ! ? ou le puce « • » ferme le segment. */
function mots(texte) {
  const m = [];
  const r = /\S+/g;
  let x;
  while ((x = r.exec(texte)) !== null) m.push({ t: x[0], d: x.index, f: x.index + x[0].length });
  return m;
}
const FIN_SEG_RE = /[.;:!?]$/;
const FIN_CLAUSE_RE = /[.;:!?,]$/;
// Abréviations dont le point ne ferme pas la phrase (« 10 % p.a. normalised… », « e.g. », « approx. »).
const ABREV_MOT = /^(?:p\.a\.|p\.s\.|e\.g\.|i\.e\.|vs\.|approx\.|ca\.|c\.|U\.S\.|U\.K\.|no\.|inc\.|corp\.|ltd\.|co\.|etc\.|[A-Za-z]\.)$/i;
const PUCES_SET = new Set([...'•▪￮●◦■○◆▸◾◼']);
const FIN_SEG = { test: (t) => FIN_SEG_RE.test(t) && !ABREV_MOT.test(t) };
const FIN_CLAUSE = { test: (t) => FIN_CLAUSE_RE.test(t) && !ABREV_MOT.test(t) };

/** Fenêtre autour du mot i : au plus `n` mots de chaque côté, bornée par la ponctuation forte (et la virgule si `virgule`). */
function fenetre(ws, i, n, virgule = false) {
  const fin = virgule ? FIN_CLAUSE : FIN_SEG;
  let lo = i;
  while (lo > 0 && i - lo < n && !fin.test(ws[lo - 1].t) && !PUCES_SET.has(ws[lo - 1].t)) lo--;
  let hi = i;
  while (hi < ws.length - 1 && hi - i < n && !fin.test(ws[hi].t) && !PUCES_SET.has(ws[hi + 1].t)) hi++;
  return [lo, hi];
}

const RE_NOMBRE = /(?<![\d.,A-Za-z])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g;

/** Indice du mot qui porte la valeur (en % : suivie d'un « % » ou d'une fourchette en %), ou -1. */
function positionValeur(texte, ws, obj) {
  const cibles = [obj.valeur_min, obj.valeur_max].filter((v) => typeof v === 'number');
  if (!cibles.length) return -1;
  const pct = obj.unite === '%';
  const mot = (pos) => ws.findIndex((w) => pos >= w.d && pos < w.f);
  // 1) la fourchette entière (« 40--50% » : le 40 de « 30–40% » qui précède ne doit pas être pris pour le début) ;
  // 2) un nombre isolé ; 3) une approximation « high-20s » (valeurs 27 à 29).
  if (cibles.length === 2 && cibles[0] !== cibles[1]) {
    const lo = Math.min(...cibles);
    const hi = Math.max(...cibles);
    const rg = new RegExp(RE_NOMBRE.source + '\\s?(?:-{1,2}|–|—|to|à)\\s?' + RE_NOMBRE.source.replace(/^\(\?<!\[\\d\.,A-Za-z\]\)/, ''), 'g');
    let y;
    while ((y = rg.exec(texte)) !== null) {
      const a = Number(y[1].replace(/,/g, ''));
      const b = Number(y[2].replace(/,/g, ''));
      if (Math.abs(a - lo) < 1e-9 && Math.abs(b - hi) < 1e-9) {
        const k = mot(y.index);
        if (k >= 0) return k;
      }
    }
  }
  const r = new RegExp(RE_NOMBRE.source, 'g');
  let x;
  while ((x = r.exec(texte)) !== null) {
    const v = Number(x[1].replace(/,/g, ''));
    if (!cibles.some((c) => Math.abs(c - v) < 1e-9)) continue;
    if (pct) {
      const suite = texte.slice(x.index + x[1].length, x.index + x[1].length + 14);
      if (!/^\s?(?:%|percent|(?:-{1,2}|–|—|to)\s?\d+(?:\.\d+)?\s?%)/i.test(suite)) continue;
    }
    const k = mot(x.index);
    if (k >= 0) return k;
  }
  const ap = /(?<![A-Za-z])(?:low|mid|high)[\s-]*(\d)0s(?![A-Za-z])/gi;
  while ((x = ap.exec(texte)) !== null) {
    const d = Number(x[1]) * 10;
    if (cibles.some((c) => c >= d && c <= d + 9)) {
      const k = mot(x.index);
      if (k >= 0) return k;
    }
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

/** Occurrences d'une regex dans [lo, hi] : indices du premier et du dernier mot de chaque occurrence. */
function occurrencesSpan(texte, ws, lo, hi, regex) {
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
    const d = base + x.index;
    const f = d + x[0].length - 1;
    const k0 = ws.findIndex((w, idx) => idx >= lo && idx <= hi && d >= w.d && d < w.f);
    const k1 = ws.findIndex((w, idx) => idx >= lo && idx <= hi && f >= w.d && f < w.f);
    if (k0 >= 0 && k1 >= 0) res.push([k0, k1]);
  }
  return res;
}

const anneeDe = (date) => (date && /^\d{4}/.test(String(date)) ? Number(String(date).slice(0, 4)) : null);

// ----------------------------------------------------------------------------------------- vocabulaires

// Marché / secteur / dépense du secteur / demande / TAM.
const RE_MARCHE_LOC = re(
  "(?<![{L}])(?:(?:semi(?:conductors?)?|pharma(?:ceutical)?|drug|global|industry)\\s+(?:sales|market|industry|spending)|(?:end[\\s-]+)?markets?|industry|industries|sector|spending|wafers?|demand|TAM|SAM|SOM|total\\s+addressable|serviceable\\s+(?:addressable|available)|addressable|march[ée]s?|Markt|IMF|International\\s+Monetary\\s+Fund|World\\s+Bank|OECD|GDP|(?:global|world|economic)\\s+(?:economic\\s+)?growth|inflation|interest\\s+rates|projects?\\s+global|consensus)(?![{L}])"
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
  ebit: 'EBITA?|operating\\s+(?:profit|income|result)',
  bpa: "EPS|earnings|b[ée]n[ée]fices?|BPA",
  fcf: "free\\s+cash|FCF|cash[\\s-]*flow|generat(?:e|es|ed|ing)|of\\s+cash",
  levier: "net\\s+debt|leverage|gearing|EBITDA|levier|endettement|debt",
  resultat_net: "net\\s+income|net\\s+profit|net\\s+earnings|r[ée]sultat",
  roic: 'ROIC|return\\s+on\\s+invested',
  roe: "ROE|ROTE|ROCET\\s?1|ROTCE|return\\s+on\\s+(?:[A-Za-z]+\\s+){0,3}?(?:equity|CET\\s?1)|rentabilit[ée]\\s+des\\s+capitaux",
  ratio_cout_revenu: "cost[\\s/-]*(?:to[\\s/-]*)?(?:income|revenues?)|efficiency\\s+ratio|C/I|coefficient\\s+d['’]exploitation",
  fcf_par_action: "(?:free\\s+cash[\\s-]*flow|FCF|cash[\\s-]*flow)(?:\\s+growth)?\\s+per[\\s-]*share|FCF\\s*/\\s*share",
  distributions: "distributions?|payout|(?:cash\\s+|capital\\s+)?returns?\\s+to\\s+(?:share|stock)holders|(?:share|stock)holder\\s+returns?|cash\\s+flow\\s+from\\s+operating|CFFO|operating\\s+cash\\s+flow",
  croissance_bpa: 'growth|grow|grows|growing|CAGR|TCAC|EPS|earnings|croissance',
  charges_exploitation: 'operating\\s+(?:expenditure|expenses|costs)|opex|cost\\s+base',
  reduction_couts: "(?:operating\\s+(?:expenditure|expenses|costs)|opex|cost\\s+base)|(?:costs?|expenses?)\\s+(?:reductions?|savings?|cuts?|efficienc(?:y|ies))|savings?|reduc(?:e|ing)\\s+(?:\\w+\\s+)?costs|(?:r[ée]duction|[ée]conomies)\\s+(?:de|des)\\s+co[uû]ts|Kosteneinsparungen",
  capex: "capital\\s+(?:expenditures?|spending)|capex|d[ée]penses\\s+d['’]investissement|Investitionsausgaben",
};
// Tous les mots de métrique (ancrage d'un chiffre dans sa phrase), quelle que soit la métrique.
const RE_TOUTE_METRIQUE = re(
  "(?<![{L}])(?:revenues?|net\\s+sales|sales|turnover|growth|grow|grows|CAGR|TCAC|margins?|EBITDA|EBIT|EPS|earnings|income|cash[\\s-]*flow|FCF|ROIC|ROE|ROTE|ROCET\\s?1|croissance|marges?|chiffre\\s+d['’]affaires|distributions?|savings|capex|capital\\s+expenditures?)(?![{L}])"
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

// Question d'analyste / tournures orales d'une transcription : seule une réponse ou une déclaration de la direction compte.
const RE_ORAL = re(
  "(?<![{L}])(?:you\\s+know|I\\s+mean|kind\\s+of\\s+(?:plan|thing|question|target|number)|what\\s+is\\s+the\\s+kind|I\\s+was\\s+wondering|(?:my|your|a|the\\s+next|a\\s+follow[\\s-]up)\\s+question|Operator|thanks?\\s+for\\s+(?:taking|the\\s+question))(?![{L}])|\\?|(?:^|\\s)Q\\s?:|(?:^|\\s)Analyst\\s?:"
);
// Engagement contractuel envers un tiers (accord de cession, licence) : pas un objectif financier du groupe.
const RE_CONTRAT = re(
  "(?<![{L}])(?:under\\s+the\\s+terms\\s+of\\s+(?:the|this|that|such)\\s+(?:[{L}]+\\s+)?(?:agreement|contract|arrangement|licen[cs]e)|(?:until|when|before)\\s+the\\s+(?:[{L}]+\\s+)?agreement\\s+expires?|pursuant\\s+to\\s+(?:the|this)\\s+(?:[{L}]+\\s+)?agreement|for\\s+a\\s+list\\s+of\\s+(?:specified|certain|selected)\\s+[{L}\\s]{0,30}?(?:ingredients|products|compounds|assets|brands))(?![{L}])"
);
// Effet d'une opération (acquisition, cession) : « This acquisition increases Shell's production CAGR from 1% to 4% ».
const RE_OPERATION = re(
  "(?<![{L}])(?:this|the|that)\\s+(?:acquisition|transaction|deal|merger|divestment|disposal|combination)\\s+(?:[{L}'’]+\\s+){0,2}?(?:increases?|adds?|accelerates?|boosts?|raises?|lifts?|brings?|supports?|will\\s+(?:add|increase|accelerate|boost|support|bring))(?![{L}])"
);
// Croissance d'un volume physique (production, barils) : pas un objectif financier de croissance.
const RE_PHYSIQUE = re("(?<![{L}])(?:production|output|kboe/?d?|boe/?d|barrels?|tonnes?)(?![{L}])");
// Chiffre qualifié par « excluding / including $X » : ajustement ou composante du chiffre principal, pas un objectif distinct.
const RE_AJUSTEMENT_AVANT = re(
  "(?<![{L}])(?:excluding|including|excludes?|includes?|net\\s+of|exclusive\\s+of|inclusive\\s+of|other\\s+than|except(?:\\s+for)?|ex[\\s-]+)\\s+(?:the\\s+)?(?:(?:more|less)\\s+than\\s+|at\\s+least\\s+|up\\s+to\\s+|around\\s+|approximately\\s+|about\\s+|roughly\\s+|~\\s*|c\\.\\s*)?$"
);
// Grandeur non financière (le sujet de la « croissance » n'est ni un chiffre d'affaires ni un résultat).
const RE_NON_FINANCIER = re(
  "(?<![{L}])(?:lives\\s+improved|lives|patients?|users?|subscribers?|employees?|headcount|women|diversity|safety|NPS|net\\s+promoter|customer\\s+satisfaction|engagement|volunteers?|beneficiar(?:y|ies)|students?|children|communities)(?![{L}])"
);
const RE_MOT_FINANCIER = re(
  "(?<![{L}])(?:revenues?|net\\s+sales|sales|turnover|EPS|earnings|income|profits?|EBIT\\w*|cash|FCF|dividends?|margins?|ROIC|ROE|ROTE|costs?|expenses?|savings|capex|chiffre\\s+d['’]affaires)(?![{L}])"
);
// « 90 % of NIKE, Inc.'s revenue growth » : part d'une grandeur, pas un taux de croissance.
const RE_PART_DE = re("^[\\d.,\\s–—$€£-]{0,24}?\\s?(?:%|percent(?:age)?)\\s+(?:of|des?)\\s+[^;]{0,60}?(?<![{L}])(?:revenues?|sales|growth|profits?|earnings|income)(?![{L}])");
// « revenue and cost opportunities of around $0.4bn » : opportunités / synergies, pas le chiffre d'affaires.
// (« revenue opportunity of €44-60bn » au singulier est un objectif de chiffre d'affaires : seuls le pluriel, les synergies et « revenue and cost opportunities » sont visés.)
const RE_OPPORTUNITES = re("(?<![{L}])(?:(?:revenues?|sales)\\s+(?:and|&|/)\\s+costs?\\s+opportunit(?:y|ies)|(?:revenues?|sales)\\s+(?:opportunities|synerg(?:y|ies)|benefits|uplifts?))(?![{L}])");
// Marché fort : « global demand for LNG to rise by 60% », « demand for X to grow ». Le sujet est la demande, pas l'entreprise.
const RE_DEMANDE = re(
  "(?<![{L}])(?:(?:global|world(?:wide)?|overall|total|market|industry|end)\\s+demand|demand\\s+for\\s+(?!our\\b|its\\b|the\\s+company|the\\s+group|[{L}]+['’]s\\s)[^.;,]{1,40}?\\s+(?:to\\s+)?(?:rise|grow|increase|reach|expand|double|climb|exceed))(?![{L}])"
);
// Demande / trafic en sujet de la hausse : « end-user data traffic demand will increase at a CAGR of 22% to 25% ».
const RE_DEMANDE_HAUSSE = re(
  "(?<![{L}])(?:[{L}-]+\\s+){0,3}?demand\\s+(?:will|is\\s+(?:expected|projected|forecast(?:ed)?|set|likely|anticipated)\\s+to|are\\s+(?:expected|projected)\\s+to|to|should|could|may|might)\\s+(?:be\\s+)?(?:[{L}]+\\s+)?(?:rise|grow|increase|reach|expand|double|triple|climb|exceed)(?![{L}])|(?<![{L}])(?:data|network|internet|mobile|end[\\s-]+user)\\s+traffic(?![{L}])"
);
// Valeur de départ : « from 30–40% to 40–50% », « lowered to $20–22 billion … from $22–25 billion ».
const RE_PRECEDE_DE = /(?<![A-Za-z])from(?:\s+(?:approximately|about|around|roughly|circa|c\.|~))?\s*$/i;

// Valeur de départ d'une trajectoire : « Grow from a base of EUR 1.5 billion », « from a baseline of $2bn » (le chiffre est le point de départ, pas la cible).
const RE_BASE_AVANT = re("(?<![{L}])(?:from|off|on|against)\\s+(?:an?\\s+|the\\s+|its\\s+|our\\s+)?(?:(?:current|existing|2\\d{3}|FY\\s?\\d{2,4})\\s+)?(?:base|baseline|starting\\s+point|run[\\s-]?rate)(?:\\s+(?:of|at|level\\s+of))?\\s*(?:around\\s+|about\\s+|approximately\\s+|c\\.\\s*|~\\s*)?(?:(?:US\\$|[$€£]|EUR|USD|GBP|CHF|SEK|DKK|NOK)\\s*)?$");
// Hypothèse introduite par « after investing $3.75 billion of capital expenditure … » : montant déduit / préalable, pas l'objectif.
const RE_APRES_INVEST = re("(?<![{L}])(?:after|net\\s+of|following)\\s+(?:(?:having|further|also)\\s+)?(?:investing|invested|spending|spent|funding|paying|investments?|capex|capital\\s+expenditures?|restructuring)(?:\\s+of)?\\s*(?:around\\s+|about\\s+|approximately\\s+|c\\.\\s*|~\\s*)?(?:(?:US\\$|[$€£]|EUR|USD|GBP|CHF|SEK|DKK|NOK)\\s*)?$");
// Variation d'une guidance : « the Company is lowering its annual net Capex guidance by $1 billion per year » (l'écart, pas un objectif autonome).
// « reduce costs by $2bn » (cible de réduction) n'en est pas une : le complément du verbe doit être une guidance / un objectif / une fourchette.
const RE_VARIATION_AVANT = re(
  "(?<![{L}])(?:lower(?:ing|ed|s)?|rais(?:ing|ed|es?)|reduc(?:ing|ed|es?)|increas(?:ing|ed|es?)|cut(?:ting|s)?|revis(?:ing|ed|es?)|trim(?:ming|med|s)?|upgrad(?:ing|ed|es?)|downgrad(?:ing|ed|es?)|adjust(?:ing|ed|s)?|narrow(?:ing|ed|s)?|widen(?:ing|ed|s)?|boost(?:ing|ed|s)?|tighten(?:ing|ed|s)?)\\s+(?:[{L}'’-]+\\s+){0,6}?(?:guidance|outlook|forecasts?|targets?|ranges?|frameworks?|expectations?)\\s+(?:[{L}'’-]+\\s+){0,3}?by\\s+(?:(?:around|about|approximately|~|c\\.|up\\s+to|at\\s+least|more\\s+than)\\s*)?(?:(?:US\\$|[$€£]|EUR|USD|GBP|CHF|SEK|DKK|NOK)\\s*)?$"
);
// Synergies d'une opération (acquisition, privatisation, fusion) : jamais un objectif autonome de l'entreprise.
const RE_SYNERGIES = re("(?<![{L}])synerg(?:y|ies)(?![{L}])");
// Rappel historique : « (as set in 2023) », « announced in February 2024 » : objectif d'une année passée, remplacé par le cadre en cours.
const RE_RAPPEL_ANNEE = re("(?<![{L}])(?:as|was|were|first|previously|originally)\\s+(?:set|announced|presented|outlined|published|introduced|communicated|laid\\s+out|stated|given|unveiled|defined)(?:\\s+out)?\\s+(?:by\\s+(?:[{L}.&-]+\\s+){1,2}?)?(?:in|at|on|during)\\s+(?:the\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(?:[{L}]+\\s+){0,2}?(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?(20\\d\\d)(?!\\d)");
// Valeur réalisée : verbe passé AVANT la valeur dans sa clause (« delivered a RoTE of 14.8% », « margin was 12.3% »).
const RE_REALISE_AVANT = re(
  "(?<![{L}])(?:delivered|(?<!(?:a|an|the|our|its|and|or|on|of)\\s)reported|posted|recorded|achieved|attained|realised|realized|generated|reached|came\\s+in\\s+at|stood\\s+at|(?:was|were)(?!\\s+(?:to|set|expected|targeted|announced|aiming|planned|intended|raised|increased|lifted|upgraded|revised|updated|confirmed|reiterated|reaffirmed|lowered|reduced|cut)))(?![{L}])"
);
// Marqueur prospectif entre le verbe passé et la valeur : la valeur est alors une cible (« delivered … and target 14% »).
const RE_PROSPECTIF = re("(?<![{L}])(?:targets?|targeted|aims?|expects?|expected|ambitions?|will|would|plans?|planned|intends?|on\\s+track|to\\s+(?:deliver|achieve|reach|generate)|set\\s+(?:out|a)|by\\s+(?:the\\s+end\\s+of\\s+)?(?:fiscal\\s+|FY\\s?)?20\\d\\d)(?![{L}])");
// Période déjà réalisée juste après la valeur : « 14.8% in H126 », « in Q3 2026 », « in the first half ».
const RE_PERIODE_REALISEE = re(
  "^[^.;,]{0,25}?(?<![{L}])(?:in|for|during|over|of)\\s+(?:the\\s+)?(?:(?:H[12]|[12]H|Q[1-4]|[1-4]Q)\\s?['’]?(\\d{2,4})|(?:first|second)\\s+half|(?:first|second|third|fourth)\\s+quarter)(?![{L}\\d])"
);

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
  t = t.replace(/(?<![\d.,])(?:FY\s?)?(20\d\d)\s*(?:-{1,2}|[–—]|to|through|until|thru)\s*(?:FY\s?)?(20\d\d|\d\d)(?![\d%])/gi, (m, a, b) => fin(a, b));
  // Énumération « 2026, 2027 and 2028 » : seule la dernière année vaut.
  t = t.replace(/(?<![\d.,])(?:FY\s?)?20\d\d(?:\s*(?:,\s*(?:and\s+|or\s+)?|and\s+|&\s*)(?:FY\s?)?20\d\d)+(?![\d%])/gi, (m) => [...m.matchAll(/20\d\d/g)].pop()[0]);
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
  // « fiscal 28 » / « FY26 » : exercice écrit sur deux chiffres, ramené à quatre (« fiscal 2028 ») pour les comparaisons d'années.
  const texte = String(ctx.contexte || extrait || '').replace(/\s+/g, ' ').trim().replace(/(?<![A-Za-z\d])((?:fiscal(?:\s+year)?|FY|GJ|AF)\s?['’]?)(\d{2})(?!\d)/gi, '$120$2');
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

  // --- 0 ter. question d'analyste (transcription), engagement contractuel, effet d'une opération : phrase du chiffre
  {
    let seg = texte;
    let segLarge = texte;
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, false);
      seg = texte.slice(ws[lo].d, ws[hi].f);
      const [lo2, hi2] = fenetre(ws, i, 25, false);
      segLarge = texte.slice(ws[lo2].d, ws[hi2].f);
    }
    const q = segLarge.match(RE_ORAL);
    if (q) return { raison: RAISON_QUESTION, detail: 'tournure orale / question « ' + q[0].trim() + ' » (seule une déclaration de la direction compte)' };
    const c = seg.match(RE_CONTRAT);
    if (c) return { raison: RAISON_CONTRAT, detail: 'engagement contractuel « ' + c[0].trim() + ' » (pas un objectif du groupe)' };
    const op = seg.match(RE_OPERATION);
    if (op) return { raison: RAISON_OPERATION, detail: 'effet d’une opération « ' + op[0].trim() + ' », pas un objectif autonome' };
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
    if (i >= 0) {
      // « Barclays delivered a return on tangible equity (RoTE) of 14.8% in H126 » : verbe passé avant la valeur, ou période déjà réalisée
      // juste après elle. L'année cible d'une AUTRE clause (« 2026 and 2028 targets ») ne fait pas de cette valeur une cible.
      const [lo, hi] = fenetre(ws, i, 40, true);
      const avantV = texte.slice(ws[lo].d, ws[i].d);
      const vb = RE_REALISE_AVANT.exec(avantV);
      if (vb && !RE_PROSPECTIF.test(avantV.slice(vb.index + vb[0].length))) return { raison: RAISON_REALISE, detail: 'valeur réalisée « ' + vb[0] + ' » avant le chiffre dans sa clause' };
      const fin = ws[i].f;
      const pr = RE_PERIODE_REALISEE.exec(texte.slice(fin, fin + 60));
      if (pr) {
        let ya = pr[1] ? Number(pr[1]) : null;
        if (ya !== null && ya < 100) ya += 2000;
        if (ya === null || anneeDoc === null || ya <= anneeDoc) return { raison: RAISON_REALISE, detail: 'période déjà réalisée « ' + pr[0].trim().slice(-30) + ' »' };
      }
    }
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
    // « $21 billion in 2025 » (document de 2026) : valeur datée d'une année passée.
    if (i >= 0 && anneeDoc !== null) {
      const apres = /^\s*(?:[A-Za-z]+\s+){0,2}?(?:in|for|during)\s+(?:fiscal\s+|FY\s?)?(20\d\d)(?!\d)(?!\s*(?:-{1,2}|[–—]|to)\s*\d)/i.exec(texte.slice(ws[i].f, ws[i].f + 40));
      if (apres && Number(apres[1]) < anneeDoc) return { raison: RAISON_REALISE, detail: 'valeur datée d’une année passée « ' + apres[0].trim() + ' »' };
    }
    // « from 30–40% to 40–50% », « lowered to $20–22 billion … from $22–25 billion » : valeur de départ / ancien objectif.
    if (i >= 0) {
      const [lo, hi] = fenetre(ws, i, 40, false);
      const sg = texte.slice(ws[lo].d, ws[hi].f);
      const cibles = [o.valeur_min, o.valeur_max].filter((v) => typeof v === 'number');
      const autres = [...sg.matchAll(/(?<![\d.,A-Za-z])(\d+(?:[.,]\d+)*)\s?(?:%|percent|bn|billion|million|mn|m\b)|[$€£]\s?(\d+(?:[.,]\d+)*)/gi)].map((x) => Number((x[1] || x[2]).replace(/,/g, ''))).filter((v) => !cibles.some((c) => Math.abs(c - v) < 1e-9));
      if (RE_PRECEDE_DE.test(texte.slice(0, ws[i].d)) && autres.length) return { raison: RAISON_ANCIEN, detail: 'valeur précédée de « from » : valeur de départ / ancien objectif, une autre valeur est la cible' };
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

  // --- 0 quater. sensibilité / hypothèse comptable, synergies d'une opération, variation de guidance, valeur de départ, hypothèse « after investing »,
  // rappel historique (« as set in 2023 »)
  if (i >= 0) {
    const [lo, hi] = fenetre(ws, i, 40, false);
    const seg = texte.slice(ws[lo].d, ws[hi].f);
    const sens = seg.match(RE_SENSIBILITE);
    if (sens) return { raison: RAISON_SENSIBILITE, detail: 'sensibilité / hypothèse comptable ou carbone « ' + sens[0].trim() + ' », pas un objectif' };
    const [lo2, hi2] = fenetre(ws, i, 14, false);
    const syn = texte.slice(ws[lo2].d, ws[hi2].f).match(RE_SYNERGIES);
    if (syn) return { raison: RAISON_OPERATION, detail: 'synergies d’une opération « ' + syn[0] + ' », pas un objectif autonome' };
    const avantV = texte.slice(Math.max(0, ws[i].d - 140), ws[i].d);
    if (RE_VARIATION_AVANT.test(avantV)) return { raison: RAISON_VARIATION, detail: 'variation d’une guidance (« … by » + valeur) : l’écart n’est pas un objectif autonome' };
    if (RE_BASE_AVANT.test(avantV)) return { raison: RAISON_ANCIEN, detail: 'valeur de départ (« from a base of ») : le chiffre est le point de départ, pas la cible' };
    if (RE_APRES_INVEST.test(avantV)) return { raison: RAISON_AJUSTEMENT, detail: 'montant introduit par « after investing / net of » : hypothèse préalable, pas l’objectif' };
    const rp = RE_RAPPEL_ANNEE.exec(seg);
    if (rp && anneeDoc !== null && Number(rp[1]) < anneeDoc) return { raison: RAISON_ANCIEN, detail: 'rappel historique « ' + rp[0].trim() + ' » (objectif d’une année passée)' };
  }

  // --- ajustement : « excluding $5.7 billion of … », « including more than $3.5 billion savings » (composante du chiffre principal)
  if (i >= 0) {
    const debutAvant = Math.max(0, ws[i].d - 45);
    const m = RE_AJUSTEMENT_AVANT.exec(texte.slice(debutAvant, ws[i].d));
    if (m && extraireValeurs(texte.slice(0, debutAvant + m.index)).length > 0)
      return { raison: RAISON_AJUSTEMENT, detail: 'valeur introduite par « ' + m[0].trim() + ' » : ajustement ou composante du chiffre principal, pas un objectif distinct' };
  }

  // --- 1. horizon long terme
  const long = horizonExplicite(texte, anneeDoc);
  // Horizon textuel : une vraie expression d'horizon (long-term, through the cycle…), jamais un nom propre (« Deepwater Horizon »)
  // ni un point de comparaison (« at the high end of the company's long-term growth model »).
  if (!o.annee_cible && o.horizon && !/\d/.test(o.horizon)) {
    const norm = (x) => String(x).toLowerCase().replace(/[\s-]+/g, '');
    const h = norm(o.horizon);
    const cagr = horizonCagrCible(texte);
    const estExpression = RE_HORIZON.test(o.horizon) || (cagr && norm(cagr) === h);
    if (!estExpression) return { raison: RAISON_HORIZON, detail: 'horizon « ' + o.horizon + ' » : pas une expression d’horizon (nom propre ?)' };
    const toutes = [...texte.matchAll(new RegExp(RE_HORIZON.source, 'gi'))].filter((x) => norm(x[0]) === h);
    if (toutes.length && !horizonsTextuels(texte).some((x) => norm(x[0]) === h) && !(cagr && norm(cagr) === h))
      return { raison: RAISON_HORIZON, detail: 'horizon « ' + o.horizon + ' » : simple point de comparaison dans la phrase, pas l’horizon de l’objectif' };
  }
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

  // Objectif échu : l'année de fin doit être postérieure à l'année courante (horloge injectable : ctx.aujourdhui).
  {
    const courante = anneeCourante(ctx);
    const fin = o.annee_cible || anneeFin({ ...o, source: { date: ctx.date || null } });
    if (fin && fin <= courante) return { raison: RAISON_ECHU, detail: 'année de fin ' + fin + ' <= année courante ' + courante };
  }

  // --- 2. marché plutôt qu'entreprise
  const noms = [ctx.symbole, ...String(ctx.nom || '').split(/[\s,.]+/)].filter((s) => s && s.length >= 4 && !/^(?:holding|group|corp|corporation|company|inc|plc|ltd|limited|n\.?v\.?|s\.?a\.?|ag|se|ab)$/i.test(s));
  const reNom = noms.length ? new RegExp('(?<![A-Za-z])(?:' + noms.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![A-Za-z])', 'i') : null;
  const sansCM = texte.replace(RE_CAPITAL_MARKETS, (s) => ' '.repeat(s.length));
  if (i >= 0) {
    const [lo, hi] = fenetre(ws, i, 14, true);
    const dm = texte.slice(ws[lo].d, ws[hi].f).match(RE_DEMANDE);
    if (dm) return { raison: RAISON_MARCHE, detail: 'demande du marché « ' + dm[0].trim() + ' » (sujet de la hausse), pas l’entreprise' };
    const dh = texte.slice(ws[lo].d, ws[hi].f).match(RE_DEMANDE_HAUSSE);
    if (dh && !/(?<![A-Za-z])(?:our|its|ours|their)(?![A-Za-z])/i.test(dh[0])) return { raison: RAISON_MARCHE, detail: 'demande / trafic du marché « ' + dh[0].trim() + ' » (sujet de la hausse), pas l’entreprise' };
  }
  const marche = marcheLocal(sansCM, ws, i, o, reNom);
  if (marche) return { raison: RAISON_MARCHE, detail: marche };

  // --- 2 bis. montant suivi de « savings » (« a $7.5 billion savings program (Capex + Opex) ») : économies, pas la métrique de l'objectif
  if (i >= 0 && o.metrique !== 'reduction_couts' && o.metrique !== 'charges_exploitation' && ['Md', 'M', 'k', 'T'].includes(o.unite)) {
    const sv = /^\s*(?:billion|million|bn|mn|m)?\s*(?:(?:annual|annualised|annualized|run[\s-]rate|cumulative|cost|gross|net|total)\s+){0,2}(?:savings?|cost\s+reductions?)(?![A-Za-z])/i.exec(texte.slice(ws[i].f, ws[i].f + 50));
    if (sv) return { raison: RAISON_NON_LIEE, detail: 'le montant est suivi de « ' + sv[0].trim() + ' » : économies de coûts, pas ' + o.metrique };
  }

  // --- 3. chiffre rattaché à la bonne métrique (même segment, à moins de 8 mots)
  if (i >= 0 && MOTS_METRIQUE[o.metrique]) {
    // Un libellé de plusieurs mots (« free cash flow per share ») compte s'il se TERMINE à moins de 8 mots du chiffre.
    // « target from $2–3 billion by 2025 to a cumulative $5–7 billion » : la cible hérite du libellé placé avant le « from ».
    let ic = i;
    const mf = /(?<![A-Za-z])from\s+(?:approximately\s+|about\s+|around\s+)?(?![$€£]?20\d\d(?!\d|\s?%|\s?bn|\s?billion))[$€£~]?\d[^.;•▪￮●◦■○◆▸◾◼]{0,80}?\bto\b[^.;•▪￮●◦■○◆▸◾◼]{0,25}$/i.exec(texte.slice(0, ws[i].d));
    if (mf) {
      const kf = ws.findIndex((w) => mf.index >= w.d && mf.index < w.f);
      if (kf >= 0) ic = kf;
    }
    const [lo, hi] = fenetre(ws, ic, 18);
    const reMetrique = re('(?<![{L}])(?:' + MOTS_METRIQUE[o.metrique] + ')(?![{L}])');
    const propres = occurrencesSpan(texte, ws, lo, hi, reMetrique).filter(([k0, k1]) => (k1 >= ic - 8 && k1 <= i + 8) || (k0 <= i + 8 && k0 >= ic - 8));
    // Libellé suivi de deux-points (« Underlying operating expenditure: around $6 billion lower than 2025 to around $16 billion ») :
    // il qualifie tous les chiffres de la phrase qui suit (jusqu'à 16 mots), sans ponctuation forte entre-temps.
    let parLibelle = false;
    if (!propres.length) {
      const lib = occurrencesSpan(texte, ws, 0, ws.length - 1, reMetrique).find(([, k1]) => k1 < ic && /:$/.test(ws[k1].t) && ic - k1 <= 16 && !ws.slice(k1 + 1, ic).some((w) => /[.;!?]$/.test(w.t)));
      if (lib) {
        propres.push(lib);
        parLibelle = true;
      }
    }
    if (!propres.length) return { raison: RAISON_NON_LIEE, detail: 'aucun mot « ' + o.metrique + ' » à moins de 8 mots du chiffre' };
    // Énumération (« 15-20% revenue CAGR, 53% and higher gross margin ») : si la clause du chiffre (entre virgules) nomme une AUTRE
    // métrique et pas la sienne, le chiffre appartient à l'autre.
    const [cl, ch] = fenetre(ws, i, 7, true);
    if (!parLibelle && !propres.some(([k0, k1]) => k1 >= cl && k0 <= ch)) {
      const clause = texte.slice(ws[cl].d, ws[ch].f);
      const groupe = (m) => (m === 'cagr' || m === 'croissance' ? 'croissance' : /^marge/.test(m) ? 'marge' : m);
      for (const [m, src] of Object.entries(MOTS_METRIQUE)) {
        if (groupe(m) === groupe(o.metrique) || m === 'fcf' || m === 'fcf_par_action') continue;
        const x = clause.match(re('(?<![{L}])(?:' + src + ')(?![{L}])'));
        if (x) return { raison: RAISON_NON_LIEE, detail: 'le chiffre est rattaché à « ' + x[0] + ' » (' + m + ') dans sa clause, pas à ' + o.metrique };
      }
    }
  }
  // --- 5 bis. année cible : doit figurer dans le contexte de la valeur (tous statuts) ou découler d'un horizon explicite.
  // Une période « 2026-2031 », « 2025 to 2030 », « from 2026 to 2031 » ne vaut que par son année de fin ; la date du document
  // (« November 19, 2026 ») n'est jamais l'année cible.
  if (o.annee_cible) {
    const a = o.annee_cible;
    if (estAnneeDeBase(texte, a)) return { raison: RAISON_ANNEE, detail: 'année ' + a + ' = année de base du cadre (point de départ), pas une année cible' };
    if (i >= 0) {
      // Année écrite juste après la valeur (« 7 percent by 2030 ») : c'est la sienne ; une autre année (« 5 percent by 2028 and 7 percent by 2030 » -> 2028
      // empruntée à la valeur voisine) n'est pas la cible de cette valeur.
      const apres = texteSansPeriodes(texte.slice(ws[i].f, ws[i].f + 60), anneeDoc);
      const ya = /^[^\d,;.:]{0,25}?(?:by|in|until|through|before|for|to)\s+(?:the\s+end\s+of\s+)?(?:fiscal\s+|FY\s?)?(20\d\d)(?!\d)/i.exec(apres);
      if (ya && Number(ya[1]) !== a)
        return { raison: RAISON_ANNEE, detail: 'année écrite après la valeur : ' + ya[1] + ', pas ' + a + ' (année d’une autre valeur de la phrase)' };
      // « …, and reiterated all 2026 and 2028 targets » : l'année qualifie « targets » placé APRÈS la valeur (qui est un chiffre réalisé), jamais la valeur.
      const occ = [...texte.matchAll(new RegExp('(?<![\\d.,])' + a + '(?!\\d)', 'g'))];
      const emprunte = (m) => m.index > ws[i].d && /^(?:\s*(?:,|and|or|&)\s*(?:fiscal\s+|FY\s?)?20\d\d)*\s+(?:targets?|guidance|ambitions?)(?![A-Za-z])/i.test(texte.slice(m.index + 4, m.index + 60));
      if (occ.length && occ.every(emprunte)) return { raison: RAISON_ANNEE, detail: 'année ' + a + ' = « ' + a + ' targets » placé après la valeur (année de cibles citées, pas celle de la valeur)' };
    }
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

  // --- 5 ter ter. croissance d'un volume physique (« production CAGR of 4% ») : pas un objectif financier de croissance
  if ((o.metrique === 'cagr' || o.metrique === 'croissance') && i >= 0) {
    const [lo, hi] = fenetre(ws, i, 12, true);
    const clause = texte.slice(ws[lo].d, ws[hi].f);
    // « Upstream production: growth of 2% a year » : le libellé placé avant les deux-points qualifie la croissance.
    let etiquette = '';
    if (lo > 0 && /:$/.test(ws[lo - 1].t)) {
      let k = lo - 1;
      while (k > 0 && lo - 1 - k < 5 && !/[.;!?]$/.test(ws[k - 1].t)) k--;
      etiquette = texte.slice(ws[k].d, ws[lo - 1].f);
    }
    const ph = (clause + ' ' + etiquette).match(RE_PHYSIQUE);
    if (ph && !RE_CA_MOT.test(clause + ' ' + etiquette)) return { raison: RAISON_NON_LIEE, detail: 'croissance d’un volume physique « ' + ph[0] + ' », pas un objectif financier' };
    // Grandeur non financière (« Lives Improved growth rate »).
    const nf = clause.match(RE_NON_FINANCIER);
    if (nf && !RE_MOT_FINANCIER.test(clause)) return { raison: RAISON_NON_FINANCIER, detail: 'croissance d’une grandeur non financière « ' + nf[0] + ' »' };
  }
  // --- 5 ter quater. part d'une grandeur (« more than 90% of NIKE, Inc.'s revenue growth ») et opportunités (« revenue and cost opportunities »)
  if (['cagr', 'croissance', 'croissance_bpa', 'chiffre_affaires'].includes(o.metrique) && o.unite === '%' && i >= 0) {
    const part = RE_PART_DE.exec(texte.slice(ws[i].d));
    if (part) return { raison: RAISON_PART, detail: 'part d’une grandeur « ' + part[0].trim().slice(0, 80) + ' », pas un taux de croissance' };
  }
  if (o.metrique === 'chiffre_affaires' && i >= 0) {
    const [lo, hi] = fenetre(ws, i, 10, true);
    const op = texte.slice(ws[lo].d, ws[hi].f).match(RE_OPPORTUNITES);
    if (op) return { raison: RAISON_NON_LIEE, detail: 'opportunités / synergies « ' + op[0].trim() + ' », pas le chiffre d’affaires' };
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
 * (à date égale : le « confirmé », puis le premier). Même famille et mêmes valeurs avec des échéances différentes :
 * fusionnés aussi quand c'est une distribution (ratio sans année cible propre) ou quand l'un des deux n'a qu'un horizon
 * textuel (« through the cycle ») ; on garde la source la plus récente (à date égale : le « confirmé », puis une année explicite).
 * @returns {{gardes:[], retires:[{objet, par}]}}
 */
export function dedoublonnerIdentiques(objectifs) {
  const sansAnnee = (o) => [cleFamille(o), num(o.valeur_min), num(o.valeur_max), o.unite || '', o.devise || ''].join('|');
  const groupes = new Map();
  for (const o of objectifs) {
    const k = sansAnnee(o);
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(o);
  }
  const meilleur = (a, b) => {
    if (b.source.date !== a.source.date) return b.source.date > a.source.date ? b : a;
    if (a.statut !== 'confirme' && b.statut === 'confirme') return b;
    if (a.statut === b.statut && !a.annee_cible && b.annee_cible) return b;
    return a;
  };
  const retire = new Map(); // objet -> garde
  for (const g of groupes.values()) {
    if (g.length < 2) continue;
    const fusion = g.some((o) => !o.annee_cible) || g.every((o) => cleFamille(o) === 'distributions');
    const sousGroupes = new Map();
    for (const o of g) {
      const k = fusion ? 'tout' : cleValeurs(o);
      if (!sousGroupes.has(k)) sousGroupes.set(k, []);
      sousGroupes.get(k).push(o);
    }
    for (const sg of sousGroupes.values()) {
      if (sg.length < 2) continue;
      const m = sg.reduce(meilleur);
      for (const o of sg) if (o !== m) retire.set(o, m);
    }
    // Même famille, mêmes valeurs, même document, années différentes (« 12-14 % » publié 2031 et 2027) : un seul objectif, la fin de période l'emporte.
    const parDocument = new Map();
    for (const o of g) {
      if (retire.has(o) || !o.annee_cible || !o.source) continue;
      if (!parDocument.has(o.source.url)) parDocument.set(o.source.url, []);
      parDocument.get(o.source.url).push(o);
    }
    for (const sg of parDocument.values()) {
      if (sg.length < 2) continue;
      const m = sg.reduce((a, b) => (b.annee_cible > a.annee_cible ? b : a));
      for (const o of sg) if (o !== m) retire.set(o, m);
    }
  }
  const gardes = [];
  const retires = [];
  for (const o of objectifs) {
    if (retire.has(o)) retires.push({ objet: o, par: retire.get(o) });
    else gardes.push(o);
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
  for (let o of objectifs) {
    // Cohérence valeur / unité avec l'écriture du texte (« £15bn » = 15 Md GBP) avant les filtres.
    const rec = reconcilierEcriture(o, o.contexte_regles || o.extrait, o.candidat || null);
    if (rec.action === 'unite_corrigee' || rec.action === 'repli') o = { ...o, ...rec.valeurs };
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
