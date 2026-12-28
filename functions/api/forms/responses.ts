/**
 * GET /api/forms/responses?form_id=…  the form's answers, newest first.
 * POST /api/forms/responses { form_id, action: "delete" | "undo" }  "Delete answers": hidden at once,
 * gone for good after 30 days unless undone.
 */
import { DELETE_UNDO_DAYS, responseDeleteAt, s, truthy } from '../../_shared/community';
import { addVersions, findRow, json, operator, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

type Ctx = { request: Request; env: CommunityEnv };

export async function onRequestGet({ request, env }: Ctx) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  const formId = s(new URL(request.url).searchParams.get('form_id'));
  try {
    await prepare(env);
    const form = findRow(await rows(env, 'forms'), 'form_id', formId);
    if (!form) return json({ ok: false, error: 'That form no longer exists. Reload Forms.' }, { status: 404 });
    const list = (await rows(env, 'form_responses')).map((r) => r.record).filter((r) => s(r.form_id) === formId)
      .sort((a, b) => Date.parse(s(b.created_at)) - Date.parse(s(a.created_at)))
      .map((r) => {
        let answers: unknown = [];
        try { answers = JSON.parse(s(r.answers_json) || '[]'); } catch { answers = []; }
        return { response_id: s(r.response_id), created_at: s(r.created_at), name: s(r.name), email: s(r.email), answers, newsletter: s(r.newsletter), email_confirmed_at: s(r.email_confirmed_at), intake_id: s(r.intake_id), test: truthy(r.test), delete_requested_at: s(r.delete_requested_at), delete_at: responseDeleteAt(r, form.record) };
      });
    return json({ ok: true, responses: list });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequestPost({ request, env }: Ctx) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Send JSON.' }, { status: 400 }); }
  const action = s(body.action);
  if (action !== 'delete' && action !== 'undo') return json({ ok: false, error: 'action must be delete or undo.' }, { status: 400 });
  try {
    await prepare(env);
    const formId = s(body.form_id);
    if (!findRow(await rows(env, 'forms'), 'form_id', formId)) return json({ ok: false, error: 'That form no longer exists. Reload Forms.' }, { status: 404 });
    const mine = (await rows(env, 'form_responses')).filter((r) => s(r.record.form_id) === formId && (action === 'delete' ? !s(r.record.delete_requested_at) : Boolean(s(r.record.delete_requested_at))));
    const now = new Date().toISOString();
    // One write for all of them, so they are never left half done.
    await addVersions(env, 'form_responses', mine.map((row) => ({ from: row, record: { ...row.record, delete_requested_at: action === 'delete' ? now : '', delete_requested_by: action === 'delete' ? user.email : '' } })));
    return json({ ok: true, changed: mine.length, gone_after_days: action === 'delete' ? DELETE_UNDO_DAYS : 0 });
  } catch (error) {
    return storeUnavailable(error);
  }
}
