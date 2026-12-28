/**
 * POST /api/forms/status  { form_id, action: "publish" | "close" | "reopen" }
 * Publish makes joinwestpeek.com/f/<slug> live on the next page load (an Update form also serves
 * joinwestpeek.com/update). Close refuses new answers and KEEPS every answer ("Closing a form keeps
 * its answers"); the 24-month retention clock starts at close and stops if it is reopened.
 */
import { nextFormStatus, s } from '../../_shared/community';
import { addVersions, findRow, json, operator, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestPost({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Send JSON.' }, { status: 400 }); }
  try {
    await prepare(env);
    const row = findRow(await rows(env, 'forms'), 'form_id', s(body.form_id));
    if (!row) return json({ ok: false, error: 'That form no longer exists. Reload Forms.' }, { status: 404 });
    const next = nextFormStatus(s(row.record.status) || 'draft', s(body.action));
    if (!next) return json({ ok: false, error: `A ${s(row.record.status) || 'draft'} form cannot be ${s(body.action) || 'changed'}d.` }, { status: 409 });
    const now = new Date().toISOString();
    const record = { ...row.record, status: next, updated_at: now, updated_by: user.email,
      published_at: s(body.action) === 'publish' || s(body.action) === 'reopen' ? now : s(row.record.published_at),
      closed_at: next === 'closed' ? now : '' };
    const [saved] = await addVersions(env, 'forms', [{ from: row, record }]);
    return json({ ok: true, status: next, updated_at: s(saved.updated_at) });
  } catch (error) {
    return storeUnavailable(error);
  }
}
