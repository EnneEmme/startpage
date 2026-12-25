/**
 * Multi-Tiered Icon Resolver Engine
 * Supports Domain Favicon Auto-fetching, Lucide icon names, and Custom Image URLs.
 */

export interface ResolvedIcon {
  type: 'favicon' | 'lucide' | 'custom_url';
  src: string;
}

/** Placeholder URL quando il campo url è vuoto (preview/edit). */
export const ICON_FALLBACK_URL = 'https://example.com';

export const extractDomain = (url: string): string => {
  try {
    const parsed = new URL(url);
    return parsed.hostname;
  } catch (err) {
    console.warn('[IconResolver] Could not parse URL, no domain extracted:', err);
    return '';
  }
};

export const getFaviconUrl = (url: string): string => {
  const domain = extractDomain(url);
  if (!domain) return '';
  // Uses icon.horse high-quality favicon service with fallback to Google favicon
  return `https://icon.horse/icon/${domain}`;
};

export const getGoogleFaviconUrl = (url: string): string => {
  const domain = extractDomain(url);
  if (!domain) return '';
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
};

export const extractOrigin = (url: string): string => {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}`;
  } catch (err) {
    console.warn('[IconResolver] Could not parse URL, no origin extracted:', err);
    return '';
  }
};

const GITHUB_OCTOCAT_DARK_THEME =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
  );

export const BRAND_FAVICON_OVERRIDES: Record<string, string[]> = {
  'mail.google.com': ['https://ssl.gstatic.com/ui/v1/icons/mail/rfr/gmail.ico'],
  'notebooklm.google.com': [
    'https://ssl.gstatic.com/docs/doclist/images/infinite_notebooklm_color_32dp.png',
  ],
  'aistudio.google.com': ['https://ssl.gstatic.com/ai/aistudio/favicon.png'],
  'gemini.google.com': [
    'https://www.gstatic.com/lamda/images/gemini_sparkle_v002_d4735304ff6292a610345.svg',
  ],
  'flow.google.com': ['https://icon.horse/icon/flow.google.com'],
  'stitch.google.com': ['https://icon.horse/icon/stitch.google.com'],
  'www.flowmusic.app': ['https://icon.horse/icon/flowmusic.app'],
  'web.whatsapp.com': ['https://icon.horse/icon/whatsapp.com'],
  'app.roboflow.com': ['https://icon.horse/icon/roboflow.com'],
  'design.penpot.app': ['https://icon.horse/icon/penpot.app'],
  'github.com': [GITHUB_OCTOCAT_DARK_THEME],
};

export const getFaviconCandidates = (url: string, cacheBustTimestamp: number = 0): string[] => {
  const domain = extractDomain(url);
  if (!domain) return [];

  const cbParam = cacheBustTimestamp > 0 ? `&_cb=${cacheBustTimestamp}` : '';
  const cbParamPath = cacheBustTimestamp > 0 ? `?_cb=${cacheBustTimestamp}` : '';

  const candidates: string[] = [];

  // 1. Check direct brand favicon overrides for special subdomains/icons
  if (BRAND_FAVICON_OVERRIDES[domain]) {
    BRAND_FAVICON_OVERRIDES[domain].forEach(src => {
      // Never append query strings to inline data: URLs
      candidates.push(/^data:/i.test(src) ? src : src + cbParamPath);
    });
  }

  // 2. Standard multi-tier provider chain (corta: sz=64 basta per icone 18-24px)
  candidates.push(
    `https://www.google.com/s2/favicons?domain=${domain}&sz=64${cbParam}`,
    `https://icon.horse/icon/${domain}${cbParamPath}`,
    `https://icons.duckduckgo.com/ip3/${domain}.ico${cbParamPath}`,
  );

  return candidates;
};

/**
 * Cache dominio -> indice candidato che ha funzionato. Evita la waterfall
 * di provider a ogni avvio: al reload si parte dal provider vincente.
 */
const FAVICON_CACHE_KEY = 'startpage_favicon_cache';

const readFaviconCache = (): Record<string, number> => {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVICON_CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.warn('[IconResolver] Failed to read favicon cache, starting empty:', err);
    return {};
  }
};

export const getCachedFaviconIndex = (domain: string): number => {
  const idx = readFaviconCache()[domain];
  return typeof idx === 'number' && idx >= 0 ? idx : 0;
};

export const setCachedFaviconIndex = (domain: string, index: number): void => {
  if (!domain) return;
  try {
    const cache = readFaviconCache();
    cache[domain] = index;
    localStorage.setItem(FAVICON_CACHE_KEY, JSON.stringify(cache));
  } catch (err) {
    /* storage pieno/privato: cache best-effort */
    console.warn('[IconResolver] Failed to persist favicon cache:', err);
  }
};

/**
 * SECURITY: only IMAGE MIME data: URLs are valid icon sources. Arbitrary
 * data: payloads (e.g. data:text/html;base64,...) must never reach an
 * <img>/CSS surface as "trusted icon" input. RFC 2397 scheme/MIME matching
 * is case-insensitive.
 */
const ALLOWED_IMAGE_DATA_URL =
  /^data:image\/(png|jpe?g|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)/i;

export const isAllowedImageDataUrl = (spec: string): boolean =>
  ALLOWED_IMAGE_DATA_URL.test(spec.trim());

export const formatSvgToDataUrl = (svgCode: string): string => {
  let cleanSvg = svgCode.trim();
  if (/^data:/i.test(cleanSvg)) {
    // Already a data URL: pass through whitelisted image MIME types only;
    // anything else is not a usable icon source (callers' <img> onError
    // fallback chain handles the empty source).
    return isAllowedImageDataUrl(cleanSvg) ? cleanSvg : '';
  }

  // Clean markdown link formatting (e.g. [http://www.w3.org/...](http://www.w3.org/...))
  cleanSvg = cleanSvg.replace(/\[https?:\/\/[^\]]+\]\((https?:\/\/[^)]+)\)/g, '$1');

  try {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(cleanSvg);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    // btoa is a browser builtin; no Node Buffer fallback (this ships in a browser bundle)
    const base64 = btoa(binary);
    return `data:image/svg+xml;base64,${base64}`;
  } catch (err) {
    console.warn('[IconResolver] base64 encoding failed, using utf8 data URL fallback:', err);
    return `data:image/svg+xml;utf8,${encodeURIComponent(cleanSvg)}`;
  }
};

export const resolveIcon = (url: string, iconSpec?: string): ResolvedIcon => {
  if (!iconSpec || iconSpec.trim() === '') {
    return {
      type: 'favicon',
      src: getFaviconUrl(url),
    };
  }

  const spec = iconSpec.trim();

  // If iconSpec is raw SVG XML code
  if (spec.startsWith('<svg') || spec.toLowerCase().includes('<svg')) {
    return {
      type: 'custom_url',
      src: formatSvgToDataUrl(spec),
    };
  }

  // If iconSpec is a direct HTTP/HTTPS URL or local path
  if (spec.startsWith('http://') || spec.startsWith('https://') || spec.startsWith('/')) {
    return {
      type: 'custom_url',
      src: spec,
    };
  }

  // data: URLs: whitelisted image MIME types only (e.g. base64 icons).
  // Anything else (data:text/html, data:application/...) is invalid input:
  // fall back to the domain favicon pipeline instead of rendering it.
  if (/^data:/i.test(spec)) {
    if (isAllowedImageDataUrl(spec)) {
      return {
        type: 'custom_url',
        src: spec,
      };
    }
    return {
      type: 'favicon',
      src: getFaviconUrl(url),
    };
  }

  // Otherwise treat as Lucide / named icon identifier
  return {
    type: 'lucide',
    src: spec,
  };
};
