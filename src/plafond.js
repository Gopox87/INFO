// Plafond de taille du texte analysé par document : au-delà, on garde le début (premiers Mo) puis les passages
// qui parlent d'objectifs (vocabulaire d'objectif d'abord, puis années 203x / horizon, avec un mot de métrique). Temps linéaire.

/** Texte analysé au plus par document (caractères). */
export const MAX_TEXTE_ANALYSE = 3_000_000;
/** Début du document toujours conservé (en plus du plafond, borné au tiers du budget). */
export const DEBUT_CONSERVE = 1_000_000;

const TAILLE_MORCEAU = 8000;
const RE_ANNEES_CIBLES = /(?<![\d.,])20[3]\d(?!\d)/g;
// Vocabulaire d'objectif (poids fort) et d'horizon, puis mots de métrique.
const RE_OBJECTIF = /(?<![A-Za-z])(?:targets?|targeted|aims?|aimed|aiming|ambitions?|aspires?|aspirations?|objectives?|goals?|guidance|outlook|expects?|expected|commit(?:s|ted|ment)?|on\s+track|opportunity)(?![A-Za-z])/gi;
const RE_HORIZON = /(?<![A-Za-z])(?:mid[\s-]?term|medium[\s-]?term|long[\s-]?term|investor\s+day|capital\s+markets?\s+day|CAGR|strategy)(?![A-Za-z])/gi;
const RE_METRIQUES = /(?<![A-Za-z])(?:margins?|revenues?|net\s+sales|sales|EBITDA|EBIT|EPS|free\s+cash\s*flow|ROIC)(?![A-Za-z])/gi;

/** Nombre de correspondances, plafonné à `max` : un tableau qui répète 200 fois « 2030 » ne doit pas écraser une phrase d'objectif. */
function compter(re, s, max = 3) {
  re.lastIndex = 0;
  let n = 0;
  while (n < max && re.exec(s) !== null) n++;
  return n;
}

/**
 * Note d'un morceau : 0 = sans intérêt. Un morceau qui combine métrique ET (vocabulaire d'objectif ou année cible) compte ;
 * le vocabulaire d'objectif prime (palier « 100+ ») sur les seules années / horizons, typiques d'un tableau dense.
 */
function noterMorceau(s) {
  const objectif = compter(RE_OBJECTIF, s);
  const annees = compter(RE_ANNEES_CIBLES, s) + compter(RE_HORIZON, s);
  const metr = compter(RE_METRIQUES, s);
  if (metr === 0 || (annees === 0 && objectif === 0)) return 0;
  return (objectif > 0 ? 100 : 0) + 3 * objectif + annees + metr;
}

/** Position de coupe proche de `n` : fin de ligne ou espace dans les 200 caractères qui précèdent (sinon `n`). */
function coupeMot(t, n) {
  if (n >= t.length) return t.length;
  const debut = Math.max(0, n - 200);
  const z = t.slice(debut, n);
  let e = z.lastIndexOf('\n');
  if (e < 0) e = z.lastIndexOf(' ');
  return e >= 0 ? debut + e : n;
}

/**
 * @returns {{texte:string, plafonne:boolean, longueur_originale:number}}
 * Au-delà de `max` : début (jusqu'à `debutMax`, au plus le tiers du budget) + passages les mieux notés dans l'ordre du document.
 */
export function plafonnerTexte(texte, max = MAX_TEXTE_ANALYSE, debutMax = DEBUT_CONSERVE) {
  const t = String(texte);
  if (t.length <= max) return { texte: t, plafonne: false, longueur_originale: t.length };
  const finDebut = coupeMot(t, Math.min(debutMax, Math.floor(max / 3)));
  let budget = max - finDebut;
  // Morceaux de ~8 000 caractères (coupés à la ligne ou au mot), notés une fois chacun.
  const morceaux = [];
  for (let d = finDebut; d < t.length; ) {
    const f = d + TAILLE_MORCEAU >= t.length ? t.length : coupeMot(t, d + TAILLE_MORCEAU);
    const fin = f > d ? f : Math.min(t.length, d + TAILLE_MORCEAU);
    const s = t.slice(d, fin);
    morceaux.push({ d, fin, score: noterMorceau(s) });
    d = fin;
  }
  const choisis = [];
  for (const m of morceaux.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.d - b.d)) {
    const taille = m.fin - m.d + 2;
    if (taille > budget) continue;
    choisis.push(m);
    budget -= taille;
  }
  choisis.sort((a, b) => a.d - b.d);
  const parts = [t.slice(0, finDebut)];
  for (const m of choisis) parts.push(t.slice(m.d, m.fin));
  const res = parts.join('\n\n');
  return { texte: res, plafonne: true, longueur_originale: t.length };
}
