// Display labels, hints, and glyphs used across the onboarding quiz and home filters.
export const MOOD_INFO = {
  'feel-good': { label: 'Feel-good', hint: 'Warm, uplifting, easy', glyph: '✳' },
  thrilling: { label: 'Thrilling', hint: 'Edge-of-your-seat', glyph: '↯' },
  'mind-bending': { label: 'Mind-bending', hint: 'Twists & big ideas', glyph: '◎' },
  emotional: { label: 'Emotional', hint: 'Bring the tissues', glyph: '♡' },
  dark: { label: 'Dark', hint: 'Gritty & intense', glyph: '●' },
  romantic: { label: 'Romantic', hint: 'Love stories', glyph: '∞' },
  funny: { label: 'Funny', hint: 'Laugh out loud', glyph: '※' },
  epic: { label: 'Epic', hint: 'Grand adventures', glyph: '▲' },
};

export const ERA_INFO = {
  classic: { label: 'Classics', range: 'before 1980', big: '’50s' },
  retro: { label: '80s & 90s', range: '1980–1999', big: '’80s' },
  modern: { label: '2000s', range: '2000–2009', big: '’00s' },
  recent: { label: 'Recent', range: '2010 onwards', big: '’10s' },
};

export const DISCOVERY_INFO = {
  mainstream: { label: 'Crowd-pleasers', hint: 'The movies everyone talks about', big: 'A' },
  balanced: { label: 'A healthy mix', hint: 'Hits plus a few surprises', big: 'B' },
  'hidden-gems': { label: 'Hidden gems', hint: 'Under-the-radar treasures', big: 'C' },
};

export const AUDIENCE_INFO = {
  solo: { label: 'Just me' },
  partner: { label: 'With a partner' },
  friends: { label: 'With friends' },
  family: { label: 'With family & kids' },
};

// Deterministic two-colour screen-print palettes for fallback posters when TMDB artwork is missing.
const INKS = [
  ['#e0341b', '#fff3df', '#16130f', 'multiply'],
  ['#e9b23c', '#16130f', '#e0341b', 'multiply'],
  ['#1d4b5a', '#f1e8d6', '#e9b23c', 'normal'],
  ['#16130f', '#f1e8d6', '#e0341b', 'normal'],
  ['#e6dac2', '#16130f', '#1d4b5a', 'multiply'],
  ['#2d5a3d', '#f1e8d6', '#e0341b', 'normal'],
];

// Murmur3 hash so neighbouring movie IDs get distinct colours and geometric shapes.
function hash(n) {
  let h = Number(n) | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
export function posterInks(id) {
  const h = hash(id);
  const [bg, fg, accent, blend] = INKS[h % INKS.length];
  return { bg, fg, accent, blend, shape: (h >>> 8) % 4 };
}
/** Kept for places that need a single background (modal hero). */
export const posterGradient = (id) => posterInks(id).bg;

export const stars = (rating) => (Math.round(rating * 10) / 10).toFixed(1);
export const formatRuntime = (m) => (m ? `${Math.floor(m / 60)}h ${m % 60}m` : null);
export const pad2 = (n) => String(n).padStart(2, '0');
