import { useEffect, useState } from 'react';
import { Header } from './App';
import { friendlyWhen } from './format';
import { actOnGoalOffer, listGoals, setGoalWall, type GoalEntry, type GoalOffer, type GoalOfferAction } from '../services/communityClient';

/** Where one offer stands, and what (if anything) the partner does next. */
function stage(o: GoalOffer) {
  if (o.status === 'declined') return { text: 'Declined. Nobody was told.', next: false };
  if (o.status === 'pending') return { text: 'Waiting for your approval. Nothing has been sent.', next: true };
  if (o.matched) return { text: 'Matched.', next: false };
  if (o.owner_reply === 'yes') return { text: `${o.owner_name} said yes. Send the introduction from your own email, then mark it Matched.`, next: true };
  if (o.owner_reply === 'not_now') return { text: `${o.owner_name} said not now. Nothing else to do.`, next: false };
  if (o.sent_at) return { text: `Sent to ${o.owner_name} ${friendlyWhen(o.sent_at)}. Waiting for their answer.`, next: false };
  if (o.send_error) return { text: o.send_error, next: true };
  return { text: 'Approved. Not sent to the goal owner yet.', next: true };
}

function OfferCard({ offer: o, busy, act }: { offer: GoalOffer; busy: boolean; act: (o: GoalOffer, action: GoalOfferAction) => void }) {
  const button = (action: GoalOfferAction, label: string, primary = false) => <button className={primary ? 'btn primary' : 'btn'} type="button" disabled={busy} onClick={() => act(o, action)} aria-label={`${label}: ${o.helper_name} for ${o.owner_name}`}>{label}</button>;
  return <article className="card record-card" style={{ overflowWrap: 'anywhere' }}>
    <div className="record-header"><div>
      <h2>{o.helper_name} → {o.owner_name}{o.test ? ' (TEST)' : ''}</h2>
      <p className="muted">{o.helper_email} · {friendlyWhen(o.created_at)}</p>
    </div></div>
    <p>Their goal: {o.goal}</p>
    <p>Offers to: {o.ways.join(', ')}.{o.note ? ` Note: "${o.note}"` : ''}</p>
    {o.suspect && <p className="notice error-notice">The spam check doubted this one. Read it before you approve.</p>}
    <p className="muted">{stage(o).text}</p>
    {o.owner_reply === 'yes' && !o.matched && <p>Introduce <strong>{o.owner_name}</strong> ({o.owner_email}) and <strong>{o.helper_name}</strong> ({o.helper_email}).</p>}
    {o.status === 'approved' && o.preview && <details><summary>The message {o.owner_name} will get</summary><p className="muted">To {o.owner_email}, from your Gmail. Subject: {o.preview.subject}</p><p style={{ whiteSpace: 'pre-wrap' }}>{o.preview.body}</p></details>}
    <div className="action-footer">
      {o.status === 'pending' && button('approve', 'Approve', true)}
      {o.status === 'approved' && !o.sent_at && !o.send_error && button('send', 'Send to goal owner', true)}
      {o.owner_reply === 'yes' && !o.matched && button('matched', 'Mark Matched', true)}
      {o.status !== 'declined' && !o.sent_at && button('decline', 'Decline')}
    </div>
  </article>;
}

/** The one "2027 Goals" view (Scooter, 24 and 25 Dec 2026): who submitted, what would help, and every offer of help. */
export function Goals2027Page() {
  const [goals, setGoals] = useState<GoalEntry[] | null>(null);
  const [offers, setOffers] = useState<GoalOffer[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    setError('');
    try { const read = await listGoals(); setGoals(read.goals); setOffers(read.offers || []); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const run = async (id: string, work: () => Promise<string>) => {
    setBusy(id);
    setStatus('');
    setError('');
    try {
      const done = await work();
      await load();
      setStatus(done);
    } catch (e) {
      await load();
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const toggle = (entry: GoalEntry) => {
    const next = entry.wall_status === 'shown' ? 'hidden' : 'shown';
    void run(entry.goal_id, async () => {
      await setGoalWall(entry.goal_id, next);
      return next === 'shown' ? `${entry.name}'s goal is on the wall.` : `${entry.name}'s goal is off the wall.`;
    });
  };
  const act = (o: GoalOffer, action: GoalOfferAction) => {
    if (action === 'send' && !window.confirm(`Send this offer to ${o.owner_name} (${o.owner_email}) from your Gmail?`)) return;
    void run(o.offer_id, async () => (await actOnGoalOffer(o.offer_id, action)).message);
  };

  const people = goals || [];
  // What needs a partner comes first.
  const sorted = [...offers].sort((a, b) => Number(stage(b).next) - Number(stage(a).next));
  const waiting = offers.filter((o) => stage(o).next).length;
  return <div>
    <Header eyebrow="2027 Goals" title="Who is working toward what" subtitle="Everyone who added a goal at joinwestpeek.com/nye, newest first. Approve each offer of help before the goal owner hears about it; you send the introduction yourself." />
    {status && <div className="notice" role="status" aria-live="polite" style={{ marginBottom: 16 }}>{status}</div>}
    {error && <div className="notice error-notice" role="alert" style={{ marginBottom: 16 }}>{error} <button className="btn" type="button" onClick={() => void load()}>Try again</button></div>}
    {goals === null && !error && <div className="card" aria-busy="true"><p className="muted">Loading goals from the master network sheet…</p></div>}
    {goals && <section aria-label="Offers of help" style={{ marginBottom: 24 }}>
      <h2>Offers of help{waiting ? ` (${waiting} waiting on you)` : ''}</h2>
      {offers.length === 0
        ? <div className="card empty-state"><p>No offers yet. When someone presses "I can help with that" on the wall, it waits here for your approval.</p></div>
        : <div className="list">{sorted.map((o) => <OfferCard key={o.offer_id} offer={o} busy={busy === o.offer_id} act={act} />)}</div>}
    </section>}
    {goals && <h2>Goals</h2>}
    {goals && goals.length === 0 && <div className="card empty-state"><h2>No goals yet</h2><p>They appear here as soon as someone adds one on the goals page.</p></div>}
    {people.length > 0 && <div className="list">{people.map((g) => <article className="card record-card" key={g.goal_id}>
      <div className="record-header">
        <div>
          <h2>{g.name}{g.test ? ' (TEST)' : ''}{g.matched ? ' · Matched' : ''}</h2>
          <p className="muted">{[g.email, g.city, g.describe, friendlyWhen(g.created_at)].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <p>{g.goal}</p>
      {g.wants?.length > 0 && <p><strong>Would help most:</strong> {g.wants.join(', ')}</p>}
      {g.topic && <p style={{ overflowWrap: 'anywhere' }}><strong>Workshop or podcast topic:</strong> {g.topic}</p>}
      {(g.work || g.linkedin || g.instagram || g.website) && <p className="muted" style={{ overflowWrap: 'anywhere' }}>{[g.work && `Work or school: ${g.work}`, g.linkedin && `LinkedIn: ${g.linkedin}`, g.instagram && `Instagram: ${g.instagram}`, g.website && `Website: ${g.website}`].filter(Boolean).join(' · ')}</p>}
      <p className="muted">{g.intro_opt_in === 'yes' ? 'Open to introductions.' : 'Did not ask for introductions.'} {g.offer_help === 'yes' ? 'Offered to help someone else. ' : ''}{g.wall_status === 'shown' ? `On the public wall as "${g.label}".` : g.wall_status === 'held' ? 'Not on the public wall yet: not screened.' : 'Taken off the public wall.'}</p>
      <div className="action-footer"><button className="btn" type="button" disabled={busy === g.goal_id} onClick={() => toggle(g)} aria-label={`${g.wall_status === 'shown' ? 'Take off the wall' : 'Show on the wall'}: ${g.name}`}>{g.wall_status === 'shown' ? 'Take off the wall' : 'Show on the wall'}</button></div>
    </article>)}</div>}
  </div>;
}
