/**
 * GET /api/intake/forms/<slug>          a published form, for joinwestpeek.com/f/<slug>
 * GET /api/intake/forms/current-update  the open Update form, for joinwestpeek.com/update
 *
 * Called by join-west-peek-main (functions/_lib/network-os.mjs fetchForm / fetchCurrentUpdate) with
 * the shared secret. A draft is never returned: 404 until it is published. Read fresh every time,
 * so a publish, an edit or a close in Forms shows on the site on the next page load, with no build.
 */
import { currentUpdateForm, publicForm, s } from '../../../_shared/community';
import { doorGate, json, prepare, retentionQuietly, rows, storeUnavailable, type CommunityEnv } from '../../../_shared/communityStore';

export async function onRequestGet({ request, env, params }: { request: Request; env: CommunityEnv; params: { slug: string } }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  const slug = s(params.slug).toLowerCase();
  try {
    await prepare(env);
    await retentionQuietly(env);
    const forms = (await rows(env, 'forms')).map((r) => r.record);
    const row = slug === 'current-update' ? currentUpdateForm(forms) : forms.find((f) => s(f.slug) === slug);
    const form = row ? publicForm(row) : null;
    if (!form) return json({ ok: false, error_code: 'not_found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
    return json({ ok: true, form }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return storeUnavailable(error);
  }
}
