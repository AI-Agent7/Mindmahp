/**
 * Pure ranking helpers used by the local store. They mirror the SQL
 * `search_nodes` function: semantic + full-text + fuzzy label, fused with
 * Reciprocal Rank Fusion (k = 60).
 */

const STOPWORDS = new Set(
  "a an and are as at be but by do does for from has have i if in into is it its me my of on or our so that the their them then there these they this to was we what when where which who why will with you your".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

/** Very small suffix stripper; good enough to match "chatbots" with "chatbot". */
function stem(t: string) {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 4 && t.endsWith("ing")) return t.slice(0, -3);
  if (t.length > 3 && t.endsWith("es")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

function trigrams(s: string): Set<string> {
  const padded = `  ${s.toLowerCase().trim()} `;
  const out = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) out.add(padded.slice(i, i + 3));
  return out;
}

/**
 * Like pg_trgm's word_similarity: the best trigram similarity between the
 * label and any word (or the whole) of the query.
 */
export function wordSimilarity(query: string, label: string): number {
  const target = trigrams(label);
  const candidates = [query, ...query.split(/\s+/)].filter(Boolean);
  let best = 0;
  for (const c of candidates) {
    const q = trigrams(c);
    let shared = 0;
    for (const g of q) if (target.has(g)) shared++;
    const sim = shared / (q.size + target.size - shared);
    if (sim > best) best = sim;
  }
  return best;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Weighted term overlap: label hits count 3x, tags 2x, summary 1x. */
export function lexicalScore(
  queryTokens: string[],
  doc: { label: string; summary: string; tags: string[] },
): number {
  if (queryTokens.length === 0) return 0;
  const label = new Set(tokenize(doc.label));
  const tags = new Set(tokenize(doc.tags.join(" ")));
  const summary = new Set(tokenize(doc.summary));
  let score = 0;
  for (const t of new Set(queryTokens)) {
    if (label.has(t)) score += 3;
    if (tags.has(t)) score += 2;
    if (summary.has(t)) score += 1;
  }
  return score;
}

export interface RankableDoc {
  id: string;
  label: string;
  summary: string;
  tags: string[];
  importance: number;
  pinned: boolean;
  embedding: number[] | null;
}

const K = 60;

export function hybridRank<T extends RankableDoc>(
  docs: T[],
  query: string,
  queryEmbedding: number[] | null,
  limit: number,
): Array<{ doc: T; score: number; similarity: number | null; textMatch: boolean }> {
  const pool = limit * 3;
  const scores = new Map<string, number>();
  const sims = new Map<string, number>();
  const text = new Set<string>();
  const add = (ranked: T[], weight: number) =>
    ranked.slice(0, pool).forEach((d, i) => {
      scores.set(d.id, (scores.get(d.id) ?? 0) + weight / (K + i + 1));
    });

  if (queryEmbedding) {
    add(
      docs
        .filter((d) => d.embedding)
        .map((d) => ({ d, s: cosine(queryEmbedding, d.embedding!) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, pool)
        .map((x) => (sims.set(x.d.id, x.s), x.d)),
      1.2,
    );
  }

  const qTokens = tokenize(query);
  add(
    docs
      .map((d) => ({ d, s: lexicalScore(qTokens, d) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, pool)
      .map((x) => (text.add(x.d.id), x.d)),
    1,
  );

  add(
    docs
      .map((d) => ({ d, s: wordSimilarity(query, d.label) }))
      .filter((x) => x.s > 0.35)
      .sort((a, b) => b.s - a.s)
      .slice(0, pool)
      .map((x) => (text.add(x.d.id), x.d)),
    0.8,
  );

  const byId = new Map(docs.map((d) => [d.id, d]));
  return [...scores.entries()]
    .map(([id, s]) => {
      const doc = byId.get(id)!;
      const boost = 1 + (doc.importance - 3) * 0.05 + (doc.pinned ? 0.1 : 0);
      return { doc, score: s * boost, similarity: sims.get(id) ?? null, textMatch: text.has(id) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * How sure recall must be before a memory counts as "used". With a small
 * mind, vector search ranks every memory, related or not, so ranking alone
 * would light up (and feed the model) the whole map on every question.
 */
export const RELEVANCE = {
  /** A memory with no word match needs at least this cosine similarity. */
  minSimilarity: 0.66,
  /** ...and must be within this much of the best match. */
  spread: 0.07,
} as const;

/** Keep only the hits that really relate to the query. */
export function relevantHits<H extends { similarity?: number | null; textMatch?: boolean }>(
  hits: H[],
): H[] {
  const best = Math.max(-1, ...hits.map((h) => h.similarity ?? -1));
  return hits.filter(
    (h) =>
      h.textMatch ||
      (h.similarity != null &&
        h.similarity >= RELEVANCE.minSimilarity &&
        h.similarity >= best - RELEVANCE.spread),
  );
}
