import { useEffect, useState } from 'react';
import { communityAccess, communityAdmin, type Retention } from '../services/communityClient';
import { friendlyWhen } from './format';

/**
 * Shared by Forms and Give and Take: who can see the answers (checked, not guessed), the
 * retention rules and their last run, clearing TEST entries, and removing one person's answers.
 */
export function CommunityHousekeeping({ retention, onChanged }: { retention: Retention; onChanged: (message: string) => void }) {
  const [access, setAccess] = useState<Awaited<ReturnType<typeof communityAccess>> | null>(null);
  const [accessError, setAccessError] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [email, setEmail] = useState('');

  useEffect(() => { communityAccess().then(setAccess).catch((error: Error) => setAccessError(error.message)); }, []);

  async function run(action: string, body: Record<string, unknown>, confirmText: string, done: (r: Awaited<ReturnType<typeof communityAdmin>>) => string) {
    if (busy || (confirmText && !window.confirm(confirmText))) return;
    setBusy(action); setStatus('Working…');
    try {
      const result = await communityAdmin({ action, ...body });
      const message = done(result);
      setStatus(message); onChanged(message);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'That could not be confirmed. Refresh and check.'); }
    finally { setBusy(''); }
  }
  const counted = (d?: { form_responses: number; give_take: number; intake_queue: number; goals_2027?: number }) => d ? `${d.form_responses} answer(s), ${d.give_take} ask(s)/offer(s), ${d.goals_2027 || 0} 2027 goal(s) and ${d.intake_queue} review-queue item(s)` : 'nothing';

  const forHandCheck = (kept?: string[]) => kept?.length ? ` Kept, because the sheet does not say whose they are. Check these rows by hand: ${kept.join(', ')}.` : '';

  return <section className="card community-housekeeping" aria-labelledby="housekeeping-title">
    <h2 id="housekeeping-title">Who can see this, and how long it is kept</h2>
    <div className="grid cols-2">
      <div>
        <h3>Who can see answers, asks and offers</h3>
        <p className="muted">Everyone who can sign in to Network OS, and everyone the master network sheet is shared with.</p>
        {access ? <>
          <p><strong>Network OS sign-ins:</strong> {access.sign_ins.join(', ') || 'none'}</p>
          {access.sheet_shared_with
            ? <ul className="clean-list">{access.sheet_shared_with.map((p) => <li key={`${p.who}-${p.role}`}>{p.who || p.type} — {p.role}</li>)}</ul>
            : <p className="muted">{access.sheet_sharing_error}</p>}
        </> : <p className="muted">{accessError || 'Checking who the sheet is shared with…'}</p>}
        <p className="muted">The public sees only an approved ask's words. Never a name, an email or an offer.</p>
      </div>
      <div>
        <h3>How long it is kept</h3>
        <ul className="clean-list">
          <li>Form answers: 24 months after the form closes, then deleted.</li>
          <li>Give &amp; Take asks and offers: 12 months after the ask is introduced, declined or taken down.</li>
          <li>"Delete answers" on a form: hidden at once, gone after 30 days unless you undo it.</li>
          <li>A person's contact in the network list stays unless they ask to be removed.</li>
        </ul>
        <p className="muted">{retention?.checked_at ? `Last checked ${friendlyWhen(retention.checked_at)}: deleted ${counted(retention.deleted)}.` : 'Checked each time this page opens.'}</p>
        <div className="actions">
          <button className="btn" type="button" disabled={Boolean(busy)} onClick={() => void run('retention', {}, '', (r) => `Retention checked: deleted ${counted(r.result?.deleted)}.`)}>{busy === 'retention' ? 'Checking…' : 'Run the retention check now'}</button>
          <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => void run('clear_test', {}, 'Delete every TEST entry (fake answers, asks, offers and 2027 goals from testing)? Real entries are not touched.', (r) => `TEST entries cleared: ${counted(r.deleted)}.${forHandCheck(r.kept)}`)}>{busy === 'clear_test' ? 'Clearing…' : 'Clear TEST entries'}</button>
        </div>
      </div>
    </div>
    <form className="form compact-form" onSubmit={(event) => { event.preventDefault(); const typed = window.prompt(`Type ${email} again to delete every answer, ask, offer and 2027 goal from this address:`) || ''; void run('remove_person', { email, confirm: typed }, '', (r) => `Removed ${email}: ${counted(r.deleted)}. Their network contact, if any, is unchanged, including any 2027 goal noted on it.${forHandCheck(r.kept)}`).then(() => setEmail('')); }}>
      <h3>Someone asked to be removed</h3>
      <div className="field"><label htmlFor="remove-email">Their email address</label><input id="remove-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></div>
      <button className="btn danger" type="submit" disabled={Boolean(busy) || !email}>Delete their answers, asks, offers and 2027 goal</button>
    </form>
    {status && <p className="notice" role="status" aria-live="polite">{status}</p>}
  </section>;
}
