/** The Forms and Give and Take screens' calls. Every error comes back as plain words to show. */
export type QuestionType = 'short' | 'long' | 'email' | 'choice' | 'checkboxes';
export type Question = { id: string; type: QuestionType; label: string; help: string; required: boolean; options: string[] };
export type FormSummary = { form_id: string; slug: string; title: string; intro: string; kind: 'standard' | 'update'; status: 'draft' | 'open' | 'closed'; questions: Question[]; created_at: string; updated_at: string; published_at: string; closed_at: string; updated_by: string; answers: number; test_answers: number; pending_delete: number; next_delete_at: string };
export type Retention = { checked_at?: string; deleted?: { form_responses: number; give_take: number; intake_queue: number } } | null;
export type FormAnswer = { response_id: string; created_at: string; name: string; email: string; answers: Array<{ id: string; label: string; value: string | string[] }>; newsletter: string; email_confirmed_at: string; intake_id: string; test: boolean; delete_requested_at: string; delete_at: string };
export type GiveTakeRow = { gt_id: string; kind: 'ask' | 'offer'; public_id: string; status: string; created_at: string; name: string; email: string; words: string; public_words: string; help_kind: string; share_consent_at: string; newsletter: string; email_confirmed_at: string; reviewer: string; reviewed_by: string; reviewed_at: string; introduced_at: string; intro_note: string; ended_at: string; delete_at: string; test: boolean; updated_at?: string };
export type Ask = GiveTakeRow & { offers: GiveTakeRow[] };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.headers || {}) } });
  } catch {
    throw new Error('Network OS could not be reached. Check your connection and try again.');
  }
  const payload = await response.json().catch(() => null) as (T & { ok?: boolean; error?: string; errors?: string[] }) | null;
  if (response.status === 401) throw new Error('Your sign-in has ended. Reload the page and sign in again.');
  if (!response.ok || !payload || payload.ok === false) {
    // With no answer to read, a change may or may not have been made: never claim it was not.
    const unread = !init?.method || init.method === 'GET' ? 'Try again in a minute.' : 'It could not be confirmed: refresh and check before trying again.';
    const err = new Error(payload?.errors?.join(' ') || payload?.error || `Something went wrong (${response.status}). ${unread}`);
    (err as Error & { status?: number }).status = response.status;
    throw err;
  }
  return payload;
}
const post = <T,>(url: string, body: unknown) => call<T>(url, { method: 'POST', body: JSON.stringify(body) });

export type FormTemplate = { title: string; slug: string; intro: string; kind: 'standard' | 'update'; questions: Array<Partial<Question> & { id: string; type: QuestionType; label: string }> };
export type GoalEntry = { goal_id: string; created_at: string; name: string; email: string; city: string; describe: string; goal: string; need: string; label: string; intro_opt_in: string; offer_help: string; work: string; linkedin: string; instagram: string; website: string; next_step: string; pain_point: string; industry: string; wall_status: 'shown' | 'held' | 'hidden'; test: string; contact_id: string; wants: string[]; matched: boolean; typed?: boolean };
export type GoalOffer = { offer_id: string; goal_id: string; created_at: string; helper_name: string; helper_email: string; ways: string[]; matched: boolean; test: boolean; owner_name: string; owner_email: string; goal: string; need: string };
export const listGoals = () => call<{ goals: GoalEntry[]; offers: GoalOffer[] }>('/api/goals-2027');
export const setOfferMatched = (offer_id: string, matched: boolean) => post<{ message: string }>('/api/goals-2027', { offer_id, matched });
export const setGoalWall = (goal_id: string, wall_status: 'shown' | 'hidden') => post<{ wall_status: string }>('/api/goals-2027', { goal_id, wall_status });
export const listForms = () => call<{ forms: FormSummary[]; retention: Retention; update_template: FormTemplate }>('/api/forms');
export const saveForm = (form: Partial<FormSummary> & { expected_updated_at?: string }) => post<{ form_id: string; updated_at: string; created?: boolean }>('/api/forms', form);
export const setFormStatus = (form_id: string, action: 'publish' | 'close' | 'reopen') => post<{ status: string }>('/api/forms/status', { form_id, action });
export const listAnswers = (form_id: string) => call<{ responses: FormAnswer[] }>(`/api/forms/responses?form_id=${encodeURIComponent(form_id)}`);
export const deleteAnswers = (form_id: string, action: 'delete' | 'undo') => post<{ changed: number }>('/api/forms/responses', { form_id, action });
export const formExportUrl = (form_id: string) => `/api/forms/export?form_id=${encodeURIComponent(form_id)}`;
export const listGiveTake = () => call<{ asks: Ask[]; reviewers: string[]; me: string; retention: Retention }>('/api/give-take');
export const reviewAsk = (body: Record<string, unknown>) => post<{ status: string }>('/api/give-take/review', body);
export const giveTakeExportUrl = (kind: 'ask' | 'offer' | 'all') => `/api/give-take/export?kind=${kind}`;
export const communityAccess = () => call<{ sign_ins: string[]; sheet_shared_with: Array<{ type: string; role: string; who: string }> | null; sheet_sharing_error?: string }>('/api/community/admin');
export const communityAdmin = (body: Record<string, unknown>) => post<{ result?: Retention; deleted?: { form_responses: number; give_take: number; intake_queue: number }; kept?: string[] }>('/api/community/admin', body);
