// Validateur du contrat resultats/<SYM>.json.
// Réutilisable par l'app : compatible Node 18 SANS ICU, sans dépendance.
// Refuse tout ce qui sort du contrat (clés inconnues, URL hors sec.gov / filings.xbrl.org, HTML...).

export const TAILLE_MAX = 64 * 1024;
export const EXTRAIT_MAX = 400;
export const OBJECTIFS_MAX = 60;
export const UNITES = ['Md', 'M', 'k', 'T', '%', 'x', 'aucune'];
export const DEVISES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'DKK', 'NOK'];
export const STATUTS = ['confirme', 'incertain'];
export const TYPES_SOURCE = ['8-K', '6-K', '10-K', '20-F', 'EX-99', 'ESEF', 'autre'];

const RE_URL = /^https:\/\/(?:www\.sec\.gov|filings\.xbrl\.org)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*$/;
const RE_SYMBOLE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RE_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const RE_METRIQUE = /^[a-z][a-z0-9_]{1,39}$/;
// Caractères de contrôle (hors tabulation/retour ligne interdits aussi dans les extraits).
const RE_CTRL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;
const RE_HTML = /<\s*[A-Za-z\/!?]/;

/** Longueur UTF-8 en octets, sans dépendance. */
export function longueurOctets(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export function urlAutorisee(u) {
  return typeof u === 'string' && u.length <= 500 && RE_URL.test(u);
}

function estDateValide(s) {
  if (!RE_DATE.test(s)) return false;
  const m = Number(s.slice(5, 7));
  const j = Number(s.slice(8, 10));
  return m >= 1 && m <= 12 && j >= 1 && j <= 31;
}

function texteSur(s, max) {
  return typeof s === 'string' && s.length > 0 && s.length <= max && !RE_CTRL.test(s) && !RE_HTML.test(s);
}

function nombreOuNull(x) {
  return x === null || (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e15);
}

function cles(o, permises, chemin, erreurs) {
  for (const k of Object.keys(o)) if (!permises.includes(k)) erreurs.push(chemin + ': clé inconnue « ' + String(k).slice(0, 30) + ' »');
}

function validerObjectif(o, i, erreurs) {
  const c = 'objectifs[' + i + ']';
  if (!o || typeof o !== 'object' || Array.isArray(o)) {
    erreurs.push(c + ': doit être un objet');
    return;
  }
  cles(o, ['metrique', 'valeur_min', 'valeur_max', 'unite', 'devise', 'annee_cible', 'horizon', 'statut', 'source', 'extrait'], c, erreurs);
  if (typeof o.metrique !== 'string' || !RE_METRIQUE.test(o.metrique)) erreurs.push(c + '.metrique invalide');
  if (!nombreOuNull(o.valeur_min)) erreurs.push(c + '.valeur_min invalide');
  if (!nombreOuNull(o.valeur_max)) erreurs.push(c + '.valeur_max invalide');
  if (o.valeur_min === null && o.valeur_max === null) erreurs.push(c + ': au moins une valeur requise');
  if (typeof o.valeur_min === 'number' && typeof o.valeur_max === 'number' && o.valeur_min > o.valeur_max)
    erreurs.push(c + ': valeur_min > valeur_max');
  if (!UNITES.includes(o.unite)) erreurs.push(c + '.unite invalide');
  if (o.devise !== null && !DEVISES.includes(o.devise)) erreurs.push(c + '.devise invalide');
  const aAnnee = o.annee_cible !== undefined && o.annee_cible !== null;
  const aHorizon = o.horizon !== undefined && o.horizon !== null;
  if (aAnnee === aHorizon) erreurs.push(c + ': exactement un de annee_cible / horizon requis');
  if (aAnnee && !(Number.isInteger(o.annee_cible) && o.annee_cible >= 2000 && o.annee_cible <= 2100))
    erreurs.push(c + '.annee_cible invalide');
  if (aHorizon && !texteSur(o.horizon, 80)) erreurs.push(c + '.horizon invalide');
  if (!STATUTS.includes(o.statut)) erreurs.push(c + '.statut invalide');
  if (!texteSur(o.extrait, EXTRAIT_MAX)) erreurs.push(c + '.extrait invalide (texte brut, 1 à ' + EXTRAIT_MAX + ' caractères, sans HTML)');
  const s = o.source;
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    erreurs.push(c + '.source manquante');
  } else {
    cles(s, ['type', 'date', 'url'], c + '.source', erreurs);
    if (!TYPES_SOURCE.includes(s.type)) erreurs.push(c + '.source.type invalide');
    if (typeof s.date !== 'string' || !estDateValide(s.date)) erreurs.push(c + '.source.date invalide');
    if (!urlAutorisee(s.url)) erreurs.push(c + '.source.url refusée (https sec.gov / filings.xbrl.org uniquement)');
  }
}

/**
 * @param {string|object} entree JSON texte ou objet déjà parsé
 * @returns {{ok:boolean, erreurs:string[]}}
 */
export function validerResultats(entree) {
  const erreurs = [];
  let obj = entree;
  if (typeof entree === 'string') {
    if (longueurOctets(entree) > TAILLE_MAX) return { ok: false, erreurs: ['taille > 64 Ko'] };
    try {
      obj = JSON.parse(entree);
    } catch {
      return { ok: false, erreurs: ['JSON invalide'] };
    }
  } else {
    let texte;
    try {
      texte = JSON.stringify(entree);
    } catch {
      return { ok: false, erreurs: ['objet non sérialisable'] };
    }
    if (typeof texte !== 'string' || longueurOctets(texte) > TAILLE_MAX) return { ok: false, erreurs: ['taille > 64 Ko'] };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, erreurs: ['racine : objet attendu'] };
  cles(obj, ['version', 'symbole', 'genere_le', 'objectifs'], 'racine', erreurs);
  if (obj.version !== 1) erreurs.push('version doit valoir 1');
  if (typeof obj.symbole !== 'string' || !RE_SYMBOLE.test(obj.symbole)) erreurs.push('symbole invalide');
  if (typeof obj.genere_le !== 'string' || !RE_DATETIME.test(obj.genere_le)) erreurs.push('genere_le invalide (ISO UTC attendu)');
  if (!Array.isArray(obj.objectifs)) erreurs.push('objectifs doit être un tableau');
  else {
    if (obj.objectifs.length > OBJECTIFS_MAX) erreurs.push('trop d’objectifs (max ' + OBJECTIFS_MAX + ')');
    obj.objectifs.slice(0, OBJECTIFS_MAX + 1).forEach((o, i) => validerObjectif(o, i, erreurs));
  }
  return { ok: erreurs.length === 0, erreurs };
}
