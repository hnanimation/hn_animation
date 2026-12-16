// src/web/pipeline/intent-rules.js

import {
  tagPhrase, findQueryPositions,
  HUMAN_TITLES, DEITY_MARKERS, LOC_PREP, PLACE_PREP, ANIMAL_VERBS,
  ORG_MARKERS, WORK_MARKERS, FICTIONAL_MARKERS, RELIGIOUS_NOUNS,
} from '../query/grammar.js';

/* =========================================================
   Intent signatures — weighted patterns
   ========================================================= */

const INTENT_SIGNATURES = {
  person_name: [
    { type: 'next', pos: 'PROPN', weight: 3 },
    { type: 'prev', pos: 'PROPN', weight: 3 },
    { type: 'prev', inSet: HUMAN_TITLES, weight: 5 },
    { type: 'next', pos: 'NUM', weight: 1 },
    { type: 'prev', word: 'of', weight: 1 },
  ],

  animal: [
    { type: 'next', inSet: ANIMAL_VERBS, weight: 3 },
    { type: 'prev', inSet: ANIMAL_VERBS, weight: 3 },
    { type: 'prev', pos: 'DET', weight: 1 },
    { type: 'next', pos: 'NOUN', weight: 1 },
    { type: 'prev', pos: 'ADJ', weight: 1 },
    { type: 'next', pos: 'PREP', inSet: LOC_PREP, thenPos: 'NOUN', weight: 3 },
  ],

  place: [
    { type: 'prev', inSet: PLACE_PREP, tagPos: 'PROPN', weight: 5 },
    { type: 'next', pos: 'PREP', inSet: PLACE_PREP, tagPos: 'PROPN', weight: 3 },
    { type: 'next', pos: 'PREP', tagPos: 'PROPN', thenPos: ['PROPN','NOUN'], weight: 3 },
  ],

  deity: [
    { type: 'prev', inSet: DEITY_MARKERS, weight: 5 },
    { type: 'next', inSet: DEITY_MARKERS, weight: 5 },
    { type: 'next', skip: ['DET'], inSet: DEITY_MARKERS, weight: 5 },
    { type: 'prev', skip: ['DET'], inSet: DEITY_MARKERS, weight: 5 },
    { type: 'anywhere', contextSet: RELIGIOUS_NOUNS, tagPos: 'PROPN', weight: 5 },
    { type: 'prev', pos: 'PREP', tagPos: 'PROPN', weight: 1 },
  ],

  character_type: [
    { type: 'next', pos: 'PROPN', weight: 1 },
    { type: 'prev', pos: 'PROPN', weight: 1 },
    { type: 'anywhere', contextSet: FICTIONAL_MARKERS, weight: 5 },
  ],

  work: [
    { type: 'next', pos: 'PROPN', weight: 2 },
    { type: 'next', pos: 'NUM', weight: 1 },
    { type: 'prev', word: 'of', weight: 1 },
    { type: 'anywhere', contextSet: WORK_MARKERS, weight: 5 },
    { type: 'titleCase', minCapitals: 3, weight: 2 },
    { type: 'prev', pos: 'DET', weight: 1 },
    { type: 'next', pos: 'PREP', weight: 1 },
  ],

  organization: [
    { type: 'next', inSet: ORG_MARKERS, weight: 5 },
    { type: 'prev', inSet: ORG_MARKERS, weight: 5 },
    { type: 'next', pos: 'PROPN', thenInSet: ORG_MARKERS, weight: 5 },
    { type: 'anywhere', contextSet: ORG_MARKERS, weight: 5 },
  ],
};

/* =========================================================
   Lesk scoring
   ========================================================= */

export function leskScore(item, query) {
  const text = [
    item.title || '',
    item.description || '',
    ...(item.tags || []),
  ].filter(Boolean).join(' ');

  const tags = tagPhrase(text);
  const positions = findQueryPositions(tags, query);

  if (positions.length === 0) return [];

  const results = [];

  for (const [intent, patterns] of Object.entries(INTENT_SIGNATURES)) {
    let score = 0;
    const anywhereHandled = new Set();
    const titleCaseHandled = new Set();

    for (const pos of positions) {
      for (const pattern of patterns) {
        if (pattern.type === 'anywhere') {
          if (anywhereHandled.has(pattern)) continue;
          anywhereHandled.add(pattern);
          score += matchPattern(tags, pos, pattern);
          continue;
        }
        if (pattern.type === 'titleCase') {
          if (titleCaseHandled.has(pattern)) continue;
          titleCaseHandled.add(pattern);
          score += matchPattern(tags, pos, pattern);
          continue;
        }
        score += matchPattern(tags, pos, pattern);
      }
    }

    if (score > 0) results.push({ intent, score });
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

/* =========================================================
   Pattern matching — returns score weight or 0
   ========================================================= */

function findNeighbor(tags, pos, direction, skipPos = []) {
  const step = direction === 'next' ? 1 : -1;
  let i = pos;
  let safety = 0;
  while (safety++ < 15) {
    i += step;
    if (i < 0 || i >= tags.length) return { tag: null, idx: -1 };
    const t = tags[i];
    if (t.pos === 'PUNCT') continue;
    if (skipPos.includes(t.pos)) continue;
    return { tag: t, idx: i };
  }
  return { tag: null, idx: -1 };
}

function matchPattern(tags, pos, pattern) {
  const w = pattern.weight || 1;

  // Query's own POS requirement
  if (pattern.tagPos && tags[pos].pos !== pattern.tagPos) return 0;

  // anywhere
  if (pattern.type === 'anywhere') {
    const set = pattern.contextSet;
    if (!set) return 0;
    return tags.some(t => set.has(t.lower)) ? w : 0;
  }

  // titleCase
  if (pattern.type === 'titleCase') {
    const skipPos = new Set(['DET','PREP','CONJ','PUNCT']);
    const caps = tags.filter(t =>
      t.isCapitalized && !skipPos.has(t.pos)
    ).length;
    return caps >= (pattern.minCapitals || 2) ? w : 0;
  }

  // Directional
  const direction = pattern.type === 'next' ? 'next' : 'prev';
  const { tag: neighbor, idx: neighborIdx } = findNeighbor(
    tags, pos, direction, pattern.skip || []
  );

  if (!neighbor) return 0;

  if (pattern.pos && neighbor.pos !== pattern.pos) return 0;
  if (pattern.word && neighbor.lower !== pattern.word) return 0;
  if (pattern.inSet && !pattern.inSet.has(neighbor.lower)) return 0;

  if (pattern.thenPos) {
    const { tag: next } = findNeighbor(tags, neighborIdx, direction, ['DET']);
    if (!next) return 0;
    const allowed = Array.isArray(pattern.thenPos) ? pattern.thenPos : [pattern.thenPos];
    if (!allowed.includes(next.pos)) return 0;
  }

  if (pattern.thenInSet) {
    const { tag: next } = findNeighbor(tags, neighborIdx, direction, ['DET']);
    if (!next || !pattern.thenInSet.has(next.lower)) return 0;
  }

  return w;
}

/* =========================================================
   Main API
   ========================================================= */

export function itemMatchesIntent(item, intentCode, query = '') {
  const scores = leskScore(item, query);

  if (scores.length > 0 && scores[0].intent === intentCode) return true;

  // 2nd place with strong signal (≥ 2 weighted)
  if (scores.length >= 2 &&
      scores[1].intent === intentCode &&
      scores[1].score >= 2) {
    return true;
  }

  return false;
}

export function filterByIntents(items, intentCodes, query = '') {
  if (!Array.isArray(intentCodes) || intentCodes.length === 0) return items;
  return items.filter((it) =>
    intentCodes.some((code) => itemMatchesIntent(it, code, query))
  );
}

export function describeLesk(item, query) {
  const scores = leskScore(item, query);
  const title = (item.title || '').slice(0, 50);
  console.log(`%c[Lesk] "${title}" (q=${query})`, 'color:#4f9dff');
  if (scores.length === 0) {
    console.log('  no matches');
    return;
  }
  for (const s of scores) {
    console.log(`  ${s.intent.padEnd(18)} score=${s.score}`);
  }
}