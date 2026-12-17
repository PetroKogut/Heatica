/**
 * Heatica static mirror — Cloudflare Worker.
 *
 * Static pages/assets are served by the Workers Assets layer (see wrangler.jsonc);
 * this script only runs for requests that do not match an asset:
 *   - /contact (Shopify's form endpoint): redirect to the contact page (the site has no form)
 *   - POST /localization: no-JS fallback of the language/country pickers
 *   - legacy Shopify URLs: 301/302 to their static equivalents
 *   - everything else: the assets layer's 404 page
 */

const LOCALE = '(?:pl|uk|cs|sk|hu|bg|[a-z]{2}-[a-z]{2})';
const LEGAL = 'privacy-policy|terms-of-service|cookie-policy|acceptable-use-policy';

// URLs of the pre-Shopify shop (from Shopify's URL-redirect export): /pl/products/drop-x-247.html,
// /en/menu/outdoor-spa-156.html, /drop-lampi, /jacuzzi ... Polish ones land on the Polish locale.
const HANDLES = ['drop-fire', 'drop-lahde', 'drop-lampi-compact', 'drop-lampi', 'drop-lodge', 'drop-piasara', 'drop-s',
  'drop-sauna', 'drop-vuolle-compact', 'drop-vuolle', 'drop-x'];
const OLD_LANG = { pl: '/pl', en: '', de: '', cs: '/cs' };
function oldProduct(lang, slug) {
  const s = slug.replace(/-\d+$/, '').replace(/^drop-pisara/, 'drop-piasara').replace(/^(drop-vuolle)-(?:white|szary)$/, '$1');
  const base = OLD_LANG[lang] ?? '';
  return HANDLES.includes(s) ? `${base}/products/${s}` : `${base}/collections/drop-spa`;
}

const REDIRECTS = [
  [new RegExp('^/(pl|en|de)/products/([a-z0-9-]+)\\.html$'), (m) => oldProduct(m[1], m[2]), 301, false],
  [new RegExp('^/(pl|en|de)/menu/[^/]+\\.html$'), (m) => `${OLD_LANG[m[1]]}/collections/drop-spa`, 301, false],
  [new RegExp('^/products/([a-z0-9-]+-\\d+)\\.html$'), (m) => oldProduct('en', m[1]), 301, false],
  [new RegExp(`^(?:/(cs))?/(${HANDLES.join('|')})/?$`), (m) => oldProduct(m[1] || 'en', m[2]), 301, false],
  [new RegExp('^/(?:outdoor|jacuzzi)/?$'), () => '/collections/drop-spa', 301, false],
  // Switzerland and Austria locales were retired
  [new RegExp('^/en-(?:ch|at)(?:/(.*))?$'), (m) => '/' + (m[1] || ''), 301],
  [new RegExp('^/uk-(?:ch|at)(?:/(.*))?$'), (m) => '/uk' + (m[1] ? '/' + m[1] : ''), 301],
  // Shopify-only surfaces -> locale home
  [new RegExp(`^(/${LOCALE})?/(?:cart|checkout|checkouts|account|customer_authentication|orders|apps|services|tools|admin|search)(?:/.*)?$`), (m) => (m[1] || '/'), 302],
  // collection-scoped product URLs
  [new RegExp(`^(/${LOCALE})?/collections/[^/]+/products/([^/?#]+)/?$`), (m) => `${m[1] || ''}/products/${m[2]}`, 301],
  [new RegExp(`^(/${LOCALE})?/collections/all/?$`), (m) => `${m[1] || ''}/collections/drop-spa`, 301],
  [new RegExp(`^(/${LOCALE})?/collections/frontpage/?$`), (m) => (m[1] || '/'), 301],
  [new RegExp(`^(/${LOCALE})?/blogs(?:/.*)?$`), (m) => (m[1] || '/'), 301],
  // Shopify policy routes -> our pages
  [new RegExp(`^(/${LOCALE})?/policies/(${LEGAL})/?$`), (m) => `${m[1] || ''}/pages/${m[2]}`, 301],
  [new RegExp(`^(/${LOCALE})?/policies/(?:refund-policy|shipping-policy|legal-notice|subscription-policy)/?$`), (m) => `${m[1] || ''}/pages/terms-of-service`, 301],
  [new RegExp(`^(/${LOCALE})?/policies/contact-information/?$`), (m) => `${m[1] || ''}/pages/contact-us`, 301],
  // product JSON endpoints
  [new RegExp(`^(/${LOCALE})?/products/([^/?#]+)\\.js(?:on)?$`), (m) => `${m[1] || ''}/products/${m[2]}`, 301],
  // Shopify listing/vendor/type pages -> the main collection
  [new RegExp(`^(/${LOCALE})?/(?:products|collections|collections/vendors|collections/types)/?$`), (m) => `${m[1] || ''}/collections/drop-spa`, 301, false],
  // pages that exist in Shopify's sitemap but have no static equivalent
  [new RegExp(`^(/${LOCALE})?/pages/cookie-declaration/?$`), (m) => `${m[1] || ''}/pages/cookie-policy`, 301],
  [new RegExp(`^(/${LOCALE})?/products/krazek-p2500-d-34-mm-kwiatka-psa/?$`), (m) => `${m[1] || ''}/collections/accessories`, 301],
  [new RegExp(`^(/${LOCALE})?/sitemap_[a-z_]+(?:_\\d+)?\\.xml$`), () => '/sitemap.xml', 301, false],
];

const PREFIXES = ['', 'pl', 'uk', 'cs', 'sk', 'hu', 'bg', 'en-fr', 'uk-fr', 'en-nl', 'uk-nl', 'en-it', 'uk-it',
  'pl-pl', 'en-pl', 'uk-pl', 'en-dk', 'uk-dk', 'en-bg', 'uk-bg', 'bg-bg', 'en-hr', 'uk-hr', 'en-hu', 'uk-hu', 'hu-hu',
  'en-ie', 'uk-ie', 'en-lt', 'uk-lt', 'en-si', 'uk-si', 'en-sk', 'uk-sk', 'sk-sk'];
const LANGS = ['en', 'pl', 'uk', 'cs', 'sk', 'hu', 'bg'];
const DEFAULT_COUNTRY = 'pl';   // country presented by the source locales (tools/content.py DEFAULT_COUNTRY)

const SAFE_PATH = /^\/[A-Za-z0-9\-._~\/]*$/;
const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cache-control': 'no-store',
};

/** no-JS fallback for the language/country picker forms (the page JS normally intercepts clicks). */
async function handleLocalization(request, url) {
  let form;
  try { form = await request.formData(); } catch (e) { form = new FormData(); }
  const raw = (form.get('return_to') || '/').toString();
  const ret = SAFE_PATH.test(raw) && !raw.startsWith('//') ? raw : '/';
  const m = ret.match(new RegExp(`^/(${LOCALE})(?=/|$)`));
  const cur = m ? m[1] : '';
  const sub = ret.replace(new RegExp(`^/(${LOCALE})(?=/|$)`), '').replace(/^\//, '').replace(/\.html$/, '');
  const lang = cur ? cur.split('-')[0] : 'en';
  const cc = cur.includes('-') ? cur.split('-')[1] : '';
  const pick = (c) => c.find((x) => PREFIXES.includes(x)) ?? '';
  let p;
  const lc = (form.get('locale_code') || '').toString().toLowerCase();
  const country = (form.get('country_code') || '').toString().toLowerCase();
  if (lc && LANGS.includes(lc)) p = pick([...(cc ? [`${lc}-${cc}`] : []), lc === 'en' ? '' : lc, '']);
  else if (country) p = country === (cc || DEFAULT_COUNTRY) ? cur : pick([`${lang}-${country}`, `en-${country}`, lang === 'en' ? '' : lang, '']);
  else p = cur;
  const dest = sub ? `/${p ? p + '/' : ''}${sub}` : `/${p}`;
  return redirect(`${url.origin}${dest}`, 303);
}

function redirect(location, status) {
  return new Response(null, { status, headers: { location, ...SEC_HEADERS } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return redirect(url.toString(), 301);
    }

    const contact = new RegExp(`^(/${LOCALE})?/contact/?$`).exec(path);
    if (contact) {
      return redirect(`${url.origin}${contact[1] || ''}/pages/contact-us`, 302);
    }
    if (new RegExp(`^(/${LOCALE})?/localization/?$`).test(path)) {
      if (request.method === 'POST') return handleLocalization(request, url);
      return redirect(`${url.origin}/`, 302);
    }

    for (const [re, target, status, keepQuery = true] of REDIRECTS) {
      const m = re.exec(path);
      if (m) {
        const dest = target(m).replace(/\/{2,}/g, '/');
        return redirect(`${url.origin}${dest}${keepQuery ? url.search : ''}`, status);
      }
    }

    const res = await env.ASSETS.fetch(request);
    if (res.status !== 404) return res;
    const nf = new Response(res.body, res);          // never let the /cdn/* immutable rule cache a miss
    nf.headers.set('cache-control', 'no-store');
    return nf;
  },
};
