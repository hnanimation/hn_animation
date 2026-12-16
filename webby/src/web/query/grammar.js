// src/web/query/grammar.js

/* ===== Function words ===== */

export const DET = new Set([
  'a','an','the','this','that','these','those','some','any','all',
]);

export const PREP = new Set([
  'of','in','at','on','by','with','from','to','for','about','into',
  'through','over','under','between','near','beside','around','during',
  'before','after','within','without','toward','towards','via',
]);

export const CONJ = new Set([
  'and','or','but','nor','yet','so','because','if','when','while',
]);

export const AUX = new Set([
  'is','are','was','were','be','being','been','has','have','had',
  'do','does','did','will','would','can','could','may','might','shall','should','must',
]);

export const PRON = new Set([
  'i','you','he','she','it','we','they','me','him','her','us','them',
  'my','your','his','its','our','their',
]);

export const ADV = new Set([
  'very','really','quite','just','only','also','even','still','already',
  'always','never','often','sometimes','here','there','now','then','too',
]);

export const COMMON_ADJ = new Set([
  'new','old','big','small','large','little','great','good','bad','best',
  'worst','first','last','next','other','same','different','young','happy',
  'sad','cute','pretty','beautiful','ugly','hot','cold','warm','cool',
]);

/* ===== Universal common nouns — never proper nouns even if capitalized ===== */

export const COMMON_NOUN_STOPLIST = new Set([
  'cat','cats','dog','dogs','bird','birds','fish','horse','horses',
  'cow','cows','pig','pigs','sheep','lion','tiger','bear','wolf',
  'kitten','kitty','puppy','rabbit','mouse','fox','deer',
  'girl','girls','boy','boys','man','men','woman','women',
  'child','children','baby','person','people','kid','kids',
  'family','friend','mother','father','sister','brother',
  'sun','moon','star','stars','tree','trees','flower','flowers',
  'rock','rocks','stone','water','fire','earth','air','sky',
  'cloud','rain','snow','wind','leaf','grass','forest',
  'house','houses','car','cars','book','books','table','chair',
  'door','window','wall','floor','box','cup','plate',
  'love','peace','war','time','life','death','hope','fear',
  'joy','sadness','anger','dream','memory','idea',
  'apple','bread','milk','cheese','meat','rice','soup',
]);

/* ===== Grammatical categories ===== */

export const HUMAN_TITLES = new Set([
  'mr','mrs','ms','miss','dr','prof','professor','sir','lady','lord',
  'king','queen','prince','princess','saint','st','madam','madame',
]);

export const DEITY_MARKERS = new Set([
  'god','goddess','deity','divine','sacred','holy','immortal',
]);

export const LOC_PREP = new Set([
  'in','at','near','inside','outside','around','by','within',
]);

export const PLACE_PREP = new Set([
  'in','at','near','inside','outside','around','by','within',
  'to','toward','towards','from','into','via',
]);

export const ANIMAL_VERBS = new Set([
  'playing','sleeping','eating','drinking','hunting','flying','swimming',
  'running','walking','sitting','standing','looking','resting','hiding','climbing',
]);

export const ORG_MARKERS = new Set([
  // Legal suffixes — universal
  'inc','ltd','corp','llc','gmbh','plc','sa','ag',
  // Org types — universal
  'company','corporation','foundation','institute','organization',
  'startup','firm','business','enterprise','agency',
  // Org actions/contexts — universal
  'launch','release','product','brand','trademark','logo',
]);

export const WORK_MARKERS = new Set([
  'book','film','movie','musical','theatre','theater','play','novel',
  'song','album','series','story','comic','manga','anime','artwork',
  'painting','sculpture','character','fiction','chapter','volume',
]);

export const FICTIONAL_MARKERS = new Set([
  'character','hero','heroine','villain','protagonist','antagonist',
  'anime','manga','cartoon','fictional','mythical','legendary',
]);

export const RELIGIOUS_NOUNS = new Set([
  'temple','shrine','statue','myth','legend','altar','worship',
  'priest','ritual','sacred','prayer','hymn',
]);

/* =========================================================
   POS Tagger
   ========================================================= */

export function tagPhrase(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  return words.map((w, i) => tagWord(w, i));
}

function tagWord(word, index) {
  const clean = word.replace(/[^\p{L}\p{N}]/gu, '');
  const lower = clean.toLowerCase();

  const isNumber = /^\d+$/.test(clean);
  const isPunct = !clean;
  const isCapitalized = /^[A-Z]/.test(clean);

  let pos = 'NOUN';

  if (isNumber) pos = 'NUM';
  else if (isPunct) pos = 'PUNCT';
  else if (DET.has(lower)) pos = 'DET';
  else if (PREP.has(lower)) pos = 'PREP';
  else if (CONJ.has(lower)) pos = 'CONJ';
  else if (AUX.has(lower)) pos = 'AUX';
  else if (PRON.has(lower)) pos = 'PRON';
  else if (ADV.has(lower)) pos = 'ADV';
  else if (COMMON_ADJ.has(lower)) pos = 'ADJ';
  else if (isCapitalized) {
    pos = COMMON_NOUN_STOPLIST.has(lower) ? 'NOUN' : 'PROPN';
  }

  return {
    text: word, clean, lower, pos, index,
    isCapitalized,
    isAllCaps: /^[A-Z]{2,}$/.test(clean),
  };
}

/* =========================================================
   Position finder — supports plural/singular
   ========================================================= */

export function findQueryPositions(tags, query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];

  const variants = new Set([q]);
  if (!q.endsWith('s')) { variants.add(q + 's'); variants.add(q + 'es'); }
  if (q.endsWith('s') && q.length > 2) variants.add(q.slice(0, -1));
  if (q.endsWith('es') && q.length > 3) variants.add(q.slice(0, -2));

  const qParts = q.split(/\s+/);

  return tags
    .map((t, i) => {
      if (variants.has(t.lower)) return i;
      const tNorm = t.lower.replace(/[^\p{L}\p{N}]/gu, '');
      if (variants.has(tNorm)) return i;

      if (qParts.length > 1) {
        const seq = tags.slice(i, i + qParts.length).map(x => x.lower).join(' ');
        if (seq === q) return i;
      }
      return -1;
    })
    .filter(i => i >= 0);
}

export function nextNonPunct(tags, from) {
  for (let i = from + 1; i < tags.length; i++) {
    if (tags[i].pos !== 'PUNCT') return tags[i];
  }
  return null;
}

export function prevNonPunct(tags, from) {
  for (let i = from - 1; i >= 0; i--) {
    if (tags[i].pos !== 'PUNCT') return tags[i];
  }
  return null;
}