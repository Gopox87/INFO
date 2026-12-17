// Normaliseur de nombres.
// Contrainte : compatible Node 18 SANS ICU, sans dépendance. Les classes de
// caractères accentués sont écrites à la main (plages Latin-1).

const L = 'A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF';
const ESP = '[ \u00A0\u202F\u2009]';
const NUM = '(\\d{1,3}(?:' + ESP + '\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)*)';

const DEVISES = [
  ['EUR', /^(?:€|EUR|euros?)$/i],
  ['USD', /^(?:US\$|\$|USD|dollars?)$/i],
  ['GBP', /^(?:£|GBP)$/i],
  ['CHF', /^(?:CHF|francs?)$/i],
  ['SEK', /^SEK$/i],
  ['DKK', /^DKK$/i],
  ['NOK', /^NOK$/i],
];

const CUR_SRC =
  '(?:US\\$|\\$|€|£|(?<![' + L + '])(?:EUR|USD|GBP|CHF|SEK|DKK|NOK|euros?|dollars?|francs?)(?![' + L + ']))';
const MULT_MOTS =
  '(?:trillions?|billions?|bn|bln|milliards?|Milliarden|Mrd|Mds?|millions?|mill[oó]n(?:es)?|mn|mln|Mio|Mill|thousand|M)';
const PCT_SRC =
  '(?:%|per ?cent(?![' + L + '])|percent(?![' + L + '])|pour ?cent(?![' + L + '])|Prozent(?![' + L + '])|por ciento(?![' + L + ']))';

const VALEUR_SRC =
  '(?:(?<cur1>' + CUR_SRC + ')\\s*|(?<![' + L + '\\d.,]))' +
  NUM.replace('(', '(?<num>') +
  '(?:\\s*(?<mot>' + MULT_MOTS + ')\\.?(?![' + L + '])|(?<court>[kKmM])(?![' + L + '])|(?<fois>[x\u00D7])(?![' + L + '\\d]))?' +
  '(?:\\s*(?<pct>' + PCT_SRC + '))?' +
  '(?:\\s*(?<cur2>' + CUR_SRC + ')(?!\\s*\\d))?';

const RE_VALEUR_G = new RegExp(VALEUR_SRC, 'gi');
const RE_VALEUR_Y = new RegExp(VALEUR_SRC, 'yi');
// Connecteurs de fourchette. Les mots sont entourés de bornes (sinon « a » avalerait « and »).
// Les conjonctions (and, et, und, y) n'introduisent une fourchette que précédées de « between / entre / zwischen ».
const RE_CONNECTEUR = new RegExp(
  "\\s*(?:(?<sym>-{1,2}|–|—|‑|‒)|(?<mot>à|a|to|bis|until|jusqu['’]à)(?![" + L + "])|(?<conj>and|et|und|y)(?![" + L + "]))\\s*",
  'yi'
);
const RE_ENTRE = new RegExp("(?<![" + L + "])(?:between|entre|zwischen)\\s*(?:(?:approx(?:imately|\\.)?|about|around|circa|ca\\.|environ|rund)\\s*)?$", 'i');
const RE_NUM_G = new RegExp(NUM, 'g');

// Facteurs et unités affichées.
function echelleDe(mot, court) {
  const m = (mot || court || '').toLowerCase();
  if (!m) return { code: '', facteur: 1 };
  if (/^(trillion)/.test(m)) return { code: 'T', facteur: 1e12 };
  if (/^(billion|bn|bln|milliard|mrd|md)/.test(m)) return { code: 'Md', facteur: 1e9 };
  if (/^(million|mn|mln|mio|mill|m$)/.test(m)) return { code: 'M', facteur: 1e6 };
  if (/^(thousand|k$)/.test(m)) return { code: 'k', facteur: 1e3 };
  return { code: '', facteur: 1 };
}

function deviseDe(sym) {
  if (!sym) return null;
  const s = sym.trim();
  for (const [code, re] of DEVISES) if (re.test(s)) return code;
  return null;
}

/** Arrondit à 10 chiffres significatifs pour comparer proprement. */
export function cleNombre(n) {
  return String(Number(Number(n).toPrecision(10)));
}

/**
 * Parse un nombre brut avec ambiguïté de séparateurs.
 * "1.234,56" et "1,234.56" -> 1234.56 ; "12,5" -> 12.5 ;
 * "1,234" (un seul séparateur, 3 chiffres après) -> 1234 ;
 * "1.234" (point seul) -> 1.234 (décimale, usage anglo-saxon des milliards).
 */
export function parserNombre(brut) {
  const s = String(brut).replace(/[ \u00A0\u202F\u2009]/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const nbV = (s.match(/,/g) || []).length;
  const nbP = (s.match(/\./g) || []).length;
  let dec = null;
  if (nbV && nbP) dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
  else if (nbV > 1 || nbP > 1) dec = null;
  else if (nbV === 1) {
    const i = s.indexOf(',');
    const apres = s.length - i - 1;
    dec = apres === 3 && i <= 3 && s[0] !== '0' ? null : ',';
  } else if (nbP === 1) dec = '.';
  let t = s;
  if (dec) {
    const i = t.lastIndexOf(dec);
    const ent = t.slice(0, i).replace(/[.,]/g, '');
    t = ent + '.' + t.slice(i + 1);
  } else t = t.replace(/[.,]/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function qualificatif(avant) {
  const fin = avant.slice(-40);
  if (/(?:>=?|≥|more than|greater than|higher than|in excess of|north of|over|above|at least|exceed(?:ing|s)?|plus de|supérieur à|mehr als|mindestens|au moins|más de)\s*$/i.test(fin))
    return '>';
  if (/(?:<=?|≤|less than|lower than|smaller than|below|under|up to|no more than|jusqu['’]à|bis zu|moins de|maximum|hasta)\s*$/i.test(fin))
    return '<';
  if (/(?:approx(?:imately|\.)?|about|around|~|circa|ca\.|environ|rund|c\.|aproximadamente|unos)\s*$/i.test(fin))
    return '~';
  return null;
}

function lireValeur(m) {
  const g = m.groups;
  const val = parserNombre(g.num);
  if (val === null) return null;
  const ech = echelleDe(g.mot, g.court);
  return {
    debut: m.index,
    fin: m.index + m[0].length,
    brut: m[0],
    valeur: val,
    echelle: ech.code,
    facteur: ech.facteur,
    pourcentage: !!g.pct,
    fois: !!g.fois,
    devise: deviseDe(g.cur1) || deviseDe(g.cur2),
    aMonnaie: !!(g.cur1 || g.cur2),
  };
}

function estAnneeNue(v) {
  return (
    !v.pourcentage && !v.echelle && !v.aMonnaie && Number.isInteger(v.valeur) && v.valeur >= 1990 && v.valeur <= 2100
  );
}

function assembler(v1, v2, texte) {
  const op = qualificatif(texte.slice(0, v1.debut));
  const pourcentage = v1.pourcentage || (v2 ? v2.pourcentage : false);
  const devise = v1.devise || (v2 ? v2.devise : null);
  let source = null;
  if (v1.echelle && v2 && v2.echelle) source = v1.facteur >= v2.facteur ? v1 : v2;
  else if (v1.echelle) source = v1;
  else if (v2 && v2.echelle) source = v2;
  const facteur = source ? source.facteur : 1;
  const code = source ? source.echelle : '';
  const a1 = v1.valeur * (v1.echelle ? v1.facteur : facteur);
  const a2 = v2 ? v2.valeur * (v2.echelle ? v2.facteur : facteur) : a1;
  let min = a1 / facteur;
  let max = a2 / facteur;
  if (min > max) [min, max] = [max, min];
  min = Number(min.toPrecision(12));
  max = Number(max.toPrecision(12));
  const fois = v1.fois || (v2 ? v2.fois : false);
  const unite = pourcentage ? '%' : code || (fois ? 'x' : 'aucune');
  const res = {
    min,
    max,
    unite,
    devise,
    operateur: op,
    approx: op === '~',
    debut: v1.debut,
    fin: v2 ? v2.fin : v1.fin,
  };
  if (op === '>') res.max = null;
  if (op === '<') {
    res.max = min;
    res.min = null;
  }
  return res;
}

const RE_DIZAINES = new RegExp('(?<![' + L + '])(low|mid|high)[- ](\\d0)s(?![' + L + '])', 'gi');
// « mid-teens » = 14 à 16 %, « low-teens » = 10 à 13 %, « high-teens » = 17 à 19 % (comme mid-30s, high-20s).
const RE_TEENS = new RegExp('(?<![' + L + '])(low|mid|high)[- ]teens(?![' + L + '])', 'gi');
const RE_UNITAIRES = new RegExp('(?<![' + L + '])(low|mid|high)[- ]single[- ]digits?(?![' + L + '])', 'gi');

function approximatifs(texte) {
  const out = [];
  const bornes = { low: [1, 3], mid: [4, 6], high: [7, 9] };
  for (const m of texte.matchAll(RE_DIZAINES)) {
    const base = Number(m[2]);
    const [a, b] = m[1].toLowerCase() === 'low' ? [0, 3] : m[1].toLowerCase() === 'mid' ? [4, 6] : [7, 9];
    const suffixe = /^\s*%/.test(texte.slice(m.index + m[0].length)) ? 1 : 0;
    out.push({
      min: base + a,
      max: base + b,
      unite: '%',
      devise: null,
      operateur: null,
      approx: true,
      debut: m.index,
      fin: m.index + m[0].length + (suffixe ? texte.slice(m.index + m[0].length).match(/^\s*%/)[0].length : 0),
    });
  }
  for (const m of texte.matchAll(RE_TEENS)) {
    const [a, b] = { low: [10, 13], mid: [14, 16], high: [17, 19] }[m[1].toLowerCase()];
    out.push({ min: a, max: b, unite: '%', devise: null, operateur: null, approx: true, debut: m.index, fin: m.index + m[0].length });
  }
  for (const m of texte.matchAll(RE_UNITAIRES)) {
    const [a, b] = bornes[m[1].toLowerCase()];
    out.push({
      min: a,
      max: b,
      unite: '%',
      devise: null,
      operateur: null,
      approx: true,
      debut: m.index,
      fin: m.index + m[0].length,
    });
  }
  return out;
}

/**
 * Extrait toutes les valeurs numériques "avec unité" (%, devise, échelle) d'un texte,
 * y compris les fourchettes et les expressions approximatives (mid-30s).
 * Retour : [{min, max, unite, devise, operateur, approx, debut, fin}]
 * Les valeurs sont exprimées dans l'échelle affichée (44 pour "€44bn", unite "Md").
 */
export function extraireValeurs(texte) {
  const res = [];
  RE_VALEUR_G.lastIndex = 0;
  let pos = 0;
  while (pos < texte.length) {
    RE_VALEUR_G.lastIndex = pos;
    const m = RE_VALEUR_G.exec(texte);
    if (!m) break;
    const v1 = lireValeur(m);
    pos = m.index + Math.max(m[0].length, 1);
    if (!v1) continue;
    let v2 = null;
    RE_CONNECTEUR.lastIndex = v1.fin;
    let c = RE_CONNECTEUR.exec(texte);
    // « 44 and 45 » : fourchette seulement après « between X and Y » (sinon deux valeurs distinctes)
    if (c && c.groups.conj && !RE_ENTRE.test(texte.slice(Math.max(0, v1.debut - 30), v1.debut))) c = null;
    if (c) {
      RE_VALEUR_Y.lastIndex = v1.fin + c[0].length;
      const m2 = RE_VALEUR_Y.exec(texte);
      if (m2) {
        const cand = lireValeur(m2);
        const sansUniteChezV1 = !v1.pourcentage && !v1.echelle && !v1.aMonnaie && !v1.fois;
        // Une fourchette relie deux nombres de la MÊME grandeur : « 5 % to $16 billion » n'en est pas une.
        const memeGrandeur = !((v1.pourcentage && cand && (cand.echelle || cand.aMonnaie) && !cand.pourcentage) || (cand && cand.pourcentage && (v1.echelle || v1.aMonnaie) && !v1.pourcentage));
        if (cand && memeGrandeur && !(estAnneeNue(cand) && !sansUniteChezV1) && !estAnneeNue(v1)) {
          // Une fourchette n'a de sens que si au moins une borne porte une unité.
          if (!sansUniteChezV1 || cand.pourcentage || cand.echelle || cand.aMonnaie || cand.fois) {
            v2 = cand;
            if (!v2.devise && v1.devise) v2.devise = v1.devise;
            if (!v1.devise && v2.devise) v1.devise = v2.devise;
          }
        }
      }
    }
    const aUnite = v1.pourcentage || v1.echelle || v1.aMonnaie || v1.fois || (v2 && (v2.pourcentage || v2.echelle || v2.aMonnaie || v2.fois));
    if (!aUnite) continue;
    const r = assembler(v1, v2, texte);
    res.push(r);
    pos = Math.max(pos, r.fin);
  }
  for (const a of approximatifs(texte)) res.push(a);
  res.sort((x, y) => x.debut - y.debut);
  return res;
}

/**
 * Ensemble (de clés normalisées) de tous les nombres présents dans un texte :
 * jetons numériques bruts (toutes interprétations plausibles des séparateurs),
 * valeurs normalisées (min/max affichés) et valeurs dérivées (mid-30s -> 34, 36).
 */
export function nombresPresents(texte) {
  const ens = new Set();
  const ajouter = (n) => {
    if (typeof n === 'number' && Number.isFinite(n)) ens.add(cleNombre(n));
  };
  for (const m of texte.matchAll(RE_NUM_G)) {
    const brut = m[0];
    ajouter(parserNombre(brut));
    const nu = brut.replace(/[ \u00A0\u202F\u2009]/g, '');
    if (/^\d+$/.test(nu)) ajouter(Number(nu));
    if (!(nu.includes(',') && nu.includes('.'))) ajouter(Number(nu.replace(/[.,]/g, '')));
    if ((nu.match(/[.,]/g) || []).length === 1) ajouter(Number(nu.replace(',', '.')));
  }
  for (const v of extraireValeurs(texte)) {
    ajouter(v.min);
    ajouter(v.max);
  }
  return ens;
}

/** Années (1990-2100) présentes dans un texte, sous forme de nombres. */
export function anneesPresentes(texte) {
  const s = new Set();
  for (const m of texte.matchAll(/(?<![\d.,])((?:19[9]\d|20\d\d|2100))(?!\d)/g)) s.add(Number(m[1]));
  return s;
}
