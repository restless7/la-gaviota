/**
 * Enterprise Orthography-Flexible, Phonetic (Spanish CO) & Typo-Tolerant Search Engine.
 * Handles diacritic/accent folding (Carbón <-> carbon), common Spanish orthographic variations
 * (z/c/s, b/v, ll/y, silent h, g/j, qu/k), bounded Damerau-Levenshtein typo tolerance,
 * and relevance ranking.
 */

export function normalizeSearchText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes Colombian Spanish orthographic variations into a canonical phonetic form:
 * - Silent h removed (ahuyama -> auyama, zanahoria -> zanaoria)
 * - v -> b (uva -> uba, arveja -> arbeja)
 * - z -> s, c(e|i) -> s (zanahoria -> sanaoria, cebolla -> sebolla, cilantro -> silantro)
 * - qu(e|i) -> k, c -> k (queso -> keso, kilo -> kilo)
 * - ll -> y (ahuyama / ahullama -> auyama, cebolla -> seboya)
 * - g(e|i) -> j (berenjena / berengena -> berenjena)
 * - Collapse repeated adjacent letters (ll already handled)
 */
export function phoneticSpanish(value: string): string {
  const norm = normalizeSearchText(value);
  if (!norm) return '';
  return norm
    .replace(/qu([ei])/g, 'k$1')
    .replace(/c([ei])/g, 's$1')
    .replace(/z/g, 's')
    .replace(/v/g, 'b')
    .replace(/ll/g, 'y')
    .replace(/g([ei])/g, 'j$1')
    .replace(/c/g, 'k')
    .replace(/h/g, '')
    .replace(/(.)\1+/g, '$1');
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return 99;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function tokenMatchScore(token: string, pToken: string, words: string[], pWords: string[], normText: string, pText: string): number {
  if (words.some((w) => w.startsWith(token))) return 100;
  if (normText.includes(token)) return 85;
  if (pWords.some((w) => w.startsWith(pToken)) || pText.includes(pToken)) return 70;

  // Bounded typo tolerance for tokens >= 4 chars
  if (token.length >= 4) {
    const maxDist = token.length >= 7 ? 2 : 1;
    let bestDist = 99;
    for (const w of words) {
      if (Math.abs(w.length - token.length) <= maxDist) {
        bestDist = Math.min(bestDist, damerauLevenshtein(token, w));
      }
      // Prefix-window comparison for partial typed words (e.g. "agucate" vs "aguacates")
      if (w.length > token.length) {
        const slice = w.slice(0, token.length + 1);
        bestDist = Math.min(bestDist, damerauLevenshtein(token, slice));
      }
    }
    for (const pw of pWords) {
      if (Math.abs(pw.length - pToken.length) <= maxDist) {
        bestDist = Math.min(bestDist, damerauLevenshtein(pToken, pw));
      }
    }
    if (bestDist <= maxDist) {
      return bestDist === 1 ? 55 : 40;
    }
  }

  return 0;
}

export function matchesNormalizedText(haystackRaw: string, rawQuery: string): boolean {
  const query = normalizeSearchText(rawQuery);
  if (!query) return true;

  const normText = normalizeSearchText(haystackRaw);
  const pText = phoneticSpanish(haystackRaw);
  const words = normText.split(' ').filter(Boolean);
  const pWords = pText.split(' ').filter(Boolean);

  const tokens = query.split(' ').filter(Boolean);
  return tokens.every((token) => {
    const pToken = phoneticSpanish(token);
    return tokenMatchScore(token, pToken, words, pWords, normText, pText) > 0;
  });
}

export interface SearchableCatalogProduct {
  id?: string;
  name: string;
  category?: string;
  subcategory?: string | null;
  description?: string | null;
  kitItems?: Array<{ name: string }>;
}

export function scoreCatalogSearch(product: SearchableCatalogProduct, rawQuery: string): number {
  const query = normalizeSearchText(rawQuery);
  if (!query) return 1;

  const nameNorm = normalizeSearchText(product.name);
  const namePhonetic = phoneticSpanish(product.name);
  const nameWords = nameNorm.split(' ').filter(Boolean);
  const namePWords = namePhonetic.split(' ').filter(Boolean);

  const fullText = [
    product.id || '',
    product.name,
    product.category || '',
    product.subcategory || '',
    product.description || '',
    ...(product.kitItems?.map((k) => k.name) || []),
  ].join(' ');

  const fullNorm = normalizeSearchText(fullText);
  const fullPhonetic = phoneticSpanish(fullText);
  const fullWords = fullNorm.split(' ').filter(Boolean);
  const fullPWords = fullPhonetic.split(' ').filter(Boolean);

  const tokens = query.split(' ').filter(Boolean);
  let totalScore = 0;

  for (const token of tokens) {
    const pToken = phoneticSpanish(token);
    const nameScore = tokenMatchScore(token, pToken, nameWords, namePWords, nameNorm, namePhonetic);
    if (nameScore > 0) {
      totalScore += nameScore * 2; // Boost title/name matches
      continue;
    }
    const bodyScore = tokenMatchScore(token, pToken, fullWords, fullPWords, fullNorm, fullPhonetic);
    if (bodyScore === 0) return 0; // All query tokens must match somewhere
    totalScore += bodyScore;
  }

  if (nameNorm === query) totalScore += 300;
  else if (nameNorm.startsWith(query)) totalScore += 150;

  return totalScore;
}

export function matchesCatalogSearch(
  product: SearchableCatalogProduct,
  rawQuery: string
): boolean {
  return scoreCatalogSearch(product, rawQuery) > 0;
}
