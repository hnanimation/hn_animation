// Language detection ONLY — no filtering
// Detects language and tags items, user decides what to filter

const SCRIPT_RANGES = [
  { lang: 'fa', re: /[\u067E\u0686\u06AF\u0698]/ },   // ✅ fa أولاً — حروف پ چ گ ژ
  { lang: 'ar', re: /[\u0600-\u06FF]/ },              // ✅ ar ثانياً — النطاق العام 
  { lang: 'he', re: /[\u0590-\u05FF]/ },
  { lang: 'zh', re: /[\u4E00-\u9FFF]/ },
  { lang: 'ja', re: /[\u3040-\u30FF]/ },
  { lang: 'ko', re: /[\uAC00-\uD7AF]/ },
  { lang: 'ru', re: /[\u0400-\u04FF]/ },
  { lang: 'el', re: /[\u0370-\u03FF]/ },
  { lang: 'hi', re: /[\u0900-\u097F]/ },
  { lang: 'th', re: /[\u0E00-\u0E7F]/ },
];

const LATIN_STOPWORDS = {
  en: ['the','a','an','of','to','in','is','are','and','for','with','on','that','this','from','by','as','at'],
  fr: ['le','la','les','de','des','un','une','et','est','pour','avec','dans','sur','par','au','aux'],
  es: ['el','la','los','las','de','del','un','una','y','es','para','con','en','por','al','se'],
  pt: ['o','a','os','as','de','do','da','um','uma','e','é','para','com','em','por','ao'],
  de: ['der','die','das','ein','eine','und','ist','für','mit','auf','in','von','zu','den'],
  it: ['il','la','i','le','di','del','un','una','e','è','per','con','in','da','al'],
  nl: ['de','het','een','en','is','voor','met','op','in','van','aan','dat'],
  tr: ['ve','bir','bu','için','ile','de','da','ne','çok','ama','veya','ki'],
  id: ['yang','dan','di','ke','dari','untuk','dengan','pada','ini','itu'],
  pl: ['i','w','na','z','do','nie','to','że','się','dla'],
};

export function detectLanguage(text) {
  if (!text) return 'und';
  const s = String(text).trim();
  if (!s) return 'und';

  // Script-based first (highest confidence)
  for (const { lang, re } of SCRIPT_RANGES) {
    if (re.test(s)) return lang;
  }

  // Latin-based: stopword heuristic
  const words = s.toLowerCase().split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) return 'und';

  let best = { lang: 'und', score: 0 };
  for (const [lang, list] of Object.entries(LATIN_STOPWORDS)) {
    const score = words.filter(w => list.includes(w)).length;
    if (score > best.score) best = { lang, score };
  }

  return best.score >= 1 ? best.lang : 'und';
}

/**
 * Detect language for a batch of items (tags only, never filters).
 */
export function tagLanguages(items) {
  return items.map(item => {
    const existing = item.language;
    if (existing && existing !== 'und' && existing !== 'unknown') {
      return item;
    }
    const text = `${item.title || ''} ${item.description || ''}`;
    return { ...item, language: detectLanguage(text) };
  });
}

/**
 * Human-readable label for a language code.
 */
const LANG_LABELS = {
  ar: 'العربية', en: 'English', fr: 'Français', es: 'Español',
  pt: 'Português', de: 'Deutsch', it: 'Italiano', nl: 'Nederlands',
  tr: 'Türkçe', ru: 'Русский', zh: '中文', ja: '日本語',
  ko: '한국어', he: 'עברית', el: 'Ελληνικά', hi: 'हिन्दी',
  th: 'ไทย', fa: 'فارسی', id: 'Bahasa Indonesia', pl: 'Polski',
  und: '—',
};

export function getLanguageLabel(code) {
  return LANG_LABELS[code] || code;
}

/**
 * Stable list of languages we detect (for filter UI).
 */
export const SUPPORTED_LANGUAGES = Object.keys(LANG_LABELS)
  .filter(c => c !== 'und');