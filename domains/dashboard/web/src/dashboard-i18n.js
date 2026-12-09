import englishMessages from './messages.en.json' with { type: 'json' };

const STORAGE_KEY = 'comet-dashboard-language';
const languages = {
  zh: { label: '简体中文', locale: 'zh-CN' },
  en: { label: 'English', locale: 'en-US' },
  fr: {
    label: 'Français',
    locale: 'fr-FR',
    load: () => import('./messages.fr.json', { with: { type: 'json' } }),
  },
  de: {
    label: 'Deutsch',
    locale: 'de-DE',
    load: () => import('./messages.de.json', { with: { type: 'json' } }),
  },
  hi: {
    label: 'हिन्दी',
    locale: 'hi-IN',
    load: () => import('./messages.hi.json', { with: { type: 'json' } }),
  },
  id: {
    label: 'Bahasa Indonesia',
    locale: 'id-ID',
    load: () => import('./messages.id.json', { with: { type: 'json' } }),
  },
  it: {
    label: 'Italiano',
    locale: 'it-IT',
    load: () => import('./messages.it.json', { with: { type: 'json' } }),
  },
  ja: {
    label: '日本語',
    locale: 'ja-JP',
    load: () => import('./messages.ja.json', { with: { type: 'json' } }),
  },
  ko: {
    label: '한국어',
    locale: 'ko-KR',
    load: () => import('./messages.ko.json', { with: { type: 'json' } }),
  },
  'pt-BR': {
    label: 'Português (Brasil)',
    locale: 'pt-BR',
    load: () => import('./messages.pt-BR.json', { with: { type: 'json' } }),
  },
  'es-419': {
    label: 'Español (Latinoamérica)',
    locale: 'es-419',
    load: () => import('./messages.es-419.json', { with: { type: 'json' } }),
  },
  'es-ES': {
    label: 'Español (España)',
    locale: 'es-ES',
    load: () => import('./messages.es-ES.json', { with: { type: 'json' } }),
  },
};

export const dashboardLanguageOptions = Object.entries(languages).map(
  ([value, { label, locale }]) => ({ value, label, locale }),
);

const listeners = new Set();
const resourceCache = new WeakMap();
const presentationFields = new Set([
  'label',
  'title',
  'description',
  'example',
  'hint',
  'ariaLabel',
]);
const sourceMessages = new Map(
  Object.entries(englishMessages).map(([source, value]) => [value, source]),
);
const templatePatterns = [];
const catalogs = new Map([
  ['zh', null],
  ['en', englishMessages],
]);

export function readDashboardLanguage(storage) {
  try {
    const value = (storage ?? globalThis.localStorage)?.getItem(STORAGE_KEY);
    return Object.hasOwn(languages, value) ? value : 'zh';
  } catch {
    return 'zh';
  }
}

let language = readDashboardLanguage() === 'en' ? 'en' : 'zh';
let languageRequest = 0;
indexMessages();
indexMessages(englishMessages);

export function getDashboardLanguage() {
  return language;
}

export function getDashboardLocale() {
  return languages[language].locale;
}

export function subscribeDashboardLanguage(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setDashboardLanguage(value, { persist = true, storage } = {}) {
  if (!Object.hasOwn(languages, value)) return;
  const request = ++languageRequest;
  const apply = () => {
    if (languageRequest !== request) return;
    if (persist) {
      try {
        (storage ?? globalThis.localStorage)?.setItem(STORAGE_KEY, value);
      } catch {
        // Language switching still works when browser storage is unavailable.
      }
    }
    if (language === value) return;
    language = value;
    for (const listener of listeners) listener();
  };
  if (catalogs.has(value)) return apply();
  return languages[value].load().then(
    ({ default: messages }) => {
      if (!catalogs.has(value)) {
        indexMessages(messages);
        catalogs.set(value, messages);
      }
      apply();
    },
    () => {
      // Leave the working language and saved preference intact when a catalog cannot load.
    },
  );
}

function indexMessages(messages) {
  for (const source of Object.keys(englishMessages)) {
    const template = messages?.[source] ?? source;
    if (!sourceMessages.has(template)) sourceMessages.set(template, source);
    if (!/\{\d+\}/u.test(source)) continue;
    const slots = [];
    const pattern = template
      .split(/(\{\d+\})/u)
      .map((part) => {
        if (/^\{\d+\}$/u.test(part)) {
          slots.push(Number(part.slice(1, -1)));
          return '([\\s\\S]*?)';
        }
        return part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      })
      .join('');
    templatePatterns.push({ source, slots, expression: new RegExp(`^${pattern}$`, 'u') });
  }
}

function messageFor(source) {
  return language === 'zh' ? source : (catalogs.get(language)?.[source] ?? englishMessages[source]);
}

function interpolate(template, values) {
  return template.replace(/\{(\d+)\}/gu, (token, index) =>
    Object.hasOwn(values, index) ? String(values[index]) : token,
  );
}

/** Translate interface copy only. Keep document content, logs, and user input unchanged. */
export function t(source, values = []) {
  if (typeof source !== 'string') return source;
  const key = source.trim();
  const canonical = Object.hasOwn(englishMessages, source)
    ? source
    : Object.hasOwn(englishMessages, key)
      ? key
      : sourceMessages.get(source);
  if (canonical !== undefined) {
    const translated = interpolate(messageFor(canonical), values);
    if (key === source || canonical !== key) return translated;
    return `${source.slice(0, source.indexOf(key))}${translated}${source.slice(source.indexOf(key) + key.length)}`;
  }
  // API diagnostics and previously displayed messages may contain interpolated details.
  for (const entry of templatePatterns) {
    const match = source.match(entry.expression);
    if (!match) continue;
    const parameters = [];
    entry.slots.forEach((slot, index) => {
      parameters[slot] = match[index + 1];
    });
    return interpolate(messageFor(entry.source), parameters);
  }
  return interpolate(source, values);
}

/** Static presentation tables resolve their copy when read, including after a language change. */
export function localized(resource) {
  if (!resource || typeof resource !== 'object') return resource;
  if (resourceCache.has(resource)) return resourceCache.get(resource);
  const result = Array.isArray(resource) ? [] : {};
  resourceCache.set(resource, result);
  for (const [key, value] of Object.entries(resource)) {
    const nested = value && typeof value === 'object' ? localized(value) : value;
    Object.defineProperty(result, key, {
      enumerable: true,
      configurable: true,
      get: () =>
        typeof nested === 'string' &&
        (presentationFields.has(key) || /[\u4e00-\u9fff]/u.test(nested))
          ? t(nested)
          : nested,
    });
  }
  return result;
}

/** System explanations may have been stored as multiple reasons in an older language. */
export function systemText(value) {
  if (typeof value !== 'string') return value;
  return value
    .split(/\r?\n/u)
    .map((line) => {
      const parts = line.split(/；|;\s*/u);
      const translated = parts.map((part) => t(part));
      if (translated.every((part, index) => part === parts[index])) return line;
      return translated.join(language === 'zh' || language === 'ja' ? '；' : '; ');
    })
    .join('\n');
}

/** Translate deterministic repository descriptions for display without changing authored content. */
export function knowledgeText(record, value) {
  if (
    typeof value !== 'string' ||
    record?.authority !== 'repository' ||
    !String(record?.id ?? '').startsWith('generated-')
  )
    return value;
  const parts = value.split(/(?<=。)\s*|(?<=\.)\s+(?=[A-Z])/u).filter(Boolean);
  const translated = parts.map((sentence) => t(sentence));
  return translated.every((part, index) => part === parts[index]) ? value : translated.join(' ');
}
