import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerClient, lienAutorise, htmlVersTexte, listerDocumentsSEC, listerDocumentsESEF, userAgentSEC, UA_DEFAUT, recupererDocuments } from '../src/registres.js';

const rep = (corps, ok = true, status = 200) => ({
  ok, status, headers: { get: () => null },
  text: async () => (typeof corps === 'string' ? corps : JSON.stringify(corps)),
  arrayBuffer: async () => new TextEncoder().encode(String(corps)).buffer,
});

test('liens : uniquement https sec.gov / filings.xbrl.org', () => {
  assert.ok(lienAutorise('https://www.sec.gov/Archives/edgar/data/1/a.htm'));
  assert.ok(lienAutorise('https://filings.xbrl.org/x/y.xhtml'));
  for (const u of ['http://www.sec.gov/a', 'https://sec.gov.evil.com/a', 'https://evil.com/?https://www.sec.gov/', 'ftp://www.sec.gov/a', 'https://www.sec.gov@evil.com/']) assert.equal(lienAutorise(u), false, u);
});

test('User-Agent depuis SEC_USER_AGENT sinon valeur générique', () => {
  assert.equal(userAgentSEC({ SEC_USER_AGENT: 'Test UA' }), 'Test UA');
  assert.equal(userAgentSEC({}), UA_DEFAUT);
  assert.equal(UA_DEFAUT, 'BourseLive-INFO/1.0 (recherche publique)');
});

test('client : délai >= 150 ms entre requêtes SEC, UA envoyé, URL refusée sans appel', async () => {
  let t = 0;
  const pauses = [];
  const appels = [];
  const f = async (url, init) => { appels.push({ url, ua: init.headers['User-Agent'] }); return rep('ok'); };
  const c = creerClient({ fetch: f, userAgent: 'UA-test', maintenant: () => t, dormir: async (ms) => { pauses.push(ms); t += ms; } });
  await c.texte('https://www.sec.gov/a');
  await c.texte('https://www.sec.gov/b');
  assert.deepEqual(pauses, [150]);
  assert.equal(appels[0].ua, 'UA-test');
  await assert.rejects(c.texte('https://evil.example/a'));
  await assert.rejects(c.texte('https://www.sec.gov.evil.com/a'));
  assert.equal(appels.length, 2);
});

test('redirection vers un domaine non autorisé refusée', async () => {
  const f = async () => ({ ok: false, status: 302, headers: { get: (k) => (k === 'location' ? 'https://evil.example/x' : null) } });
  const c = creerClient({ fetch: f, dormir: async () => {} });
  await assert.rejects(c.texte('https://www.sec.gov/a'), /non autorisée/);
});

test('HTML -> texte : titres, paragraphes, tableaux, entités, scripts retirés', () => {
  const h = '<html><head><title>x</title></head><body><script>alert(1)</script><h2>Ambitions &amp; cibles</h2><p>Net sales of &euro;44&#8211;60bn.</p><table><tr><td>Marge</td><td>56 %</td></tr></table></body></html>';
  const t = htmlVersTexte(h);
  assert.ok(t.includes('## Ambitions & cibles'));
  assert.ok(t.includes('Net sales of €44–60bn.'));
  assert.ok(t.includes('Marge | 56 %'));
  assert.ok(!t.includes('alert'));
});

test('SEC : soumissions -> documents + exhibits ex-99 (fetch simulé)', async () => {
  const urls = [];
  const f = async (url) => {
    urls.push(url);
    if (url.startsWith('https://data.sec.gov/submissions/CIK0000000001.json'))
      return rep({ filings: { recent: { form: ['8-K', '10-Q', '20-F'], filingDate: ['2025-02-01', '2025-01-01', '2024-12-01'], accessionNumber: ['0000000001-25-000001', '0000000001-25-000002', '0000000001-24-000003'], primaryDocument: ['a.htm', 'b.htm', 'c.htm'] } } });
    if (url.endsWith('/index.json')) return rep({ directory: { item: [{ name: 'ex99-1.htm' }, { name: 'a.htm' }, { name: '../evil.htm' }] } });
    return rep('<p>By 2030 revenue of €50bn target</p>');
  };
  const c = creerClient({ fetch: f, dormir: async () => {} });
  const docs = await listerDocumentsSEC(c, '1');
  assert.deepEqual(docs.map((d) => d.type), ['8-K', '20-F', 'EX-99']);
  assert.ok(docs.every((d) => lienAutorise(d.url)));
  assert.ok(docs[2].url.endsWith('/000000000125000001/ex99-1.htm'));
  const complet = await recupererDocuments(c, { symbole: 'X', cik: '1' });
  assert.ok(complet[0].texte.includes('By 2030'));
  assert.ok(urls.every((u) => /^https:\/\/(www|data)\.sec\.gov\//.test(u)));
});

test('ESEF : filtre LEI, rapports xhtml uniquement, liens autorisés', async () => {
  let vu;
  const f = async (url) => {
    vu = url;
    return rep({ data: [{ attributes: { report_url: '/LEI123/2024-12-31/r.xhtml', date_added: '2025-03-01 10:00:00' } }, { attributes: { report_url: 'https://evil.example/r.xhtml' } }, { attributes: { report_url: '/x/y.zip' } }] });
  };
  const c = creerClient({ fetch: f, dormir: async () => {} });
  const docs = await listerDocumentsESEF(c, { lei: 'LEI123' });
  assert.equal(docs.length, 1);
  assert.equal(docs[0].url, 'https://filings.xbrl.org/LEI123/2024-12-31/r.xhtml');
  assert.equal(docs[0].date, '2025-03-01');
  assert.ok(vu.includes(encodeURIComponent('LEI123')));
});

test('User-Agent SEC : retours à la ligne ramenés à un espace', async () => {
  const { userAgentSEC } = await import('../src/registres.js');
  assert.equal(userAgentSEC({ SEC_USER_AGENT: ' Nom\n quelquun@exemple.org \r\n' }), 'Nom quelquun@exemple.org');
});
