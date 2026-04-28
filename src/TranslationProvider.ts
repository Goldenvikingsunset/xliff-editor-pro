/**
 * TranslationProvider — DeepL and Google Translate integration for Pro auto-translate.
 *
 * Placeholder safety: text-based placeholders (%1, {0}, {{name}}) are wrapped in
 * <x id="N"/> tags before sending to the API, then unwrapped after. DeepL uses
 * tag_handling=xml to preserve them; Google uses format=html.
 */

import * as https from 'https';

// Matches %1, {0}, {{name}} — common XLIFF text-based placeholder formats.
// Double-brace checked first so {{name}} is not also matched as {name}.
const PLACEHOLDER_REGEX = /(\{\{[^}]+\}\}|\{[^}]+\}|%\d+)/g;

/** Minimal cancellation interface — structurally compatible with vscode.CancellationToken. */
export interface CancellationLike {
  readonly isCancellationRequested: boolean;
}

/**
 * Wrap text-based placeholders with <x> tags so translation APIs treat them as
 * opaque, untranslatable tokens.
 */
export function wrapPlaceholders(text: string): { wrapped: string; map: string[] } {
  const map: string[] = [];
  const wrapped = text.replace(PLACEHOLDER_REGEX, (match) => {
    const idx = map.length;
    map.push(match);
    return `<x id="${idx}"/>`;
  });
  return { wrapped, map };
}

/**
 * Restore original placeholders from <x id="N"/> markers in a translated string.
 * Handles self-closing (<x id="N"/>), spaced (<x id="N" />), and paired (<x id="N"></x>).
 */
export function unwrapPlaceholders(text: string, map: string[]): string {
  return text.replace(/<x id="(\d+)"\s*\/?>(?:<\/x>)?/g, (_, idx) => {
    const i = parseInt(idx, 10);
    return map[i] ?? '';
  });
}

// ── Internal HTTP helper ──────────────────────────────────────────────────────

function httpsPost(
  urlStr: string,
  body: string,
  extraHeaders: Record<string, string | number>
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const options: https.RequestOptions = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...extraHeaders,
      },
    };
    const req = https.request(options, res => {
      let data = '';
      res.on('data', (chunk: string) => { data += chunk; });
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => {
      req.destroy();
      reject(new Error('Translation request timed out'));
    });
    req.write(body);
    req.end();
  });
}

// ── DeepL ─────────────────────────────────────────────────────────────────────

interface DeeplResponse {
  translations?: Array<{ text: string }>;
  message?: string;
}

function deeplEndpoint(apiKey: string): string {
  // Free-tier keys end with ':fx'; paid keys use the default endpoint.
  return apiKey.endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate';
}

/**
 * Translate an array of texts via DeepL API v2.
 * tag_handling=xml tells DeepL to preserve XML tags — this keeps our <x/> wrappers intact.
 */
export async function translateWithDeepl(
  texts: string[],
  targetLang: string,
  apiKey: string,
  token?: CancellationLike
): Promise<string[]> {
  if (token?.isCancellationRequested) { return texts; }

  const wrapped = texts.map(wrapPlaceholders);
  const body = JSON.stringify({
    text: wrapped.map(w => w.wrapped),
    target_lang: targetLang.toUpperCase().replace(/_/g, '-'),
    tag_handling: 'xml',
    ignore_tags: 'x,ph,bpt,ept,bx,ex,it,g',
  });

  const raw = await httpsPost(deeplEndpoint(apiKey), body, {
    Authorization: `DeepL-Auth-Key ${apiKey}`,
  });

  const json = JSON.parse(raw) as DeeplResponse;
  if (!json.translations || json.translations.length === 0) {
    throw new Error(json.message ?? 'DeepL returned no translations');
  }

  return json.translations.map((t, i) => unwrapPlaceholders(t.text, wrapped[i].map));
}

// ── Google Translate ──────────────────────────────────────────────────────────

interface GoogleTranslation {
  translatedText: string;
}

interface GoogleResponse {
  data?: { translations?: GoogleTranslation[] };
  error?: { message: string };
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, e => HTML_ENTITIES[e] ?? e);
}

/**
 * Translate an array of texts via Google Cloud Translation API v2 (Basic).
 * HTML format preserves our <x> wrapper tags; entities in translated text are decoded.
 */
export async function translateWithGoogle(
  texts: string[],
  targetLang: string,
  apiKey: string,
  token?: CancellationLike
): Promise<string[]> {
  if (token?.isCancellationRequested) { return texts; }

  const wrapped = texts.map(wrapPlaceholders);
  const body = JSON.stringify({
    q: wrapped.map(w => w.wrapped),
    target: targetLang.toLowerCase().replace(/-.*$/, ''), // Google uses 'de', 'fr', etc.
    format: 'html',
  });

  const raw = await httpsPost(
    `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
    body,
    {}
  );

  const json = JSON.parse(raw) as GoogleResponse;
  if (json.error) {
    throw new Error(json.error.message);
  }
  if (!json.data?.translations) {
    throw new Error('Google Translate returned no translations');
  }

  return json.data.translations.map((t, i) => {
    const decoded = decodeHtmlEntities(t.translatedText);
    return unwrapPlaceholders(decoded, wrapped[i].map);
  });
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface TranslationConfig {
  provider: 'deepl' | 'google';
  apiKey: string;
  targetLang: string;
}

/**
 * Translate a batch of texts using the configured provider.
 * Returns the original texts unchanged if cancellation is requested before the call.
 */
export async function translateBatch(
  texts: string[],
  config: TranslationConfig,
  token?: CancellationLike
): Promise<string[]> {
  if (config.provider === 'deepl') {
    return translateWithDeepl(texts, config.targetLang, config.apiKey, token);
  }
  return translateWithGoogle(texts, config.targetLang, config.apiKey, token);
}
