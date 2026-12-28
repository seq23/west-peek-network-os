/**
 * GET  /api/forms  every form with its answer count, the retention check's last result, and
 *                  update_template (today's Update, word for word; the one copy is community.ts)
 * POST /api/forms  create a form (a draft) or save its title, introduction and questions
 * Signed-in operators only. Editing an open form changes its joinwestpeek.com page on the next load.
 */
import { responseDeleteAt, s, truthy, updateTemplate, validateFormInput, parseQuestions } from '../../_shared/community';
import { addVersions, append, findRow, json, operator, prepare, rows, runRetention, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

type Ctx = { request: Request; env: CommunityEnv };

export async function onRequestGet({ request, env }: Ctx) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepare(env);
    const retention = await runRetention(env);
    const [forms, responses] = await Promise.all([rows(env, 'forms'), rows(env, 'form_responses')]);
    const list = forms.map(({ record: f }) => {
      const mine = responses.filter((r) => s(r.record.form_id) === s(f.form_id)).map((r) => r.record);
      const deleteDates = mine.map((r) => responseDeleteAt(r, f)).filter(Boolean).sort();
      return {
        form_id: s(f.form_id), slug: s(f.slug), title: s(f.title), intro: s(f.intro), kind: s(f.kind) || 'standard', status: s(f.status) || 'draft',
        questions: parseQuestions(f), created_at: s(f.created_at), updated_at: s(f.updated_at), published_at: s(f.published_at), closed_at: s(f.closed_at), updated_by: s(f.updated_by),
        answers: mine.filter((r) => !s(r.delete_requested_at)).length,
        test_answers: mine.filter((r) => truthy(r.test)).length,
        pending_delete: mine.filter((r) => s(r.delete_requested_at)).length,
        next_delete_at: deleteDates[0] || ''
      };
    }).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    return json({ ok: true, forms: list, retention, update_template: updateTemplate() });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequestPost({ request, env }: Ctx) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Send the form as JSON.' }, { status: 400 }); }
  try {
    await prepare(env);
    const forms = await rows(env, 'forms');
    const existing = findRow(forms, 'form_id', s(body.form_id));
    if (s(body.form_id) && !existing) return json({ ok: false, error: 'That form no longer exists. Reload Forms.' }, { status: 404 });
    if (existing && s(body.expected_updated_at) && s(body.expected_updated_at) !== s(existing.record.updated_at)) {
      return json({ ok: false, error: 'Someone else saved this form since you opened it. Reload it, then make your change again.', error_code: 'STALE_FORM' }, { status: 409 });
    }
    const checked = validateFormInput(body, forms.map((r) => r.record));
    if (!checked.form) return json({ ok: false, errors: checked.errors, error: checked.errors?.[0] }, { status: 400 });
    const now = new Date().toISOString();
    const fields = { slug: checked.form.slug, title: checked.form.title, intro: checked.form.intro, kind: checked.form.kind, questions_json: JSON.stringify(checked.form.questions), updated_at: now, updated_by: user.email };
    if (existing) {
      if (s(existing.record.status) !== 'draft' && s(existing.record.slug) !== fields.slug) return json({ ok: false, error: 'A published form keeps its page name, so links already shared keep working.' }, { status: 400 });
      const [saved] = await addVersions(env, 'forms', [{ from: existing, record: { ...existing.record, ...fields } }]);
      return json({ ok: true, form_id: s(saved.form_id), updated_at: s(saved.updated_at) });
    }
    const formId = `form_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    await append(env, 'forms', { form_id: formId, created_at: now, status: 'draft', created_by: user.email, ...fields });
    return json({ ok: true, form_id: formId, updated_at: now, created: true });
  } catch (error) {
    return storeUnavailable(error);
  }
}
