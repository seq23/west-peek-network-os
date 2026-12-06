/**
 * Short-lived per-sheet member-count cache shared between GET /api/intake/member-count and the
 * routes that add, archive, restore or delete contacts (site-form.ts, test-entries.ts,
 * contacts/create.ts, contacts/status.ts, intake/review.ts), so any membership change updates the
 * count immediately on the same isolate instead of waiting 60 seconds.
 */
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; count: number }>();

const keyFor = (sheetId: string | undefined) => String(sheetId ?? '').trim();

export function getCachedMemberCount(sheetId: string | undefined): number | null {
  const hit = cache.get(keyFor(sheetId));
  return hit && Date.now() - hit.at < TTL_MS ? hit.count : null;
}

export function setCachedMemberCount(sheetId: string | undefined, count: number): void {
  cache.set(keyFor(sheetId), { at: Date.now(), count });
}

export function clearMemberCountCache(sheetId?: string): void {
  if (sheetId === undefined) { cache.clear(); return; }
  cache.delete(keyFor(sheetId));
}
