import { useEffect, useMemo, useState } from 'react';
import { Header } from './App';
import { CommunityHousekeeping } from './CommunityHousekeeping';
import { friendlyWhen } from './format';
import { deleteAnswers, formExportUrl, listAnswers, listForms, saveForm, setFormStatus, type FormAnswer, type FormSummary, type Question, type QuestionType, type Retention } from '../services/communityClient';

const TYPE_LABELS: Record<QuestionType, string> = { short: 'Short answer', long: 'Long answer', email: 'Email address', choice: 'Pick one', checkboxes: 'Pick any' };
const NEWSLETTER_LABEL = 'Send me West Peek news and event invites (optional).';
const SITE = 'https://joinwestpeek.com';

type Draft = { form_id?: string; title: string; slug: string; intro: string; kind: 'standard' | 'update'; questions: Array<Question & { optionsText: string; key: string }>; status: FormSummary['status']; updated_at?: string };

let keySeq = 0;
const newKey = () => `q${++keySeq}`;
const toDraft = (f: FormSummary): Draft => ({ form_id: f.form_id, title: f.title, slug: f.slug, intro: f.intro, kind: f.kind, status: f.status, updated_at: f.updated_at, questions: f.questions.map((q) => ({ ...q, help: q.help || '', options: q.options || [], optionsText: (q.options || []).join('\n'), key: newKey() })) });
const blank = (): Draft => ({ title: '', slug: '', intro: '', kind: 'standard', status: 'draft', questions: [{ id: '', type: 'short', label: '', help: '', required: false, options: [], optionsText: '', key: newKey() }] });

/** Today's Update questions on joinwestpeek.com/update, word for word (functions/_shared/community.ts updateTemplate). */
function updateDraft(): Draft {
  const q = (id: string, type: QuestionType, label: string, help = '', options: string[] = []) => ({ id, type, label, help, required: false, options, optionsText: options.join('\n'), key: newKey() });
  return { title: 'The Update', slug: 'the-update', intro: 'Tell us what is going on with you and your work.', kind: 'update', status: 'draft', questions: [
    q('company', 'short', 'Company or Project'), q('role', 'short', 'Role or Title'), q('city', 'short', 'City'),
    q('win_or_progress', 'long', 'Win or Progress'), q('help_needed', 'long', 'Help Needed'), q('current_challenge', 'long', 'Current Challenge'),
    q('introduction_requested', 'short', 'Introduction Requested'), q('workshop_topics', 'short', 'Workshop Topics'),
    q('dinner_city', 'short', 'Your city', 'When enough of us are in the same city - or passing through - we put a table together.'),
    q('community_shoutout', 'long', "Shout out someone you're proud of and want to hype up."),
    q('okay_to_share_publicly', 'choice', 'Can we share your wins with the broader community in our newsletter?', '', ['Yes', 'No']),
    q('additional_context', 'long', 'Additional updates.')
  ] };
}
const pageUrl = (f: { slug: string; kind: string }) => `${SITE}/f/${f.slug}`;

export function FormsPage({ openIntake }: { openIntake: () => void }) {
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [retention, setRetention] = useState<Retention>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [answersFor, setAnswersFor] = useState<FormSummary | null>(null);
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function load(message?: string) {
    setLoadError('');
    try {
      const result = await listForms();
      setForms(result.forms); setRetention(result.retention);
      if (message) setStatus(message);
      return result.forms;
    } catch (error) { setLoadError(error instanceof Error ? error.message : 'Forms could not load.'); return null; }
  }
  useEffect(() => { void load(); }, []);

  async function save(publishAfter = false) {
    if (!draft || busy) return;
    setBusy(true); setErrors([]); setStatus('Saving…');
    try {
      const saved = await saveForm({ form_id: draft.form_id, title: draft.title, slug: draft.slug, intro: draft.intro, kind: draft.kind, expected_updated_at: draft.updated_at, questions: draft.questions.map((q) => ({ id: q.id, type: q.type, label: q.label, help: q.help, required: q.required, options: q.optionsText.split('\n').map((o) => o.trim()).filter(Boolean) })) });
      if (publishAfter) await setFormStatus(saved.form_id, 'publish');
      const list = await load();
      const fresh = list?.find((f) => f.form_id === saved.form_id);
      setStatus(publishAfter ? `Published. The page is live at ${fresh ? pageUrl(fresh) : SITE} on its next load.` : draft.status === 'open' ? 'Saved. The live page shows the change on its next load.' : 'Saved as a draft. Nothing is public until you publish it.');
      setDraft(fresh ? toDraft(fresh) : null);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save. Nothing was changed.';
      setErrors(message.split(/(?<=\.)\s+(?=[A-Z])/)); setStatus('');
    } finally { setBusy(false); }
  }

  async function changeStatus(form: FormSummary, action: 'publish' | 'close' | 'reopen') {
    const confirmText = action === 'publish' ? `Publish "${form.title}"? Its page goes live at ${pageUrl(form)}${form.kind === 'update' ? ` and at ${SITE}/update` : ''}.`
      : action === 'close' ? `Close "${form.title}"? The page will say it is closed and take no new answers. Every answer is kept.`
      : `Reopen "${form.title}"? Its page takes answers again.`;
    if (busy || !window.confirm(confirmText)) return;
    setBusy(true); setStatus(action === 'close' ? 'Closing…' : 'Publishing…');
    try {
      await setFormStatus(form.form_id, action);
      const list = await load(action === 'close' ? `Closed. Its ${form.answers} answer(s) are kept.` : `Live at ${pageUrl(form)}.`);
      const fresh = list?.find((f) => f.form_id === form.form_id);
      if (draft?.form_id === form.form_id && fresh) setDraft(toDraft(fresh));
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not change it. Nothing was changed.'); }
    finally { setBusy(false); }
  }

  const editing = draft !== null;
  return <>
    <Header eyebrow="Forms" title="Forms for joinwestpeek.com" subtitle="Make a form here and publish it: its page appears on joinwestpeek.com with no one to ask. Answers come back to the Intake Queue for review." />
    {status && <div className="notice" role="status" aria-live="polite" style={{ marginBottom: 16 }}>{status}</div>}
    {loadError && <div className="notice error-notice" role="alert" style={{ marginBottom: 16 }}>{loadError} <button className="btn" type="button" onClick={() => void load()}>Try again</button></div>}
    {!editing && !answersFor && <>
      <section className="card first-run" aria-label="How Forms works">
        <h2>How this works</h2>
        <ol className="clean-list numbered">
          <li><strong>New form</strong>, or <strong>Start from today's Update</strong> to copy the current Update questions word for word.</li>
          <li>Write the questions, then <strong>Publish</strong>. The page is <code>joinwestpeek.com/f/&lt;page name&gt;</code>; an Update form also serves <code>joinwestpeek.com/update</code>.</li>
          <li>Answers land here and in the <strong>Intake Queue</strong>. <strong>Close</strong> stops new answers and keeps every one.</li>
        </ol>
        <p className="muted">Every form asks for name and email and carries a separate, unticked "{NEWSLETTER_LABEL}" box. You cannot remove or pre-tick it.</p>
        <div className="actions">
          <button className="btn primary" type="button" onClick={() => { setErrors([]); setDraft(blank()); }}>New form</button>
          <button className="btn" type="button" onClick={() => { setErrors([]); setDraft(updateDraft()); }}>Start from today's Update</button>
        </div>
      </section>
      {forms === null && !loadError && <div className="card" aria-busy="true"><p className="muted">Loading forms from the master network sheet…</p></div>}
      {forms && forms.length === 0 && <div className="card empty-state"><h2>No forms yet</h2><p>Create your first one with <strong>New form</strong> above.</p></div>}
      {forms && forms.length > 0 && <div className="list">{forms.map((f) => <article className="card record-card" key={f.form_id}>
        <div className="record-header"><div><h2>{f.title}</h2><p className="muted">{f.kind === 'update' ? 'Update form · ' : ''}{f.questions.length} question(s) · last saved {friendlyWhen(f.updated_at)}{f.updated_by ? ` by ${f.updated_by}` : ''}</p></div><span className={`badge status-${f.status}`}>{f.status === 'open' ? 'Open' : f.status === 'closed' ? 'Closed' : 'Draft'}</span></div>
        {f.status !== 'draft' ? <p><a href={pageUrl(f)} target="_blank" rel="noopener noreferrer">{pageUrl(f)}</a>{f.kind === 'update' && f.status === 'open' ? <> · also <a href={`${SITE}/update`} target="_blank" rel="noopener noreferrer">{SITE}/update</a></> : null}</p> : <p className="muted">Not public yet.</p>}
        <p><strong>{f.answers}</strong> answer(s){f.test_answers ? ` (${f.test_answers} TEST)` : ''}{f.pending_delete ? ` · ${f.pending_delete} waiting to be deleted` : ''}{f.next_delete_at ? ` · next deletion ${friendlyWhen(f.next_delete_at)}` : ''}</p>
        <div className="actions">
          <button className="btn" type="button" onClick={() => { setErrors([]); setDraft(toDraft(f)); }}>Edit questions</button>
          <button className="btn" type="button" onClick={() => setAnswersFor(f)}>See answers</button>
          {f.status === 'draft' && <button className="btn primary" type="button" disabled={busy} onClick={() => void changeStatus(f, 'publish')}>Publish</button>}
          {f.status === 'open' && <button className="btn danger" type="button" disabled={busy} onClick={() => void changeStatus(f, 'close')}>Close</button>}
          {f.status === 'closed' && <button className="btn" type="button" disabled={busy} onClick={() => void changeStatus(f, 'reopen')}>Reopen</button>}
        </div>
      </article>)}</div>}
      <CommunityHousekeeping retention={retention} onChanged={(m) => void load(m)} />
    </>}
    {editing && draft && <FormEditor draft={draft} setDraft={setDraft} errors={errors} busy={busy} onCancel={() => { setDraft(null); setErrors([]); }} onSave={() => void save(false)} onSaveAndPublish={() => void save(true)} />}
    {answersFor && <AnswersView form={answersFor} onBack={() => { setAnswersFor(null); void load(); }} openIntake={openIntake} />}
  </>;
}

function FormEditor({ draft, setDraft, errors, busy, onCancel, onSave, onSaveAndPublish }: { draft: Draft; setDraft: (d: Draft) => void; errors: string[]; busy: boolean; onCancel: () => void; onSave: () => void; onSaveAndPublish: () => void }) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setQ = (index: number, patch: Partial<Draft['questions'][number]>) => set({ questions: draft.questions.map((q, i) => i === index ? { ...q, ...patch } : q) });
  const move = (index: number, by: number) => { const next = [...draft.questions]; const [q] = next.splice(index, 1); next.splice(index + by, 0, q); set({ questions: next }); };
  const published = draft.status !== 'draft';
  const slugPreview = draft.slug || draft.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return <div className="grid cols-2 forms-editor">
    <form className="card form" onSubmit={(e) => { e.preventDefault(); onSave(); }} aria-labelledby="editor-title">
      <h2 id="editor-title">{draft.form_id ? `Edit "${draft.title || 'form'}"` : 'New form'}</h2>
      {published && <p className="notice">This form is {draft.status}. Saving changes its live page on the next load.</p>}
      {errors.length > 0 && <div className="notice error-notice" role="alert"><strong>Not saved yet:</strong><ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      <div className="field"><label htmlFor="f-title">Title</label><input id="f-title" required maxLength={140} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></div>
      <div className="field"><label htmlFor="f-slug">Page name</label><input id="f-slug" value={draft.slug} disabled={published} placeholder={slugPreview || 'made from the title'} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} aria-describedby="f-slug-help" /><p className="muted small" id="f-slug-help">{published ? 'Kept once published, so links already shared keep working.' : `The page will be joinwestpeek.com/f/${slugPreview || '…'}`}</p></div>
      <div className="field"><label htmlFor="f-intro">Introduction (optional)</label><textarea id="f-intro" maxLength={1200} value={draft.intro} onChange={(e) => set({ intro: e.target.value })} /></div>
      <div className="field"><label htmlFor="f-kind">Kind</label><select id="f-kind" value={draft.kind} onChange={(e) => set({ kind: e.target.value as Draft['kind'] })}><option value="standard">Standard form</option><option value="update">Update form (also served at joinwestpeek.com/update while open)</option></select></div>
      <h3>Questions</h3>
      {draft.questions.map((q, i) => <fieldset className="mini-card question-editor" key={q.key}>
        <legend>Question {i + 1}</legend>
        <div className="field"><label htmlFor={`q-label-${q.key}`}>Wording</label><input id={`q-label-${q.key}`} required maxLength={300} value={q.label} onChange={(e) => setQ(i, { label: e.target.value })} /></div>
        <div className="grid cols-2">
          <div className="field"><label htmlFor={`q-type-${q.key}`}>Answer type</label><select id={`q-type-${q.key}`} value={q.type} onChange={(e) => setQ(i, { type: e.target.value as QuestionType })}>{(Object.keys(TYPE_LABELS) as QuestionType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}</select></div>
          <label className="check-row"><input type="checkbox" checked={q.required} onChange={(e) => setQ(i, { required: e.target.checked })} /> Required</label>
        </div>
        {(q.type === 'choice' || q.type === 'checkboxes') && <div className="field"><label htmlFor={`q-opts-${q.key}`}>Choices, one per line</label><textarea id={`q-opts-${q.key}`} rows={3} value={q.optionsText} onChange={(e) => setQ(i, { optionsText: e.target.value })} /></div>}
        <div className="field"><label htmlFor={`q-help-${q.key}`}>Help text (optional)</label><input id={`q-help-${q.key}`} maxLength={500} value={q.help} onChange={(e) => setQ(i, { help: e.target.value })} /></div>
        <div className="actions">
          <button className="btn" type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move question ${i + 1} up`}>Move up</button>
          <button className="btn" type="button" disabled={i === draft.questions.length - 1} onClick={() => move(i, 1)} aria-label={`Move question ${i + 1} down`}>Move down</button>
          <button className="btn danger" type="button" disabled={draft.questions.length === 1} onClick={() => set({ questions: draft.questions.filter((_, j) => j !== i) })}>Remove</button>
        </div>
      </fieldset>)}
      <button className="btn" type="button" onClick={() => set({ questions: [...draft.questions, { id: '', type: 'short', label: '', help: '', required: false, options: [], optionsText: '', key: newKey() }] })}>Add a question</button>
      <div className="actions action-footer">
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Saving…' : published ? 'Save changes' : 'Save draft'}</button>
        {!published && <button className="btn" type="button" disabled={busy} onClick={() => { if (window.confirm('Save and publish? The page goes live on joinwestpeek.com.')) onSaveAndPublish(); }}>Save and publish</button>}
        <button className="btn" type="button" onClick={onCancel}>Back to forms</button>
      </div>
    </form>
    <section className="card form-preview" aria-label="Preview">
      <h2>Preview</h2>
      <p className="muted">How the page reads on joinwestpeek.com (the site draws it in its own look).</p>
      <h3>{draft.title || 'Untitled form'}</h3>
      {draft.intro && <p>{draft.intro}</p>}
      <p><strong>Name</strong><br /><span className="muted">required</span></p>
      <p><strong>Email</strong><br /><span className="muted">required</span></p>
      {draft.questions.map((q) => <p key={q.key}><strong>{q.label || '(no wording yet)'}</strong>{!q.required && <span className="muted"> (optional)</span>}<br /><span className="muted">{TYPE_LABELS[q.type]}{(q.type === 'choice' || q.type === 'checkboxes') && q.optionsText.trim() ? `: ${q.optionsText.split('\n').filter((o) => o.trim()).join(' · ')}` : ''}</span>{q.help && <><br /><span className="muted small">{q.help}</span></>}</p>)}
      <p><label className="check-row"><input type="checkbox" disabled /> {NEWSLETTER_LABEL}</label></p>
    </section>
  </div>;
}

function AnswersView({ form, onBack, openIntake }: { form: FormSummary; onBack: () => void; openIntake: () => void }) {
  const [rows, setRows] = useState<FormAnswer[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const load = () => listAnswers(form.form_id).then((r) => { setRows(r.responses); setError(''); }).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, [form.form_id]);
  const visible = useMemo(() => (rows || []).filter((r) => !r.delete_requested_at), [rows]);
  const pending = (rows || []).filter((r) => r.delete_requested_at);
  const questions = form.questions;
  const show = (v: unknown) => Array.isArray(v) ? v.join(', ') : String(v || '');
  async function del(action: 'delete' | 'undo') {
    if (action === 'delete' && !window.confirm(`Delete all ${visible.length} answer(s) to "${form.title}"? They are hidden now and gone for good after 30 days, unless you undo it here.`)) return;
    try { const r = await deleteAnswers(form.form_id, action); setStatus(action === 'delete' ? `${r.changed} answer(s) will be deleted in 30 days. Undo any time before then.` : `${r.changed} answer(s) restored.`); await load(); }
    catch (e) { setStatus(e instanceof Error ? e.message : 'Nothing was changed.'); }
  }
  return <section className="card" aria-labelledby="answers-title">
    <div className="record-header"><div><h2 id="answers-title">Answers to "{form.title}"</h2><p className="muted">{rows ? `${visible.length} answer(s)` : 'Loading…'} · {form.status === 'closed' ? 'closed, answers kept' : form.status}</p></div>
      <div className="actions"><a className="btn" href={formExportUrl(form.form_id)} download>Export CSV</a><button className="btn" type="button" onClick={openIntake}>Open the Intake Queue</button><button className="btn" type="button" onClick={onBack}>Back to forms</button></div></div>
    {status && <p className="notice" role="status">{status}</p>}
    {error && <p className="notice error-notice" role="alert">{error} <button className="btn" type="button" onClick={() => void load()}>Try again</button></p>}
    {rows && visible.length === 0 && <p className="empty-state">No answers yet.{form.status === 'draft' ? ' Publish the form to start collecting them.' : ''}</p>}
    {visible.length > 0 && <div className="table-scroll"><table className="table answers-table"><thead><tr><th>When</th><th>Name</th><th>Email</th>{questions.map((q) => <th key={q.id}>{q.label}</th>)}<th>Newsletter</th></tr></thead>
      <tbody>{visible.map((r) => <tr key={r.response_id}><td>{friendlyWhen(r.created_at)}{r.test ? <span className="badge">TEST</span> : null}</td><td>{r.name}</td><td>{r.email}</td>{questions.map((q) => <td key={q.id}>{show(r.answers.find((a) => a.id === q.id)?.value)}</td>)}<td>{r.newsletter === 'yes' ? `Yes${r.email_confirmed_at ? ' (email confirmed)' : ''}` : 'No'}</td></tr>)}</tbody></table></div>}
    <div className="actions">
      {visible.length > 0 && <button className="btn danger" type="button" onClick={() => void del('delete')}>Delete answers</button>}
      {pending.length > 0 && <button className="btn" type="button" onClick={() => void del('undo')}>Undo delete ({pending.length} waiting, gone {friendlyWhen(pending[0].delete_at)})</button>}
    </div>
  </section>;
}
