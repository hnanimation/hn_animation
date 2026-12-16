// src/web/query/parser.js
// Parses user query into structured object with operators.

/**
 * Parse a search query string into a structured object.
 *
 * Supported operators:
 *   "exact phrase"   → phrases[]
 *   word             → tokens[] (implicit AND)
 *   +word, word+word → and[] (explicit mandatory)
 *   ,word, word,word → or[] (any of)
 *   -word            → not[] (excluded)
 *   #tag             → tags[] (explicit tag match)
 *
 * @param {string} input
 * @returns {{
 *   original: string,
 *   tokens: string[],
 *   phrases: string[],
 *   and: string[],
 *   or: string[],
 *   not: string[],
 *   tags: string[],
 *   mode: 'and' | 'or',
 *   hasOperators: boolean
 * }}
 */
export function parseQuery(input) {
  const original = String(input || '').trim();

  const empty = {
    original,
    tokens: [],
    phrases: [],
    and: [],
    or: [],
    not: [],
    tags: [],
    mode: 'and',
    hasOperators: false,
  };

  if (!original) return empty;

  // 1) Extract quoted phrases: "exact phrase"
  const phrases = [];
  const working = original.replace(/"([^"]*)"/g, (_, phrase) => {
    const p = phrase.trim();
    if (p) phrases.push(p);
    return ' ';
  });

  // 2) Split by whitespace
  const parts = working.split(/\s+/).filter(Boolean);

  const tokens = [];
  const and = [];
  const or = [];
  const not = [];
  const tags = [];

  for (const part of parts) {
    // Skip lone operators
    if (part === '+' || part === '-' || part === ',') continue;

    // #tag
    if (part.startsWith('#')) {
      const tag = part.slice(1).trim();
      if (tag) tags.push(tag.toLowerCase());
      continue;
    }

    // -word (NOT)
    if (part.startsWith('-') && part.length > 1) {
      const w = part.slice(1).toLowerCase().trim();
      if (w) not.push(w);
      continue;
    }

    // +word (AND)
    if (part.startsWith('+') && part.length > 1) {
      const w = part.slice(1).toLowerCase().trim();
      if (w) and.push(w);
      continue;
    }

    // ,word (OR)
    if (part.startsWith(',') && part.length > 1) {
      const w = part.slice(1).toLowerCase().trim();
      if (w) or.push(w);
      continue;
    }

    // Inline: word+word, word,word
    if (part.includes('+')) {
      const sub = part.split('+').map((s) => s.trim()).filter(Boolean);
      and.push(...sub.map((s) => s.toLowerCase()));
      continue;
    }
    if (part.includes(',')) {
      const sub = part.split(',').map((s) => s.trim()).filter(Boolean);
      or.push(...sub.map((s) => s.toLowerCase()));
      continue;
    }

        // Inline hyphen: cat-girl → tokens
    if (part.includes('-') && !part.startsWith('-') && part.length > 2) {
      const sub = part.split('-').map(s => s.trim()).filter(Boolean);
      if (sub.length >= 2) {
        tokens.push(...sub.map(s => s.toLowerCase()));
        continue;
      }
    }

    // Plain word → tokens
    tokens.push(part.toLowerCase());
  }

  const hasOperators =
    phrases.length > 0 ||
    and.length > 0 ||
    or.length > 0 ||
    not.length > 0 ||
    tags.length > 0;

  // If query has OR terms, plain tokens join the OR group
  if (or.length > 0 && and.length === 0 && phrases.length === 0) {
    or.push(...tokens);
    tokens.length = 0;
  }

  const mode =
    or.length > 0 && tokens.length === 0 && and.length === 0 ? 'or' : 'and';

  return {
    original,
    tokens,
    phrases,
    and,
    or,
    not,
    tags,
    mode,
    hasOperators,
  };
}

/**
 * Human-readable summary for debugging.
 */
export function describeQuery(parsed) {
  const parts = [];
  if (parsed.tokens.length) parts.push(`tokens: ${parsed.tokens.join(' ')}`);
  if (parsed.phrases.length)
    parts.push(`phrases: ${parsed.phrases.map((p) => `"${p}"`).join(' ')}`);
  if (parsed.and.length) parts.push(`and: ${parsed.and.join(' ')}`);
  if (parsed.or.length) parts.push(`or: ${parsed.or.join(' ')}`);
  if (parsed.not.length) parts.push(`not: ${parsed.not.join(' ')}`);
  if (parsed.tags.length)
    parts.push(`tags: ${parsed.tags.map((t) => '#' + t).join(' ')}`);
  return parts.join(' | ') || '(empty)';
}

/**
 * Get all positive words (tokens + and + phrases).
 * Used for dictionary lookup and scoring.
 */
export function getAllWords(parsed) {
  const words = [...parsed.tokens, ...parsed.and];
  for (const phrase of parsed.phrases) {
    words.push(...phrase.split(/\s+/).filter(Boolean));
  }
  return Array.from(new Set(words));
}

/**
 * Get words to exclude.
 */
export function getExcludedWords(parsed) {
  return Array.from(new Set(parsed.not));
}