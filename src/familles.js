// Familles de métriques : normalise les synonymes (CAGR de ventes = croissance du CA ; « marge » core/opérationnelle =
// marge opérationnelle) pour comparer des versions successives d'un même objectif et décider si une métrique est « connue ».

const RE_CA = /(?<![A-Za-z])(?:revenues?|net\s+sales|sales|turnover|top[\s-]?line|chiffre\s+d['’]affaires|Umsatz|Ums[äa]tze|ventas|ingresos)(?![A-Za-z])/i;
const RE_AUTRE_AGREGAT = /(?<![A-Za-z])(?:EPS|earnings|net\s+income|EBITDA|EBIT|free\s+cash|FCF|dividends?|b[ée]n[ée]fices?|r[ée]sultat|BPA|profit)(?![A-Za-z])/i;
const RE_MARGE_OPE = /(?<![A-Za-z])(?:core|operating|operational|EBIT|op[ée]rationnelle|d['’]exploitation|Betriebs)/i;

/** Familles explicites (valeurs possibles de famille()). */
export const FAMILLES = ['chiffre_affaires', 'croissance_ca', 'marge_operationnelle', 'marge_brute', 'marge_ebitda', 'marge_nette', 'ebitda', 'ebit', 'bpa', 'fcf', 'resultat_net', 'roic'];

/**
 * Famille d'un objectif {metrique, extrait}. Retourne null si la métrique est ambiguë (CAGR / croissance sans
 * indication de chiffre d'affaires, « marge » sans précision) : elle n'est alors pas « connue ».
 */
export function famille(o) {
  const m = o && o.metrique;
  const ex = String((o && o.extrait) || '');
  if (m === 'cagr' || m === 'croissance') {
    if (RE_CA.test(ex) && !RE_AUTRE_AGREGAT.test(ex)) return 'croissance_ca';
    return null;
  }
  if (m === 'marge') return RE_MARGE_OPE.test(ex) ? 'marge_operationnelle' : null;
  return FAMILLES.includes(m) ? m : null;
}

/** Famille servant à comparer des versions : la famille connue, sinon la métrique brute (comparaison à l'identique). */
export function cleFamille(o) {
  return famille(o) || (o && o.metrique) || '';
}

/** Métrique connue = famille explicite. */
export function metriqueConnue(o) {
  return famille(o) !== null;
}

/**
 * Année de fin de l'objectif : annee_cible, sinon début du document + dernier nombre d'années de l'horizon
 * (« 3-5 years » -> année du document + 5), sinon null (horizon vague : « mid-term »).
 */
export function anneeFin(o) {
  if (o.annee_cible) return o.annee_cible;
  const h = String(o.horizon || '');
  const nb = h.match(/\d+/g);
  const date = o.source && o.source.date;
  if (nb && date && /^\d{4}/.test(date)) {
    const n = Number(nb[nb.length - 1]);
    if (n > 0 && n < 50) return Number(date.slice(0, 4)) + n;
  }
  return null;
}
