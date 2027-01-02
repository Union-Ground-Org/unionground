// @brand-literal
// The phone app's build-time product name: the Metro counterpart of the web
// build's scripts/lib/brand-vite-plugin.mjs. Every string, template and JSX
// text in the app's own code that says "Union Ground" is written in the
// build's name, except the attribution notice ("Based on Union Ground") and
// the company ("Union Ground LLC"). An official build (OFFICIAL_BRANDING=1 and
// branding/official/ present) is Union Ground LLC's own app, Union Onward: it
// says that name where a sentence means the app, and keeps "Union Ground" in the
// phrases config/phone-app-name.json lists (the company, its website, its
// service).
//
// The rules are src/lib/shared-core/brand.js's. This file repeats the few it
// needs because Babel loads it as CommonJS inside Metro, which cannot import
// that ES module; apps/mobile/src/lib/brand.test.ts holds the two in step.
// app.config.ts has already refused a store build without a valid name of its
// own, so here an unusable name falls back to the development name.
const { existsSync, readFileSync } = require('node:fs');
const { join, sep } = require('node:path');

const UNION_GROUND_NAME = 'Union Ground';
const DEVELOPMENT_BRAND_NAME = 'Union workspace (development build)';
const BRAND_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,&()\u2019-]{1,59}$/u;
const PHONE_APP = require('../../../config/phone-app-name.json');
const OFFICIAL_APP_ICON = join(__dirname, '../../../branding/official/phone/ios-light-1024.png');
const OFFICIAL_MARK_PNG = join(__dirname, '../../../branding/official/phone/mark-tile-180.png');
const OFFICIAL_DOMAINS = join(__dirname, '../../../config/official-domains.json');
const DEFAULT_SOURCE_CODE_URL = 'https://github.com/Union-Ground-Org/union-onward';
const BRAND_IDENTIFIER = '__UNIONGROUND_PHONE_BRAND__';

function brandKey(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function phoneBrandName(env = process.env, officialAssetsPresent = existsSync(OFFICIAL_APP_ICON)) {
  if (String(env.OFFICIAL_BRANDING ?? '').trim() === '1' && officialAssetsPresent) return PHONE_APP.name;
  const name = String(env.BRAND_NAME ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name || !BRAND_NAME_PATTERN.test(name) || /unionground|uniononward/.test(brandKey(name))) return DEVELOPMENT_BRAND_NAME;
  return name;
}

// The brand object src/lib/brand.ts reads: the name, whether this is an
// official build, the official service's hosts, and the official mark only in
// an official build, so an unbranded bundle carries no Union Ground artwork.
function phoneBrandInfo(env = process.env) {
  const name = phoneBrandName(env);
  const official = name === PHONE_APP.name;
  const domains = JSON.parse(readFileSync(OFFICIAL_DOMAINS, 'utf8'));
  const source = String(env.SOURCE_CODE_URL ?? '').trim();
  return {
    name,
    official,
    sourceCodeUrl: /^https:\/\//.test(source) ? source : DEFAULT_SOURCE_CODE_URL,
    // Only an official build can show the official service mark, so only an
    // official bundle names the official service (scripts/verify-bundle-identity.mjs
    // refuses the LLC's hosts in any other).
    officialHosts: official ? domains.webHosts : [],
    officialSupabaseOrigins: official ? domains.supabaseOrigins : [],
    officialMarkUri: official ? `data:image/png;base64,${readFileSync(OFFICIAL_MARK_PNG).toString('base64')}` : null,
  };
}

// The app's own link scheme, a word made from the build's name, so two apps on
// one phone never claim the same links. The source writes unionground://.
// app.config.ts repeats this rule (brand.test.ts holds the two in step).
const SOURCE_LINK_SCHEME = 'unionground';
function linkScheme(name) {
  const word = String(name ?? '').replace(/\([^)]*\)/g, ' ').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 40);
  return /^[a-z]/.test(word) && !/^(?:https?|file|mailto|tel|sms|data|about|blob|javascript)$/.test(word) ? word : `app${word}`;
}

function applyLinkScheme(text, name) {
  return typeof text === 'string' && name ? text.replaceAll(`${SOURCE_LINK_SCHEME}://`, `${linkScheme(name)}://`) : text;
}

const NAME_PATTERN = /Union Ground(?! LLC)/g;
const UPPERCASE_PATTERN = /UNION( |&nbsp;)GROUND(?! LLC)/g;
const ATTRIBUTION_LEAD = 'Based on ';
const PHONE_APP_PATTERN = new RegExp([
  ...[...PHONE_APP.keepsUnionGround].sort((a, b) => b.length - a.length).map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  UNION_GROUND_NAME,
].join('|'), 'g');

function applyBrandName(text, name) {
  if (typeof text !== 'string' || !name || name === UNION_GROUND_NAME) return text;
  const upper = name.toLocaleUpperCase();
  if (name === PHONE_APP.name) {
    return text
      .replace(PHONE_APP_PATTERN, (match) => (match === UNION_GROUND_NAME ? name : match))
      .replace(UPPERCASE_PATTERN, (_, space) => upper.replaceAll(' ', space));
  }
  return text
    .replace(NAME_PATTERN, (match, offset, whole) => (
      whole.slice(Math.max(0, offset - ATTRIBUTION_LEAD.length), offset) === ATTRIBUTION_LEAD ? match : name
    ))
    .replaceAll(PHONE_APP.name, name)
    .replace(UPPERCASE_PATTERN, (_, space) => (space === ' ' ? upper : upper.replaceAll(' ', '&nbsp;')));
}

function brandNamePlugin(api, options = {}) {
  const info = options.brandInfo ?? (options.brandName ? null : phoneBrandInfo());
  const name = options.brandName ?? info.name;
  const own = (text) => applyLinkScheme(applyBrandName(text, name), name);
  const outside = (state) => String(state.filename ?? '').includes(`${sep}node_modules${sep}`);
  const skip = (state) => outside(state)
    || String(state.file?.code ?? '').includes('@brand-literal');
  return {
    name: 'union-ground-brand-name',
    visitor: {
      ReferencedIdentifier(path, state) {
        if (path.node.name !== BRAND_IDENTIFIER || !info || outside(state)) return;
        path.replaceWith(api.types.valueToNode(info));
      },
      StringLiteral(path, state) {
        if (skip(state)) return;
        const next = own(path.node.value);
        if (next === path.node.value) return;
        path.node.value = next;
        path.node.extra = undefined;
      },
      TemplateElement(path, state) {
        if (skip(state)) return;
        const raw = own(path.node.value.raw);
        if (raw === path.node.value.raw) return;
        path.node.value = { raw, cooked: own(path.node.value.cooked) };
      },
      JSXText(path, state) {
        if (skip(state)) return;
        const next = own(path.node.value);
        if (next === path.node.value) return;
        path.node.value = next;
        path.node.extra = undefined;
      },
    },
  };
}

module.exports = brandNamePlugin;
module.exports.phoneBrandName = phoneBrandName;
module.exports.phoneBrandInfo = phoneBrandInfo;
module.exports.applyBrandName = applyBrandName;
module.exports.linkScheme = linkScheme;
module.exports.applyLinkScheme = applyLinkScheme;
module.exports.DEVELOPMENT_BRAND_NAME = DEVELOPMENT_BRAND_NAME;
