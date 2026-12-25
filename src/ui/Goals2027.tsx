import { useEffect, useState } from 'react';
import { Header } from './App';
import { friendlyWhen } from './format';
import { listGoals, setGoalWall, type GoalEntry } from '../services/communityClient';

/** The one "2027 Goals" view (Scooter, 24 Dec 2026): who submitted and what they are working toward. */
export function Goals2027Page() {
  const [goals, setGoals] = useState<GoalEntry[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    setError('');
    try { setGoals((await listGoals()).goals); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const toggle = async (entry: GoalEntry) => {
    const next = entry.wall_status === 'shown' ? 'hidden' : 'shown';
    setBusy(entry.goal_id);
    setStatus('');
    try {
      await setGoalWall(entry.goal_id, next);
      setStatus(next === 'shown' ? `${entry.name}'s goal is on the wall.` : `${entry.name}'s goal is off the wall.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const people = goals || [];
  return <div>
    <Header eyebrow="2027 Goals" title="Who is working toward what" subtitle="Everyone who added a goal at joinwestpeek.com/nye, newest first. Each person also has a member record in West Peek Network." />
    {status && <div className="notice" role="status" aria-live="polite" style={{ marginBottom: 16 }}>{status}</div>}
    {error && <div className="notice error-notice" role="alert" style={{ marginBottom: 16 }}>{error} <button className="btn" type="button" onClick={() => void load()}>Try again</button></div>}
    {goals === null && !error && <div className="card" aria-busy="true"><p className="muted">Loading goals from the master network sheet…</p></div>}
    {goals && goals.length === 0 && <div className="card empty-state"><h2>No goals yet</h2><p>They appear here as soon as someone adds one on the goals page.</p></div>}
    {people.length > 0 && <div className="list">{people.map((g) => <article className="card record-card" key={g.goal_id}>
      <div className="record-header">
        <div>
          <h2>{g.name}{g.test ? ' (TEST)' : ''}</h2>
          <p className="muted">{[g.email, g.city, g.describe, friendlyWhen(g.created_at)].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <p>{g.goal}</p>
      {(g.work || g.linkedin || g.instagram || g.website) && <p className="muted" style={{ overflowWrap: 'anywhere' }}>{[g.work && `Work or school: ${g.work}`, g.linkedin && `LinkedIn: ${g.linkedin}`, g.instagram && `Instagram: ${g.instagram}`, g.website && `Website: ${g.website}`].filter(Boolean).join(' · ')}</p>}
      <p className="muted">{g.intro_opt_in === 'yes' ? 'Open to introductions.' : 'Did not ask for introductions.'} {g.offer_help === 'yes' ? 'Offered to help someone else. ' : ''}{g.wall_status === 'shown' ? `On the public wall as "${g.label}".` : g.wall_status === 'held' ? 'Not on the public wall yet: not screened.' : 'Taken off the public wall.'}</p>
      <div className="action-footer"><button className="btn" type="button" disabled={busy === g.goal_id} onClick={() => void toggle(g)} aria-label={`${g.wall_status === 'shown' ? 'Take off the wall' : 'Show on the wall'}: ${g.name}`}>{g.wall_status === 'shown' ? 'Take off the wall' : 'Show on the wall'}</button></div>
    </article>)}</div>}
  </div>;
}
