// Worker behaviour test: node tools/worker_test.mjs   (no network, no Cloudflare account needed)
import worker from '../worker/index.js';
const env = { ASSETS: { fetch: async (req) => new URL(req.url).pathname.includes('missing-') ? new Response('nf', { status: 404, headers: { 'cache-control': 'public, max-age=31536000, immutable' } }) : new Response('ASSET ' + new URL(req.url).pathname, { status: 200 }) } };
const O = 'https://heatica.com';
let fails = 0;
const check = (ok, label, got) => { if (!ok) fails++; console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' -> ' + got); };

const redirects = [
  ['GET', '/cart', 302, '/'],
  ['GET', '/pl/account/login', 302, '/pl'],
  ['GET', '/en-ch/products/drop-x', 301, '/products/drop-x'],
  ['GET', '/uk-ch', 301, '/uk'],
  ['GET', '/en-at', 301, '/'],
  ['GET', '/en-fr/products/drop-x', 301, '/products/drop-x'],
  ['GET', '/uk-lt', 301, '/uk'],
  ['GET', '/uk-bg/products/drop-s', 301, '/uk/products/drop-s'],
  ['GET', '/uk-sk', 301, '/uk'],
  ['GET', '/en-ie/collections/drop-spa', 301, '/collections/drop-spa'],
  ['GET', '/en-at/products/drop-x', 301, '/products/drop-x'],
  ['GET', '/uk-at/pages/contact-us', 301, '/uk/pages/contact-us'],
  ['GET', '/uk-pl/collections/sauna/products/drop-x', 301, '/uk-pl/products/drop-x'],
  ['GET', '/collections/all', 301, '/collections/drop-spa'],
  ['GET', '/collections', 301, '/collections/drop-spa'],
  ['GET', '/policies/refund-policy', 301, '/pages/terms-of-service'],
  ['GET', '/cs/policies/privacy-policy', 301, '/cs/pages/privacy-policy'],
  ['GET', '/products/drop-fire.js', 301, '/products/drop-fire'],
  ['GET', '/pages/cookie-declaration', 301, '/pages/cookie-policy'],
  ['GET', '/hu/products/krazek-p2500-d-34-mm-kwiatka-psa', 301, '/hu/collections/accessories'],
  ['GET', '/sitemap_products_1.xml?from=1&to=2', 301, '/sitemap.xml'],
  ['GET', '/contact', 302, '/pages/contact-us'],
  ['GET', '/uk-hr/contact', 302, '/uk-hr/pages/contact-us'],
  ['GET', '/blogs/news/post', 301, '/'],
  ['GET', '/products/drop-fire', 200, 'ASSET'],
  ['GET', '/pl/collections/drop-spa', 200, 'ASSET'],
];
for (const [method, path, status, expect] of redirects) {
  const res = await worker.fetch(new Request(O + path, { method }), env);
  const loc = res.headers.get('location') || '';
  const ok = res.status === status && (expect === 'ASSET' ? (await res.text()).startsWith('ASSET') : loc === O + expect);
  check(ok, `${method} ${path}`, `${res.status} ${loc}`);
}
// every row of Shopify's URL-redirect export must land on an existing page of the right product
const csv = (await import('node:fs')).readFileSync(new URL('./data/shopify_redirects.csv', import.meta.url), 'utf8').trim().split('\n').slice(1);
for (const row of csv) {
  const [from, to] = row.split(',');
  const want = new URL(to, O).pathname;
  const res = await worker.fetch(new Request(O + from), env);
  const got = new URL(res.headers.get('location') || O + '/none').pathname.replace(/^\/(pl|cs)(?=\/)/, '');
  if (!(res.status === 301 && got === want)) check(false, `old URL ${from}`, `${res.status} ${res.headers.get('location')} (expected ${want})`);
}
check(true, `${csv.length} old-shop URLs`, 'redirect to the expected page');
let r = await worker.fetch(new Request('https://www.heatica.com/pl/products/drop-x?variant=1'), env);
check(r.status === 301 && r.headers.get('location') === O + '/pl/products/drop-x?variant=1', 'www -> apex', r.headers.get('location'));

// no-JS language/country picker (POST /localization)
const loc = async (returnTo, fields) => {
  const fd = new FormData(); fd.set('return_to', returnTo);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  const res = await worker.fetch(new Request(O + '/localization', { method: 'POST', body: fd }), env);
  return `${res.status} ${(res.headers.get('location') || '').replace(O, '')}`;
};
const picks = [
  ['/', { country_code: 'PL' }, '303 /'],                      // the presented country is a no-op
  ['/cs', { country_code: 'PL' }, '303 /cs'],
  ['/hu/pages/contact-us', { country_code: 'PL' }, '303 /hu/pages/contact-us'],
  ['/en-hr', { country_code: 'HR' }, '303 /en-hr'],
  ['/sk-sk/products/drop-x', { country_code: 'SK' }, '303 /sk-sk/products/drop-x'],
  ['/', { country_code: 'HR' }, '303 /en-hr'],
  ['/cs', { country_code: 'HR' }, '303 /en-hr'],                // no cs-hr locale: English for Croatia
  ['/cs', { country_code: 'DE' }, '303 /cs'],                   // no locale for Germany: stay
  ['/uk-hr/products/drop-fire', { country_code: 'PL' }, '303 /uk-pl/products/drop-fire'],
  ['/', { locale_code: 'cs' }, '303 /cs'],
  ['/en-pl/products/drop-x', { locale_code: 'uk' }, '303 /uk-pl/products/drop-x'],
  ['/en-hr', { locale_code: 'cs' }, '303 /cs'],                 // no cs-hr: language wins
  ['/pl\nSet-Cookie: a=b', { country_code: 'HR' }, '303 /en-hr'], // hostile return_to is dropped, the pick still applies
  ['https://evil.example/x', { locale_code: 'cs' }, '303 /cs'],
  ['//evil.example/x', { country_code: 'HR' }, '303 /en-hr'],
];
for (const [ret, fields, expect] of picks) {
  const got = await loc(ret, fields);
  check(got === expect, `localization ${ret} ${JSON.stringify(fields)}`, got);
}

// the contact form is gone: Shopify's endpoint only redirects to the contact page
r = await worker.fetch(new Request(O + '/pl/contact', { method: 'POST', body: new FormData() }), env);
check(r.status === 302 && r.headers.get('location') === O + '/pl/pages/contact-us', 'POST /pl/contact redirects', `${r.status} ${r.headers.get('location')}`);
r = await worker.fetch(new Request(O + '/cdn/shop/files/missing-x.webp'), env);
check(r.status === 404 && r.headers.get('cache-control') === 'no-store', 'asset miss is not cacheable', `${r.status} ${r.headers.get('cache-control')}`);
r = await worker.fetch(new Request(O + '/cdn/shop/files/present.webp'), env);
check(r.status === 200, 'asset hit passes through', String(r.status));

console.log(fails ? `${fails} FAILURE(S)` : 'all cases pass');
process.exit(fails ? 1 : 0);
