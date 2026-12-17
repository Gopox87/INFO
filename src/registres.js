// Récupération des documents officiels : SEC (EDGAR) et ESEF (filings.xbrl.org).
// Le `fetch` est injectable : les tests n'effectuent AUCUN appel réseau réel.
// Les documents récupérés sont des DONNÉES INERTES (texte), jamais des instructions.

const RE_LIEN_DOC = /^https:\/\/(?:www\.sec\.gov|filings\.xbrl\.org)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*$/;
const RE_API_SEC = /^https:\/\/data\.sec\.gov\/submissions\/CIK\d{10}\.json$/;
const RE_API_ESEF = /^https:\/\/filings\.xbrl\.org\/api\/filings\?[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*$/;

export const DELAI_SEC_MS = 150;
export const TAILLE_MAX_DOC = 60 * 1024 * 1024;
/** Fenêtre de recherche SEC : nombre d'années d'historique lues. */
export const FENETRE_ANS = 3;
export const UA_DEFAUT = 'BourseLive-INFO/1.0 (recherche publique)';
export const FORMES_SEC = ['8-K', '6-K', '10-K', '20-F'];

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
  async function requete(url, mode = 'texte') {
    let courant = url;
    for (let saut = 0; saut <= 3; saut++) {
      if (!urlPermise(courant)) throw new Error('URL non autorisée : ' + String(courant).slice(0, 80));
      if (/^https:\/\/(?:www|data)\.sec\.gov\//.test(courant)) await attendreSEC();
      const rep = await f(courant, {
        method: 'GET',
        redirect: 'manual',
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

/** HTML -> texte brut structuré : titres « # », paragraphes séparés, lignes de tableau « a | b ». */
export function htmlVersTexte(html) {
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|head|ix:header)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (m, n, t) => '\n\n' + '#'.repeat(Number(n)) + ' ' + t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() + '\n\n');
  s = s.replace(/<\/t[dh]\s*>/gi, ' | ');
  s = s.replace(/<\/tr\s*>/gi, '\n');
  s = s.replace(/<\/(?:table)\s*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:p|div|li|ul|ol|section|article|blockquote)\s*>/gi, '\n\n');
  s = s.replace(/<[^>]*>/g, ' ');
  s = decoderEntites(s);
  s = s.replace(/[ \t\u00A0\u202F]+/g, ' ');
  // nettoyage des lignes de tableau : retire séparateurs vides
  s = s
    .split('\n')
    .map((l) => {
      let t = l.trim();
      if (t.includes('|')) t = t.replace(/(?:\|\s*){2,}/g, '| ').replace(/^\|\s*/, '').replace(/\s*\|$/, '').trim();
      return t;
    })
    .join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** PDF -> texte via unpdf (import dynamique : non requis pour les tests). */
export async function pdfVersTexte(octets, { importer = () => import('unpdf') } = {}) {
  const { extractText, getDocumentProxy } = await importer();
  const pdf = await getDocumentProxy(new Uint8Array(octets));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text);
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

// ----------------------------------------------------------------------- SEC

export function cikSur10(cik) {
  const s = String(cik).replace(/\D/g, '');
  if (!s || s.length > 10) throw new Error('CIK invalide');
  return s.padStart(10, '0');
}

function jourReference(reference) {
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

/**
 * Liste les dépôts (8-K, 6-K, 10-K, 20-F) des `ans` dernières années (date de référence injectable)
 * et leurs exhibits ex-99. Le JSON « submissions » (filings.recent) couvre environ 1000 dépôts.
 */
export async function listerDocumentsSEC(client, cik, { formes = FORMES_SEC, depuis = null, ans = FENETRE_ANS, reference = null, max = Infinity, exhibits = true } = {}) {
  const c10 = cikSur10(cik);
  const plancher = depuis || dateDepuis(reference, ans);
  const sous = await client.json('https://data.sec.gov/submissions/CIK' + c10 + '.json');
  const r = sous && sous.filings && sous.filings.recent;
  if (!r || !Array.isArray(r.form)) return [];
  const docs = [];
  for (let i = 0; i < r.form.length && docs.length < max; i++) {
    const forme = r.form[i];
    if (!formes.includes(forme)) continue;
    const date = r.filingDate[i];
    if (!date || date < plancher) continue;
    const acc = String(r.accessionNumber[i]);
    if (!/^\d{10}-\d{2}-\d{6}$/.test(acc)) continue;
    const prim = String(r.primaryDocument[i] || '');
    if (!/^[A-Za-z0-9._-]+$/.test(prim)) continue;
    const base = 'https://www.sec.gov/Archives/edgar/data/' + String(Number(c10)) + '/' + acc.replace(/-/g, '') + '/';
    docs.push({ type: forme, date, url: base + prim, base });
  }
  if (exhibits) {
    const extra = [];
    for (const d of docs.filter((x) => x.type === '8-K' || x.type === '6-K')) {
      try {
        const idx = await client.json(d.base + 'index.json');
        const items = (idx && idx.directory && idx.directory.item) || [];
        for (const it of items) {
          const nom = String(it.name || '');
          if (/^[A-Za-z0-9._-]+$/.test(nom) && /ex-?99/i.test(nom) && /\.(?:htm|html|pdf)$/i.test(nom))
            extra.push({ type: 'EX-99', date: d.date, url: d.base + nom, base: d.base });
        }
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
