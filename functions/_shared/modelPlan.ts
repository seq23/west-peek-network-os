/**
 * The only place this repo names a Claude model. Ids come from the model plan
 * (boss-os src/shared/models/chains.json, her yes 4 Dec 2026). A Pages Function can
 * reach only the plan's claude_api lane, so each job takes that lane's row of its kind.
 * No env override: a stale secret must never pick a retired model again.
 */
export const MODEL_PLAN = {
  /** Kind 3, reading and sorting: suggestions, intake extraction (text and image), intro ranking. */
  reading: 'claude-haiku-5-5',
  /** Kind 1, high stakes: drafts written to real people under her name (introductions, thank-you notes). */
  peopleDrafts: 'claude-opus-5-5'
} as const;
