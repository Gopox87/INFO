// Familles de métriques : normalise les synonymes (CAGR de ventes = croissance du CA ; « marge » core/opérationnelle =
// marge opérationnelle) pour comparer des versions successives d'un même objectif et décider si une métrique est « connue ».

const RE_CA = /(?<![A-Za-z])(?:revenues?|net\s+sales|sales|turnover|top[\s-]?line|chiffre\s+d['’]affaires|Umsatz|Ums[äa]tze|ventas|ingresos)(?![A-Za-z])/i;
const RE_AUTRE_AGREGAT = /(?<![A-Za-z])(?:EPS|earnings|net\s+income|EBITDA|EBIT|free\s+cash|FCF|dividends?|b[ée]n[ée]fices?|r[ée]sultat|BPA|profit)(?![A-Za-z])/i;
const RE_CC = /(?<![A-Za-z])(?:cc|constant[\s-]+currenc(?:y|ies))(?![A-Za-z])/i;
const RE_NOTRE_CROISSANCE = /(?<![A-Za-z])(?:our|the\s+group['’]?s?|group['’]s|notre|unser(?:e|en)?)\s+(?:key\s+)?(?:growth|CAGR|sales)/i;
// « we aim to achieve mid-single-digit growth » : croissance du groupe (sujet « nous »), pas d'un produit ni du marché.
const RE_CROISSANCE_GROUPE = /(?<![A-Za-z])(?:we|our|the\s+group)\b[^.;]{0,60}?(?:low|mid|high)[\s-]+single[\s-]+digit\s+(?:growth|CAGR)|(?<![A-Za-z])(?:low|mid|high)[\s-]+single[\s-]+digit\s+(?:sales\s+|revenue\s+)?growth\s+(?:for\s+)?(?:the\s+group|overall)/i;
const RE_MARGE_OPE = /(?<![A-Za-z])(?:core|operating|operational|EBIT|op[ée]rationnelle|d['’]exploitation|Betriebs)/i;

/** Familles explicites (valeurs possibles de famille()). */
export const FAMILLES = ['chiffre_affaires', 'croissance_ca', 'marge_operationnelle', 'marge_brute', 'marge_ebitda', 'marge_nette', 'ebitda', 'ebit', 'bpa', 'fcf', 'resultat_net', 'roic', 'roe', 'ratio_cout_revenu', 'fcf_par_action', 'distributions', 'reduction_couts', 'capex', 'croissance_couts_relative', 'croissance_bpa', 'charges_exploitation', 'levier'];

/**
 * Famille d'un objectif {metrique, extrait}. Retourne null si la métrique est ambiguë (CAGR / croissance sans
 * indication de chiffre d'affaires, « marge » sans précision) : elle n'est alors pas « connue ».
 */
export function famille(o) {
  const m = o && o.metrique;
  const ex = String((o && o.extrait) || '');
  if (m === 'cagr' || m === 'croissance') {
    if (RE_CA.test(ex) && !RE_AUTRE_AGREGAT.test(ex)) return 'croissance_ca';
    // « cc CAGR » / « our growth » : croissance à taux de change constants du groupe (sans autre agrégat nommé).
    if (RE_CC.test(ex) && RE_NOTRE_CROISSANCE.test(ex) && !RE_AUTRE_AGREGAT.test(ex)) return 'croissance_ca';
    if (RE_CROISSANCE_GROUPE.test(ex) && !RE_AUTRE_AGREGAT.test(ex)) return 'croissance_ca';
    return null;
  }
  if (m === 'marge') return RE_MARGE_OPE.test(ex) ? 'marge_operationnelle' : null;
  return FAMILLES.includes(m) ? m : null;
}

/** Famille servant à comparer des versions : la famille connue, sinon la métrique brute (comparaison à l'identique). */
export function cleFamille(o) {
  const f = famille(o);
  if (f) return f;
  const m = (o && o.metrique) || '';
  // CAGR et croissance sans famille connue se comparent entre eux (doublons croissance / cagr).
  return m === 'cagr' || m === 'croissance' ? 'croissance?' : m;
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
