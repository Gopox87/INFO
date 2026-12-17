// Récupération des documents officiels : SEC (EDGAR) et ESEF (filings.xbrl.org).
// Le `fetch` est injectable : les tests n'effectuent AUCUN appel réseau réel.
// Les documents récupérés sont des DONNÉES INERTES (texte), jamais des instructions.

import { avecDelai, DELAI_REQUETE_MS } from './delai.js';

const RE_LIEN_DOC = /^https:\/\/(?:www\.sec\.gov|filings\.xbrl\.org)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*$/;
const RE_API_SEC = /^https:\/\/data\.sec\.gov\/submissions\/CIK\d{10}(?:-submissions-\d{3})?\.json$/;
const RE_API_ESEF = /^https:\/\/filings\.xbrl\.org\/api\/filings\?[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*$/;

export const DELAI_SEC_MS = 150;
export const TAILLE_MAX_DOC = 60 * 1024 * 1024;
/** Fenêtre de recherche SEC : nombre d'années d'historique lues. */
export const FENETRE_ANS = 3;
export const UA_DEFAUT = 'BourseLive-INFO/1.0 (recherche publique)';
export const FORMES_SEC = ['8-K', '6-K', '10-K', '20-F'];
/** Pièces annexes lues par dépôt 8-K/6-K (hors document principal) et taille maximale de chacune. */
export const MAX_PIECES = 10;
export const TAILLE_MAX_PIECE = 15 * 1024 * 1024;

/** User-Agent SEC : variable d'environnement SEC_USER_AGENT, sinon valeur générique. */
export function userAgentSEC(env = process.env) {
  // Les espaces et retours à la ligne (copier-coller) sont ramenés à un seul espace : un en-tête HTTP n'en admet pas.
  const v = env && env.SEC_USER_AGENT ? String(env.SEC_USER_AGENT).split(/\s+/).filter(Boolean).join(' ') : '';
  return v || UA_DEFAUT;
}

/** Seuls les liens https://www.sec.gov/ et https://filings.xbrl.org/ sont retenus. */
export function lienAutorise(url) {
  return typeof url === 'string' && url.length <= 600 && RE_LIEN_DOC.test(url);
}

function urlPermise(url) {
  return lienAutorise(url) || RE_API_SEC.test(url) || RE_API_ESEF.test(url);
}

/**
 * Client HTTP minimal : liste blanche d'URL, délai >= 150 ms entre requêtes SEC,
 * redirections revalidées, taille bornée.
 */
export function creerClient({
  fetch: f = globalThis.fetch,
  userAgent = userAgentSEC(),
  delaiMs = DELAI_SEC_MS,
  dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
  maintenant = () => Date.now(),
  tailleMax = TAILLE_MAX_DOC,
  delaiRequeteMs = DELAI_REQUETE_MS,
} = {}) {
  let derniereSEC = null;
  async function attendreSEC() {
    if (derniereSEC !== null) {
      const ecoule = maintenant() - derniereSEC;
      if (ecoule < delaiMs) await dormir(delaiMs - ecoule);
    }
    derniereSEC = maintenant();
  }
  // mode : 'texte' | 'binaire' | 'texte_borne' (HTML : au-delà de la limite, on garde les premiers octets et on le signale).
  // Le délai couvre toute la requête (redirections et lecture du corps comprises).
  function requete(url, mode = 'texte') {
    return avecDelai(delaiRequeteMs, 'délai dépassé pour ' + String(url).slice(0, 200), (signal) => requeteSansDelai(url, mode, signal));
  }
  async function requeteSansDelai(url, mode, signal) {
    let courant = url;
    for (let saut = 0; saut <= 3; saut++) {
      if (!urlPermise(courant)) throw new Error('URL non autorisée : ' + String(courant).slice(0, 80));
      if (/^https:\/\/(?:www|data)\.sec\.gov\//.test(courant)) await attendreSEC();
      const rep = await f(courant, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: { 'User-Agent': userAgent, 'Accept-Encoding': 'gzip, deflate' },
      });
      if (rep.status >= 300 && rep.status < 400) {
        const loc = rep.headers && rep.headers.get ? rep.headers.get('location') : null;
        if (!loc) throw new Error('redirection sans destination');
        courant = loc.startsWith('/') ? courant.replace(/^(https:\/\/[^/]+).*$/, '$1') + loc : loc;
        continue;
      }
      if (!rep.ok) throw new Error('HTTP ' + rep.status + ' pour ' + courant);
      const tl = rep.headers && rep.headers.get ? Number(rep.headers.get('content-length') || 0) : 0;
      if (mode === 'binaire') {
        if (tl > tailleMax) throw new Error('document trop volumineux');
        const buf = new Uint8Array(await rep.arrayBuffer());
        if (buf.length > tailleMax) throw new Error('document trop volumineux');
        return buf;
      }
      if (mode === 'texte_borne') return lireTexteBorne(rep, tailleMax);
      if (tl > tailleMax) throw new Error('document trop volumineux');
      const t = await rep.text();
      if (t.length > tailleMax) throw new Error('document trop volumineux');
      return t;
    }
    throw new Error('trop de redirections');
  }
  return {
    userAgent,
    texte: (url) => requete(url, 'texte'),
    binaire: (url) => requete(url, 'binaire'),
    /** Texte borné : {texte, tronque}. Au-delà de la limite, seuls les premiers octets sont lus. */
    texteBorne: (url) => requete(url, 'texte_borne'),
    async json(url) {
      return JSON.parse(await requete(url, 'texte'));
    },
  };
}

/** Lit au plus `max` octets de la réponse (flux si disponible), décodés en UTF-8. */
async function lireTexteBorne(rep, max) {
  if (rep.body && typeof rep.body.getReader === 'function') {
    const lecteur = rep.body.getReader();
    const morceaux = [];
    let n = 0;
    let tronque = false;
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      const reste = max - n;
      if (value.length > reste) {
        morceaux.push(value.subarray(0, reste));
        n += reste;
        tronque = true;
        try {
          await lecteur.cancel();
        } catch (e) {
          /* flux déjà fermé */
        }
        break;
      }
      morceaux.push(value);
      n += value.length;
    }
    const tout = new Uint8Array(n);
    let o = 0;
    for (const m of morceaux) {
      tout.set(m, o);
      o += m.length;
    }
    return { texte: new TextDecoder('utf-8').decode(tout), tronque };
  }
  const t = await rep.text();
  return t.length > max ? { texte: t.slice(0, max), tronque: true } : { texte: t, tronque: false };
}

// ---------------------------------------------------------------- conversion

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', euro: '€', pound: '£', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…' };

function decoderEntites(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(n) || n < 32 || n > 0x10ffff) return ' ';
      if (n === 160) return ' ';
      return String.fromCodePoint(n);
    }
    const v = ENTITES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/**
 * Supprime les couples ouvrant…fermant (commentaires, script/style/head/ix:header) en temps linéaire.
 * Un ouvrant sans fermant est laissé tel quel (les balises seront retirées plus loin) ; une recherche de fermant
 * qui a échoué depuis une position échoue pour toute position suivante (pas de rebalayage : pas de O(n²)).
 */
function retirerBlocs(s) {
  const fin = (re) => {
    let echecDepuis = Infinity;
    return (pos) => {
      if (pos >= echecDepuis) return null;
      re.lastIndex = pos;
      const m = re.exec(s);
      if (!m) {
        echecDepuis = pos;
        return null;
      }
      return m.index + m[0].length;
    };
  };
  const fermants = {
    '!--': fin(/-->/g),
    script: fin(/<\/script\s*>/gi),
    style: fin(/<\/style\s*>/gi),
    head: fin(/<\/head\s*>/gi),
    'ix:header': fin(/<\/ix:header\s*>/gi),
  };
  const ouvrants = /<(!--|script\b|style\b|head\b|ix:header\b)/gi;
  const morceaux = [];
  let dernier = 0;
  let m;
  while ((m = ouvrants.exec(s))) {
    const nom = m[1].toLowerCase();
    const f = fermants[nom];
    // Le commentaire se ferme après le « <!-- » (« <!-->» ne ferme pas) ; les autres après le nom de balise.
    const e = f(m.index + m[0].length);
    if (e === null) continue;
    morceaux.push(s.slice(dernier, m.index), ' ');
    dernier = e;
    ouvrants.lastIndex = e;
  }
  morceaux.push(s.slice(dernier));
  return morceaux.join('');
}

/** Retire toutes les balises « <…> » en temps linéaire (un « < » sans « > » ensuite reste du texte). */
function retirerBalises(s, remplacement = ' ') {
  const dernierGt = s.lastIndexOf('>');
  if (dernierGt < 0) return s;
  const morceaux = [];
  let dernier = 0;
  let pos = s.indexOf('<');
  while (pos >= 0 && pos < dernierGt) {
    const gt = s.indexOf('>', pos + 1);
    if (gt < 0) break;
    morceaux.push(s.slice(dernier, pos), remplacement);
    dernier = gt + 1;
    pos = s.indexOf('<', dernier);
  }
  morceaux.push(s.slice(dernier));
  return morceaux.join('');
}

/** Titres <h1>…</h1> -> « # titre » en temps linéaire (un titre non fermé est laissé tel quel). */
function convertirTitres(s) {
  const ouvrant = /<h([1-6])\b[^>]*>/gi;
  // Sans « > » après, `[^>]*` rebalaierait la fin du texte à chaque « <h1 » : on borne la recherche au dernier « > ».
  const src = s.slice(0, s.lastIndexOf('>') + 1);
  const echec = {};
  const morceaux = [];
  let dernier = 0;
  let m;
  while ((m = ouvrant.exec(src))) {
    const n = m[1];
    const debutCorps = m.index + m[0].length;
    if (echec[n] !== undefined && debutCorps >= echec[n]) continue;
    const re = new RegExp('</h' + n + '\\s*>', 'gi');
    re.lastIndex = debutCorps;
    const c = re.exec(s);
    if (!c) {
      echec[n] = debutCorps;
      continue;
    }
    const corps = retirerBalises(s.slice(debutCorps, c.index)).replace(/\s+/g, ' ').trim();
    morceaux.push(s.slice(dernier, m.index), '\n\n' + '#'.repeat(Number(n)) + ' ' + corps + '\n\n');
    dernier = c.index + c[0].length;
    ouvrant.lastIndex = dernier;
  }
  morceaux.push(s.slice(dernier));
  return morceaux.join('');
}

const LETTRE = 'A-Za-z\u00C0-\u00FF';
const RE_JONCTION = new RegExp('([' + LETTRE + '])((?:<\\/?(?:span|font|b|i|u|em|strong|a)\\b[^<>]*>)+)(?=[' + LETTRE + '])', 'gi');

/** Recolle « growt</span><span>h » en « growth » si « growth » figure ailleurs dans le document ; sinon laisse la balise (donc un espace). */
function recollerMotsCoupes(s) {
  let vocabulaire = null;
  const mots = () => {
    if (!vocabulaire) vocabulaire = new Set(retirerBalises(s).toLowerCase().match(new RegExp('[' + LETTRE + ']{2,}', 'g')) || []);
    return vocabulaire;
  };
  const reLettre = new RegExp('[' + LETTRE + ']');
  return s.replace(RE_JONCTION, (m, lettre, balises, offset, src) => {
    let d = offset;
    while (d > 0 && reLettre.test(src[d - 1])) d--;
    let f = offset + m.length;
    while (f < src.length && reLettre.test(src[f])) f++;
    const joint = (src.slice(d, offset) + lettre + src.slice(offset + m.length, f)).toLowerCase();
    return mots().has(joint) ? lettre : m;
  });
}

// Du HTML échappé dans le texte (blocs de texte d'un instance XBRL d'un dépôt complet « .txt » : « &lt;div style=… &gt; ») une fois les entités décodées.
const RE_BALISE_ECHAPPEE = /<\/?(?:span|div|p|td|th|tr|table|tbody|font|br|b|i|u|a|li|ul|ol|h[1-6]|sup|sub|strong|em|style|ix:[a-z]+)\b[^<>]{0,300}>/i;

/** HTML -> texte brut structuré : titres « # », paragraphes séparés, lignes de tableau « a | b ». Temps linéaire. */
export function htmlVersTexte(html) {
  const t = convertirHtml(String(html));
  return RE_BALISE_ECHAPPEE.test(t) ? convertirHtml(t) : t;
}

function convertirHtml(html) {
  let s = html;
  s = retirerBlocs(s);
  // Balises « inline XBRL » (ix:nonNumeric, ix:nonFraction…) : enveloppes invisibles, jamais un séparateur (« $<ix:nonFraction>60 », « 2026</ix:nonNumeric>, »).
  s = s.replace(/<\/?ix:(?:nonnumeric|nonfraction|continuation|exclude)\b[^<>]*>/gi, '');
  // Mot coupé entre deux éléments en ligne (« growt</span><span>h of 5% », « inclu</span><span>de ») : on recolle seulement si le mot
  // reconstitué existe ailleurs dans le document (« growth »), jamais deux mots distincts (« operating</span><span>margin »).
  s = recollerMotsCoupes(s);
  s = convertirTitres(s);
  s = s.replace(/<\/t[dh]\s*>/gi, ' | ');
  s = s.replace(/<\/tr\s*>/gi, '\n');
  s = s.replace(/<\/(?:table)\s*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:p|div|li|ul|ol|section|article|blockquote)\s*>/gi, '\n\n');
  s = retirerBalises(s);
  s = decoderEntites(s);
  s = s.replace(/[ \t\u00A0\u202F]+/g, ' ');
  // nettoyage des lignes de tableau : retire séparateurs vides
  s = s
    .split('\n')
    .map((l) => {
      let t = l.trim();
      if (t.includes('|')) {
        t = t.replace(/\|[\s|]*\|\s*/g, '| ').replace(/^\|\s*/, '').trim();
        if (t.endsWith('|')) t = t.slice(0, -1).trimEnd();
      }
      return t;
    })
    .join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** PDF -> texte via unpdf (import dynamique : non requis pour les tests). */
export const MAX_PAGES_PDF = 400;
export const DELAI_PDF_MS = 120_000;

/** Un PDF de plus de `maxPages` pages est refusé ; l'extraction est bornée par `delaiMs`. */
export async function pdfVersTexte(octets, { importer = () => import('unpdf'), maxPages = MAX_PAGES_PDF, delaiPdfMs = DELAI_PDF_MS } = {}) {
  return avecDelai(delaiPdfMs, 'délai dépassé pour l’extraction du PDF', async () => {
    const { extractText, getDocumentProxy } = await importer();
    const pdf = await getDocumentProxy(new Uint8Array(octets));
    if (Number.isFinite(pdf && pdf.numPages) && pdf.numPages > maxPages) throw new Error('PDF trop long (' + pdf.numPages + ' pages > ' + maxPages + ')');
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text);
  });
}

/** Lit un document : {texte, tronque}. Les PDF trop gros sont refusés ; les HTML trop gros sont tronqués (premiers Mo). */
export async function lireDocument(client, doc, opts = {}) {
  const url = doc.url;
  if (/\.pdf(?:$|\?)/i.test(url)) return { texte: await pdfVersTexte(await client.binaire(url), opts), tronque: false };
  if (typeof client.texteBorne === 'function') {
    const r = await client.texteBorne(url);
    return { texte: htmlVersTexte(r.texte), tronque: r.tronque };
  }
  return { texte: htmlVersTexte(await client.texte(url)), tronque: false };
}

/**
 * Récupère un document SANS le convertir (la conversion est faite dans le worker d'analyse, voir analyse.js) :
 * {genre:'pdf', contenu:Uint8Array} ou {genre:'html', contenu:string, tronque}.
 */
export async function lireDocumentBrut(client, doc) {
  const url = doc.url;
  if (/\.pdf(?:$|\?)/i.test(url)) return { genre: 'pdf', contenu: await client.binaire(url), tronque: false };
  if (typeof client.texteBorne === 'function') {
    const r = await client.texteBorne(url);
    return { genre: 'html', contenu: r.texte, tronque: r.tronque };
  }
  return { genre: 'html', contenu: await client.texte(url), tronque: false };
}

// ----------------------------------------------------------------------- SEC

export function cikSur10(cik) {
  const s = String(cik).replace(/\D/g, '');
  if (!s || s.length > 10) throw new Error('CIK invalide');
  return s.padStart(10, '0');
}

export function jourReference(reference) {
  if (reference instanceof Date) return reference.toISOString().slice(0, 10);
  if (typeof reference === 'string' && /^\d{4}-\d{2}-\d{2}/.test(reference)) return reference.slice(0, 10);
  if (typeof reference === 'number') return new Date(reference).toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

/** Date plancher « AAAA-MM-JJ » = référence moins `ans` années (comparaison de chaînes ISO). */
export function dateDepuis(reference, ans = FENETRE_ANS) {
  const r = jourReference(reference);
  return String(Number(r.slice(0, 4)) - ans).padStart(4, '0') + r.slice(4);
}

// Fichiers d'un dépôt qui ne sont jamais du contenu lisible : XBRL (R1.htm, _lab/_pre/_cal/_def), FilingSummary, index, xsd/xml, images.
const RE_PIECE_TECHNIQUE = /^R\d+\.html?$|_(?:lab|pre|cal|def)\.xml$|^FilingSummary|-index(?:-headers)?\.html?$|^index\.|\.(?:xsd|xml|json|xlsx?|zip|jpe?g|png|gif|svg|css|js)$/i;

/**
 * Pièces lisibles d'un dépôt (index.json) : tous les .htm/.html/.pdf (et .txt seulement s'il n'y a rien d'autre),
 * hors document principal et fichiers techniques. Les pièces « ex99 » passent en premier ; plafond `max`.
 * Une pièce « ex99 » garde le type EX-99 (compatibilité), les autres sont de type PIECE.
 */
export function piecesDepuisIndex(items, principal, max = MAX_PIECES) {
  const lisibles = [];
  const textes = [];
  for (const it of items || []) {
    const nom = String((it && it.name) || '');
    if (!/^[A-Za-z0-9._-]+$/.test(nom) || nom === principal || RE_PIECE_TECHNIQUE.test(nom)) continue;
    const taille = Number(it.size);
    if (Number.isFinite(taille) && taille > TAILLE_MAX_PIECE) continue;
    if (/\.(?:htm|html|pdf)$/i.test(nom)) lisibles.push(nom);
    else if (/\.txt$/i.test(nom)) textes.push(nom);
  }
  const noms = lisibles.length ? lisibles : textes;
  const ex = (n) => (/ex-?99/i.test(n) ? 0 : 1);
  return noms
    .map((n, i) => [n, i])
    .sort((a, b) => ex(a[0]) - ex(b[0]) || a[1] - b[1])
    .slice(0, max)
    .map(([n]) => ({ nom: n, type: /ex-?99/i.test(n) ? 'EX-99' : 'PIECE' }));
}

/** Ajoute à `docs` les dépôts d'un tableau en colonnes (submissions « recent » ou fichier supplémentaire). */
function ajouterDepots(docs, r, c10, { formes, plancher, max, vus }) {
  if (!r || !Array.isArray(r.form)) return;
  for (let i = 0; i < r.form.length && docs.length < max; i++) {
    const brute = r.form[i];
    // Les versions modifiées (« 8-K/A ») sont des dépôts à part entière : on les lit sous leur forme de base.
    const forme = typeof brute === 'string' ? brute.replace(/\/A$/, '') : brute;
    if (!formes.includes(forme)) continue;
    const date = r.filingDate[i];
    if (!date || date < plancher) continue;
    const acc = String(r.accessionNumber[i]);
    if (!/^\d{10}-\d{2}-\d{6}$/.test(acc) || vus.has(acc)) continue;
    const prim = String(r.primaryDocument[i] || '');
    if (!/^[A-Za-z0-9._-]+$/.test(prim)) continue;
    vus.add(acc);
    const base = 'https://www.sec.gov/Archives/edgar/data/' + String(Number(c10)) + '/' + acc.replace(/-/g, '') + '/';
    docs.push({ type: forme, date, url: base + prim, base, principal: prim });
  }
}

/**
 * Liste les dépôts (8-K, 6-K, 10-K, 20-F et leurs versions /A) des `ans` dernières années (date de référence injectable)
 * et leurs pièces annexes.
 *
 * Pagination SEC : « filings.recent » ne contient que les ~1000 derniers dépôts (ou au moins 1 an). Pour un émetteur
 * très actif (AMD : formulaires 4, etc.) un 8-K vieux de plus d'un an (ex. Financial Analyst Day du 2025-11-11) peut être
 * relégué dans « filings.files[] » (CIK##########-submissions-001.json…). Ces fichiers sont chargés dès que leur période
 * (filingTo) recoupe la fenêtre ; un échec de chargement est signalé sur le premier document (erreur_pagination).
 */
export async function listerDocumentsSEC(client, cik, { formes = FORMES_SEC, depuis = null, ans = FENETRE_ANS, reference = null, max = Infinity, exhibits = true, maxPieces = MAX_PIECES } = {}) {
  const c10 = cikSur10(cik);
  const plancher = depuis || dateDepuis(reference, ans);
  const sous = await client.json('https://data.sec.gov/submissions/CIK' + c10 + '.json');
  const f = sous && sous.filings;
  const r = f && f.recent;
  if (!r || !Array.isArray(r.form)) return [];
  const docs = [];
  const vus = new Set();
  const opt = { formes, plancher, max, vus };
  ajouterDepots(docs, r, c10, opt);
  let erreurPagination = null;
  if (Array.isArray(f.files)) {
    for (const fic of f.files) {
      const nom = String((fic && fic.name) || '');
      if (!/^CIK\d{10}-submissions-\d{3}\.json$/.test(nom)) continue;
      // Fichier entièrement antérieur à la fenêtre : inutile (filingTo absent => on charge par prudence).
      if (fic.filingTo && String(fic.filingTo) < plancher) continue;
      try {
        ajouterDepots(docs, await client.json('https://data.sec.gov/submissions/' + nom), c10, opt);
      } catch (e) {
        erreurPagination = 'pagination submissions : ' + String(e && e.message).slice(0, 120);
      }
    }
  }
  if (erreurPagination && docs.length) docs[0].erreur_pagination = erreurPagination;
  docs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (exhibits) {
    const extra = [];
    for (const d of docs.filter((x) => x.type === '8-K' || x.type === '6-K')) {
      try {
        const idx = await client.json(d.base + 'index.json');
        const items = (idx && idx.directory && idx.directory.item) || [];
        for (const p of piecesDepuisIndex(items, d.principal, maxPieces))
          extra.push({ type: p.type, date: d.date, url: d.base + p.nom, base: d.base, parent: d.url });
      } catch (e) {
        d.erreur_exhibits = String(e && e.message);
      }
    }
    docs.push(...extra);
  }
  return docs.filter((d) => lienAutorise(d.url));
}

// ---------------------------------------------------------------------- ESEF

/** Liste les rapports xhtml ESEF d'une entreprise (filtre par LEI, à défaut par nom). */
export async function listerDocumentsESEF(client, { lei = null, nom = null, max = 3 } = {}) {
  if (!lei && !nom) return [];
  const filtre = lei
    ? [{ name: 'entity.identifier', op: 'eq', val: String(lei) }]
    : [{ name: 'entity.name', op: 'ilike', val: '%' + String(nom).replace(/[^A-Za-z0-9\u00C0-\u00FF .&-]/g, '') + '%' }];
  const url =
    'https://filings.xbrl.org/api/filings?filter=' + encodeURIComponent(JSON.stringify(filtre)) + '&sort=-date_added&page[size]=10&include=entity';
  const rep = await client.json(url);
  const docs = [];
  for (const it of (rep && rep.data) || []) {
    const a = it.attributes || {};
    let rapport = a.report_url;
    if (typeof rapport !== 'string' || !/\.x?html?$/i.test(rapport)) continue;
    if (rapport.startsWith('/')) rapport = 'https://filings.xbrl.org' + rapport;
    if (!lienAutorise(rapport)) continue;
    docs.push({ type: 'ESEF', date: String(a.date_added || a.period_end || '').slice(0, 10) || '1970-01-01', url: rapport });
    if (docs.length >= max) break;
  }
  return docs;
}

/** Liste (sans lire le texte) les documents d'une entreprise : SEC (fenêtre `ans`) puis ESEF. */
export async function listerDocuments(client, entreprise, opts = {}) {
  const docs = [];
  if (entreprise.cik) docs.push(...(await listerDocumentsSEC(client, entreprise.cik, opts.sec || {})));
  if (entreprise.lei || (!entreprise.cik && entreprise.nom && opts.esefParNom))
    docs.push(...(await listerDocumentsESEF(client, { lei: entreprise.lei, nom: entreprise.nom, ...(opts.esef || {}) })));
  return docs;
}

/**
 * Récupère documents + texte pour une entreprise de config/entreprises.json.
 * Chaque document : {type, date, url, texte | erreur, tronque?}
 */
export async function recupererDocuments(client, entreprise, opts = {}) {
  const docs = await listerDocuments(client, entreprise, opts);
  const sortie = [];
  for (const d of docs) {
    const o = { type: d.type, date: d.date, url: d.url };
    try {
      const r = await lireDocument(client, d, opts);
      o.texte = r.texte;
      if (r.tronque) o.tronque = true;
    } catch (e) {
      o.erreur = String(e && e.message).slice(0, 200);
    }
    sortie.push(o);
  }
  return sortie;
}
