/** GET /api/forms/export?form_id=…  the form's answers as CSV (formula-safe), at any time, open or closed. */
import { responsesCsv, s, slugify } from '../../_shared/community';
import { csvResponse, findRow, json, operator, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  const formId = s(new URL(request.url).searchParams.get('form_id'));
  try {
    await prepare(env);
    const form = findRow(await rows(env, 'forms'), 'form_id', formId);
    if (!form) return json({ ok: false, error: 'That form no longer exists. Reload Forms.' }, { status: 404 });
    const list = (await rows(env, 'form_responses')).map((r) => r.record).filter((r) => s(r.form_id) === formId && !s(r.delete_requested_at));
    return csvResponse(`${slugify(s(form.record.slug)) || 'form'}-answers-${new Date().toISOString().slice(0, 10)}.csv`, responsesCsv(form.record, list));
  } catch (error) {
    return storeUnavailable(error);
  }
}
