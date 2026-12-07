/**
 * GET /api/give-take  every ask with its private offers, for the Give and Take screen.
 * Signed-in operators only: names, emails and offers are shown here and nowhere else.
 */
import { giveTakeDeleteAt, REVIEWERS, s, truthy } from '../../_shared/community';
import { json, operator, prepare, rows, runRetention, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepare(env);
    const retention = await runRetention(env);
    const all = (await rows(env, 'give_take')).map((r) => r.record);
    const view = (r: Record<string, unknown>) => ({
      gt_id: s(r.gt_id), updated_at: s(r.updated_at), kind: s(r.kind), public_id: s(r.public_id), status: s(r.status), created_at: s(r.created_at), name: s(r.name), email: s(r.email),
      words: s(r.words), public_words: s(r.public_words), help_kind: s(r.help_kind), share_consent_at: s(r.share_consent_at), newsletter: s(r.newsletter),
      email_confirmed_at: s(r.email_confirmed_at), reviewer: s(r.reviewer), reviewed_by: s(r.reviewed_by), reviewed_at: s(r.reviewed_at),
      introduced_at: s(r.introduced_at), intro_note: s(r.intro_note), ended_at: s(r.ended_at), delete_at: giveTakeDeleteAt(r), test: truthy(r.test), intake_id: s(r.intake_id)
    });
    const asks = all.filter((r) => s(r.kind) === 'ask').sort((a, b) => Date.parse(s(b.created_at)) - Date.parse(s(a.created_at)))
      .map((ask) => ({ ...view(ask), offers: all.filter((o) => s(o.kind) === 'offer' && s(o.ask_public_id) === s(ask.public_id)).map(view) }));
    return json({ ok: true, asks, reviewers: REVIEWERS, me: user.email, retention });
  } catch (error) {
    return storeUnavailable(error);
  }
}
