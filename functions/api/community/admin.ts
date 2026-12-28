/**
 * POST /api/community/admin  { action, … }  the housekeeping buttons on Forms and Give and Take:
 *   retention       run the retention rules now (they also run whenever either screen opens)
 *   clear_test      delete every TEST entry (the end-to-end test's fake answers, asks and offers)
 *   remove_person   { email, confirm: email }  delete every answer, ask and offer from one address
 *                   ("When someone emails asking to be removed"); their contact stays unless removed
 *                   from the network list separately
 * GET  /api/community/admin  who the master network sheet is shared with (read from Google Drive)
 */
import { isEmail, s } from '../../_shared/community';
import { clearTestEntries, json, operator, prepare, removePerson, runRetention, storeUnavailable, tracked, type CommunityEnv } from '../../_shared/communityStore';
import { allowedEmails } from '../../_shared/auth';
import { readSheetSharing } from '../../_shared/sheets';

type Ctx = { request: Request; env: CommunityEnv };

export async function onRequestGet({ request, env }: Ctx) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  const signIns = allowedEmails(env);
  try {
    const sharing = await readSheetSharing(env);
    return json({ ok: true, sign_ins: signIns, sheet_shared_with: sharing });
  } catch (error) {
    console.error('sheet sharing', String(error).slice(0, 200));
    return json({ ok: true, sign_ins: signIns, sheet_shared_with: null, sheet_sharing_error: 'Could not read the sheet\'s sharing list from Google Drive just now. Open the sheet and use Share to see it.' });
  }
}

export async function onRequestPost({ request, env: bound }: Ctx) {
  const user = await operator(request, bound);
  if (user instanceof Response) return user;
  const env = tracked(bound);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Send JSON.' }, { status: 400 }); }
  try {
    await prepare(env);
    const action = s(body.action);
    if (action === 'retention') return json({ ok: true, result: await runRetention(env, { force: true }) });
    if (action === 'clear_test') {
      const { kept, ...deleted } = await clearTestEntries(env);
      return json({ ok: true, deleted, kept });
    }
    if (action === 'remove_person') {
      const email = s(body.email).toLowerCase();
      if (!isEmail(email)) return json({ ok: false, error: 'Enter the email address to remove.' }, { status: 400 });
      if (s(body.confirm).toLowerCase() !== email) return json({ ok: false, error: 'Type the same address again to confirm.' }, { status: 400 });
      const { kept, ...deleted } = await removePerson(env, email);
      return json({ ok: true, deleted, kept, by: user.email });
    }
    return json({ ok: false, error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}
