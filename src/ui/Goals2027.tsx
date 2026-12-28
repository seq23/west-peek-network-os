import { useEffect, useState } from 'react';
import { Header } from './App';
import { friendlyWhen } from './format';
import { listGoals, setGoalWall, setOfferMatched, type GoalEntry, type GoalOffer } from '../services/communityClient';

function OfferCard({ offer: o, busy, mark }: { offer: GoalOffer; busy: boolean; mark: (o: GoalOffer) => void }) {
  return <article className="card record-card" style={{ overflowWrap: 'anywhere' }}>
    <div className="record-header"><div>
      <h2>{o.matched ? '' : '🚩 '}{o.helper_name} → {o.owner_name}{o.test ? ' (TEST)' : ''}</h2>
      <p className="muted">{o.helper_email} · {friendlyWhen(o.created_at)}</p>
    </div></div>
    <p>Their goal: {o.goal}</p>
    <p style={{ overflowWrap: 'anywhere' }}>Needs help with: {o.need || 'Not said.'}</p>
    <p>{o.ways.length ? `Can help by: ${o.ways.join(', ')}.` : 'Did not say how they can help.'}</p>
    <p className="muted">{o.matched ? 'Matched.' : `Introduce ${o.helper_name} (${o.helper_email}) and ${o.owner_name} (${o.owner_email}) from your own email, then mark it Matched. Nothing is sent for you.`}</p>
    <div className="action-footer">
      <button className={o.matched ? 'btn' : 'btn primary'} type="button" disabled={busy} onClick={() => mark(o)} aria-label={`${o.matched ? 'Undo Matched' : 'Mark Matched'}: ${o.helper_name} for ${o.owner_name}`}>{o.matched ? 'Undo Matched' : 'Mark Matched'}</button>
    </div>
  </article>;
}

/** The one "2027 Goals" view (Scooter, 24 and 25 Dec 2026): who submitted, what they answered, and every offer of help. */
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
    const next = entry.typed || entry.wall_status === 'shown' ? 'hidden' : 'shown';
    void run(entry.goal_id, async () => {
      await setGoalWall(entry.goal_id, next);
      if (entry.typed) return 'Hidden from this list. The row is still in the sheet.';
      return next === 'shown' ? `${entry.name}'s goal is on the wall.` : `${entry.name}'s goal is off the wall.`;
    });
  };
  const action = (entry: GoalEntry) => entry.typed ? 'Hide from this list' : entry.wall_status === 'shown' ? 'Take off the wall' : 'Show on the wall';
  const mark = (o: GoalOffer) => void run(o.offer_id, async () => (await setOfferMatched(o.offer_id, !o.matched)).message);

  const people = goals || [];
  // What needs a partner comes first.
  const sorted = [...offers].sort((a, b) => Number(a.matched) - Number(b.matched));
  const waiting = offers.filter((o) => !o.matched).length;
  return <div>
    <Header eyebrow="2027 Goals" title="Who is working toward what" subtitle="Everyone who added a goal at joinwestpeek.com/nye, newest first. An offer of help is flagged here; you write each introduction yourself, then mark it Matched." />
    {status && <div className="notice" role="status" aria-live="polite" style={{ marginBottom: 16 }}>{status}</div>}
    {error && <div className="notice error-notice" role="alert" style={{ marginBottom: 16 }}>{error} <button className="btn" type="button" onClick={() => void load()}>Try again</button></div>}
    {goals === null && !error && <div className="card" aria-busy="true"><p className="muted">Loading goals from the master network sheet…</p></div>}
    {goals && <section aria-label="Offers of help" style={{ marginBottom: 24 }}>
      <h2>Offers of help{waiting ? ` (${waiting} to introduce)` : ''}</h2>
      {offers.length === 0
        ? <div className="card empty-state"><p>No offers yet. When someone presses "I can help" on the wall, it is flagged here with their name and email.</p></div>
        : <div className="list">{sorted.map((o) => <OfferCard key={o.offer_id} offer={o} busy={busy === o.offer_id} mark={mark} />)}</div>}
    </section>}
    {goals && <h2>Goals</h2>}
    {goals && goals.length === 0 && <div className="card empty-state"><h2>No goals yet</h2><p>They appear here as soon as someone adds one on the goals page.</p></div>}
    {people.length > 0 && <div className="list">{people.map((g) => {
      const flagged = offers.filter((o) => o.goal_id === g.goal_id && !o.matched).length;
      return <article className="card record-card" key={g.goal_id}>
        <div className="record-header">
          <div>
            <h2>{g.name || 'No name'}{g.test ? ' (TEST)' : ''}{g.matched ? ' · Matched' : ''}{flagged ? ` · 🚩 ${flagged} offer${flagged === 1 ? '' : 's'} of help` : ''}</h2>
            <p className="muted">{[g.email, g.city, g.describe, friendlyWhen(g.created_at, '')].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <p>{g.goal}</p>
        {g.need && <p style={{ overflowWrap: 'anywhere' }}><strong>Needs help with:</strong> {g.need}</p>}
        {g.wants?.length > 0 && <p><strong>Would help most:</strong> {g.wants.join(', ')}</p>}
        {([['Would move it forward', g.next_step], ['Biggest pain point', g.pain_point], ['Industry', g.industry]] as const).map(([label, value]) => value ? <p key={label} style={{ overflowWrap: 'anywhere' }}><strong>{label}:</strong> {value}</p> : null)}
        {(g.work || g.linkedin || g.instagram || g.website) && <p className="muted" style={{ overflowWrap: 'anywhere' }}>{[g.work && `Work or school: ${g.work}`, g.linkedin && `LinkedIn: ${g.linkedin}`, g.instagram && `Instagram: ${g.instagram}`, g.website && `Website: ${g.website}`].filter(Boolean).join(' · ')}</p>}
        {g.typed
          ? <p className="muted">Typed into the sheet with no goal_id, so it is not on the public wall and not counted.</p>
          : <p className="muted">{g.intro_opt_in === 'yes' ? 'Open to introductions.' : 'Did not ask for introductions.'} {g.offer_help === 'yes' ? 'Offered to help someone else. ' : ''}{g.wall_status === 'shown' ? `On the public wall as "${g.label}".` : g.wall_status === 'held' ? 'Not on the public wall yet: not screened.' : 'Taken off the public wall.'}</p>}
        <div className="action-footer"><button className="btn" type="button" disabled={busy === g.goal_id} onClick={() => toggle(g)} aria-label={`${action(g)}: ${g.name || 'No name'}`}>{action(g)}</button></div>
      </article>;
    })}</div>}
  </div>;
}
