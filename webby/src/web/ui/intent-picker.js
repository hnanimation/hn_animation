// src/web/ui/intent-picker.js
// Dropdown with suggestions (dictionary + structural) + active section.

import { parseQuery } from '../query/parser.js';
import { detectIntentsForParsed, getIntentLabel } from '../query/intents.js';
import { getDictionary } from '../dictionaries/loader.js';

const MIN_CHARS = 2;
const MAX_SUGGESTIONS = 14;
const DEBOUNCE_MS = 180;

const STRUCTURAL_INTENTS = [
  'person_name',
  'character',
  'place',
  'work',
  'product',
  'organization',
  'art_term',
  'technique',
];

const GROUP_ICONS = {
  human: '👤',
  org:   '🏢',
  place: '📍',
  work:  '🎬',
  term:  '📖',
  being: '🐉',
  misc:  '✨',
};

export function attachIntentPicker(inputEl, wrapperEl, options = {}) {
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};

  const dropdown = document.createElement('div');
  dropdown.className = 'intent-picker-dropdown';
  dropdown.hidden = true;
  wrapperEl.appendChild(dropdown);

  let currentQuery = '';
  let currentIntents = { combined: [], perToken: {} };
  const activeByQuery = new Map();

  function getActiveIntents() {
    if (!currentQuery) return [];
    const set = activeByQuery.get(currentQuery.toLowerCase());
    return set ? Array.from(set) : [];
  }

  function setActiveIntents(arr) {
    const q = currentQuery.toLowerCase();
    if (!q) return;
    const set = new Set(arr);
    if (set.size === 0) activeByQuery.delete(q);
    else activeByQuery.set(q, set);
    render();
    onChange(getActiveIntents());
  }

  async function analyze(q) {
    if (!q || q.length < MIN_CHARS) {
      close();
      return;
    }
    currentQuery = q;

    let dict = { words: {} };
    try {
      dict = await getDictionary();
    } catch { /* empty */ }

    const parsed = parseQuery(q);
    const result = detectIntentsForParsed(parsed, dict.words || {});
    currentIntents = result;

    render();
    open();
  }

  function render() {
    dropdown.innerHTML = '';

    const active = getActiveIntents();
    const activeSet = new Set(active);

    /* ===== Section 1: Active ===== */
    const activeSection = document.createElement('div');
    activeSection.className = 'ip-section';

    const activeHeader = document.createElement('div');
    activeHeader.className = 'ip-section-header';
    activeHeader.innerHTML = `<span class="ip-icon">✅</span> <span>مفعّل (${active.length})</span>`;
    activeSection.appendChild(activeHeader);

    if (active.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ip-empty';
      empty.textContent = 'البحث عام — اختر نية لتضييق النتائج';
      activeSection.appendChild(empty);
    } else {
      const chips = document.createElement('div');
      chips.className = 'ip-chips';
      for (const intentCode of active) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ip-chip';
        chip.innerHTML = `${escapeHtml(getIntentLabel(intentCode, 'ar'))} <span class="ip-chip-remove">✕</span>`;
        chip.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const next = active.filter(x => x !== intentCode);
          setActiveIntents(next);
          inputEl.focus();
        });
        chips.appendChild(chip);
      }
      activeSection.appendChild(chips);
    }
    dropdown.appendChild(activeSection);

    /* ===== Section 2: Suggestions (chips, horizontal) ===== */
    const dictIntents = (currentIntents.combined || []).filter(it => !activeSet.has(it.intent));

    const dictCodes = new Set(dictIntents.map(it => it.intent));
    const structural = STRUCTURAL_INTENTS
      .filter(code => !dictCodes.has(code) && !activeSet.has(code))
      .map(code => ({ intent: code, confidence: 0, source: 'structural' }));

    const combined = [...dictIntents, ...structural].slice(0, MAX_SUGGESTIONS);

    if (combined.length > 0) {
      const sugSection = document.createElement('div');
      sugSection.className = 'ip-section';

      const sugHeader = document.createElement('div');
      sugHeader.className = 'ip-section-header';
      sugHeader.innerHTML = `<span class="ip-icon">💡</span> <span>اقتراحات (${combined.length})</span>`;
      sugSection.appendChild(sugHeader);

            // تلميح لنية "اسم شخص"
      if (activeSet.has('person_name')) {
        const hint = document.createElement('div');
        hint.className = 'ip-hint';
        hint.textContent = '💡 لنتائج أفضل، اكتب الاسم الكامل (مثل: kitty anderson)';
        sugSection.appendChild(hint);
      }

      const chipList = document.createElement('div');
      chipList.className = 'ip-suggestion-list';

      for (const s of combined) {
        const label = getIntentLabel(s.intent, 'ar');
        const group = getIntentGroupSafe(s.intent);
        const icon = GROUP_ICONS[group] || '✨';
        const conf = s.confidence || 0;
        const confClass = getConfClass(conf);

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ip-suggestion-chip ' + confClass;
        chip.innerHTML =
          `<span class="ip-sc-icon">${icon}</span>` +
          `<span class="ip-sc-label">${escapeHtml(label)}</span>` +
          (conf > 0 ? `<span class="ip-sc-conf">${Math.round(conf * 100)}%</span>` : '');

        chip.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const next = [...active, s.intent];
          setActiveIntents(next);
          inputEl.focus();
        });
        chipList.appendChild(chip);
      }
      sugSection.appendChild(chipList);
      dropdown.appendChild(sugSection);
    }
  }

  function open() {
    dropdown.hidden = false;
    const history = wrapperEl.querySelector('.search-history-dropdown');
    if (history) history.style.display = 'none';
  }

  function close() {
    dropdown.hidden = true;
  }

  /* ===== Events ===== */
  let debounceTimer = null;

  inputEl.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      analyze(inputEl.value.trim());
    }, DEBOUNCE_MS);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  /* فتح القائمة مجدداً عند النقر على الحقل */
  inputEl.addEventListener('click', () => {
    const q = inputEl.value.trim();
    if (q.length < MIN_CHARS) return;
    if (!dropdown.hidden) return; // already open

    if (q.toLowerCase() === currentQuery.toLowerCase() && currentIntents.combined.length > 0) {
      // استخدم البيانات المخزنة
      render();
      open();
    } else {
      analyze(q);
    }
  });

  /* فتح القائمة عند التركيز (tab navigation) */
  inputEl.addEventListener('focus', () => {
    const q = inputEl.value.trim();
    if (q.length < MIN_CHARS) return;
    if (!dropdown.hidden) return;
    if (q.toLowerCase() === currentQuery.toLowerCase() && currentIntents.combined.length > 0) {
      render();
      open();
    } else {
      analyze(q);
    }
  });

  /* إغلاق عند النقر خارج القائمة */
  document.addEventListener('click', (e) => {
    if (!wrapperEl.contains(e.target)) close();
  });

  return {
    close,
    open: () => {
      const q = inputEl.value.trim();
      if (q.length >= MIN_CHARS) analyze(q);
    },
    getActiveIntents,
    clearActive: () => setActiveIntents([]),
    getActiveFor: (query) => {
      const set = activeByQuery.get(String(query).toLowerCase());
      return set ? Array.from(set) : [];
    },
  };
}

/* ===== Helpers ===== */

/**
 * Map confidence (0..1) to a color class.
 *  >= 0.85 → blue   (أفضل تطابق)
 *  >= 0.65 → green  (عالي)
 *  >= 0.45 → orange (متوسط)
 *  >= 0.25 → yellow (قليل)
 *  <  0.25 → red    (قليل جداً)
 *  == 0    → none   (بلا نسبة)
 */
function getConfClass(conf) {
  if (!conf || conf <= 0) return 'conf-none';
  if (conf >= 0.85) return 'conf-best';
  if (conf >= 0.65) return 'conf-high';
  if (conf >= 0.45) return 'conf-med';
  if (conf >= 0.25) return 'conf-low';
  return 'conf-vlow';
}

function getIntentGroupSafe(code) {
  const map = {
    person_name: 'human', historical_figure: 'human', artist: 'human',
    author: 'human', director: 'human', character: 'human',
    character_type: 'human',
    organization: 'org', studio: 'org', publisher: 'org',
    platform: 'org', brand: 'org',
    place: 'place', period: 'place', culture: 'place', event: 'place',
    work: 'work', franchise: 'work', medium: 'work',
    genre: 'work', product: 'work',
    concept: 'term', art_term: 'term', technique: 'term',
    style: 'term', tool: 'term', material: 'term',
    color: 'term', trope: 'term',
    species: 'being', creature: 'being', deity: 'being',
    mythology: 'being', plant: 'being', animal: 'being', item: 'being',
    emotion: 'misc',
  };
  return map[code] || 'misc';
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}