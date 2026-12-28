import { useEffect, useMemo, useState } from 'react';
import { Header } from './App';
import { CommunityHousekeeping } from './CommunityHousekeeping';
import { friendlyWhen } from './format';
import { giveTakeExportUrl, listGiveTake, reviewAsk, type Ask, type GiveTakeRow, type Retention } from '../services/communityClient';

const STATES = ['waiting', 'approved', 'introduced', 'declined', 'taken_down'] as const;
const STATE_LABEL: Record<string, string> = { waiting: 'Waiting', approved: 'Approved', introduced: 'Introduced', declined: 'Declined', taken_down: 'Taken down' };
const who = (email: string) => email.startsWith('scooter@') ? 'Scooter' : email.startsWith('sequoia@') ? 'Sequoia' : email;

export function GiveTakePage() {
  const [asks, setAsks] = useState<Ask[] | null>(null);
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [me, setMe] = useState('');
  const [retention, setRetention] = useState<Retention>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [view, setView] = useState<typeof STATES[number] | 'all'>('waiting');
  const [busy, setBusy] = useState('');

  async function load(message?: string) {
    try {
      const r = await listGiveTake();
      setAsks(r.asks); setReviewers(r.reviewers); setMe(r.me); setRetention(r.retention); setError('');
      if (message) setStatus(message);
    } catch (e) { setError(e instanceof Error ? e.message : 'Give & Take could not load.'); }
  }
  useEffect(() => { void load(); }, []);

  const counts = useMemo(() => Object.fromEntries(STATES.map((s) => [s, (asks || []).filter((a) => a.status === s).length])), [asks]);
  const shown = (asks || []).filter((a) => view === 'all' || a.status === view);

  async function act(ask: Ask, body: Record<string, unknown>, confirmText: string, done: string) {
    if (busy || (confirmText && !window.confirm(confirmText))) return;
    setBusy(ask.gt_id); setStatus('Saving…');
    try { await reviewAsk({ gt_id: ask.gt_id, expected_updated_at: ask.updated_at, ...body }); await load(done); }
    catch (e) { setStatus(e instanceof Error ? e.message : 'That could not be confirmed. Refresh and check.'); }
    finally { setBusy(''); }
  }

  return <>
    <Header eyebrow="Give & Take" title="Asks and offers from joinwestpeek.com" subtitle="Every ask waits here until a person approves it. Only the approved words appear on the site, never a name. Offers stay private here." />
    {status && <div className="notice" role="status" aria-live="polite" style={{ marginBottom: 16 }}>{status}</div>}
    {error && <div className="notice error-notice" role="alert" style={{ marginBottom: 16 }}>{error} <button className="btn" type="button" onClick={() => void load()}>Try again</button></div>}
    <section className="card first-run" aria-label="How Give & Take works">
      <h2>How this works</h2>
      <ol className="clean-list numbered">
        <li>A new ask is <strong>Waiting</strong> and appears nowhere. Check it is business only, edit the public wording if needed, then <strong>Approve</strong> or <strong>Decline</strong>.</li>
        <li>An approved ask shows on the joinwestpeek.com board with its words only. Offers to help come back here, private.</li>
        <li>Introductions are by hand: ask both people, and once both say yes, introduce them by email and mark the ask <strong>Introduced</strong>.</li>
      </ol>
      <div className="actions">
        <a className="btn" href={giveTakeExportUrl('ask')} download>Export asks (CSV)</a>
        <a className="btn" href={giveTakeExportUrl('offer')} download>Export gives (CSV)</a>
        <a className="btn" href={giveTakeExportUrl('all')} download>Export both</a>
      </div>
    </section>
    <div className="filter-bar give-take-filters"><div className="segmented" role="group" aria-label="Filter by state">
      {STATES.map((s) => <button key={s} type="button" className={view === s ? 'active' : ''} aria-pressed={view === s} onClick={() => setView(s)}>{STATE_LABEL[s]} ({counts[s] || 0})</button>)}
      <button type="button" className={view === 'all' ? 'active' : ''} aria-pressed={view === 'all'} onClick={() => setView('all')}>All ({asks?.length || 0})</button>
    </div></div>
    {asks === null && !error && <div className="card" aria-busy="true"><p className="muted">Loading asks from the master network sheet…</p></div>}
    {asks && shown.length === 0 && <div className="card empty-state"><h2>{asks.length === 0 ? 'No asks yet' : `Nothing ${STATE_LABEL[view] ? STATE_LABEL[view].toLowerCase() : ''}`}</h2><p>{asks.length === 0 ? 'Asks sent from joinwestpeek.com/give-and-take arrive here, waiting for review.' : 'Pick another filter above.'}</p></div>}
    <div className="list">{shown.map((ask) => <AskCard key={ask.gt_id} ask={ask} reviewers={reviewers} me={me} busy={busy === ask.gt_id} act={(body, c, d) => void act(ask, body, c, d)} />)}</div>
    <CommunityHousekeeping retention={retention} onChanged={(m) => void load(m)} />
  </>;
}

function AskCard({ ask, reviewers, me, busy, act }: { ask: Ask; reviewers: string[]; me: string; busy: boolean; act: (body: Record<string, unknown>, confirmText: string, done: string) => void }) {
  const [words, setWords] = useState(ask.public_words || ask.words);
  const [businessOnly, setBusinessOnly] = useState(false);
  return <article className="card record-card give-take-ask" aria-label={`Ask: ${ask.words.slice(0, 60)}`}>
    <div className="record-header"><div><p className="muted">Sent {friendlyWhen(ask.created_at)}{ask.help_kind ? ` · ${ask.help_kind}` : ''}{ask.test ? ' · ' : ''}{ask.test && <span className="badge">TEST</span>}</p><h2 className="ask-words">{ask.public_words || ask.words}</h2></div><span className={`badge status-${ask.status}`}>{STATE_LABEL[ask.status] || ask.status}</span></div>
    {ask.public_words && ask.public_words !== ask.words && <p className="muted">Their own words: {ask.words}</p>}
    <p className="private-line"><strong>Asked by</strong> {ask.name} · {ask.email}{ask.email_confirmed_at ? ' (email confirmed)' : ''} <span className="muted">— private, never shown on the site</span></p>
    <div className="field reviewer-field"><label htmlFor={`rev-${ask.gt_id}`}>Reviewer</label>
      <select id={`rev-${ask.gt_id}`} value={ask.reviewer} disabled={busy} onChange={(e) => act({ action: 'reassign', reviewer: e.target.value }, '', `Reassigned to ${who(e.target.value)}.`)}>{reviewers.map((r) => <option key={r} value={r}>{who(r)}{r === me ? ' (you)' : ''}</option>)}</select></div>
    {ask.reviewed_at && <p className="muted">Last decision {friendlyWhen(ask.reviewed_at)} by {who(ask.reviewed_by)}{ask.delete_at ? ` · deleted ${friendlyWhen(ask.delete_at)}` : ''}</p>}
    {ask.status === 'waiting' && <form className="form compact-form" onSubmit={(e) => { e.preventDefault(); act({ action: 'approve', public_words: words, business_only_confirmed: businessOnly }, 'Approve this ask? These words appear on the joinwestpeek.com board, with no name.', 'Approved. It shows on the board on its next load.'); }}>
      <div className="field"><label htmlFor={`words-${ask.gt_id}`}>Words shown on the board</label><textarea id={`words-${ask.gt_id}`} rows={3} maxLength={1000} value={words} onChange={(e) => setWords(e.target.value)} /></div>
      <label className="check-row"><input type="checkbox" checked={businessOnly} onChange={(e) => setBusinessOnly(e.target.checked)} /> Business only, with no personal details (no name, company, contact details or anything that identifies them)</label>
      <div className="actions"><button className="btn primary" type="submit" disabled={busy || !businessOnly || !words.trim()}>Approve</button><button className="btn danger" type="button" disabled={busy} onClick={() => act({ action: 'decline' }, 'Decline this ask? It will never appear on the site.', 'Declined.')}>Decline</button></div>
    </form>}
    {ask.status === 'approved' && <div className="actions"><button className="btn danger" type="button" disabled={busy} onClick={() => act({ action: 'take_down' }, 'Take this ask off the board?', 'Taken down. It leaves the board on its next load.')}>Take down</button></div>}
    {ask.status === 'introduced' && <p><strong>Introduced</strong> {friendlyWhen(ask.introduced_at)}{ask.intro_note ? ` — ${ask.intro_note}` : ''}</p>}
    <h3>Offers to help ({ask.offers.length}) <span className="muted small">private</span></h3>
    {ask.offers.length === 0 ? <p className="muted">{ask.status === 'approved' ? 'No offers yet.' : 'Offers come in once the ask is approved and on the board.'}</p>
      : <div className="list compact-list">{ask.offers.map((offer) => <OfferRow key={offer.gt_id} ask={ask} offer={offer} busy={busy} act={act} />)}</div>}
  </article>;
}

function OfferRow({ ask, offer, busy, act }: { ask: Ask; offer: GiveTakeRow; busy: boolean; act: (body: Record<string, unknown>, confirmText: string, done: string) => void }) {
  const [bothYes, setBothYes] = useState(false);
  const [note, setNote] = useState('');
  return <div className="mini-card offer-row">
    <strong>{offer.name} · {offer.email}{offer.test ? ' · TEST' : ''}</strong>
    <span>{offer.help_kind ? `${offer.help_kind} · ` : ''}sent {friendlyWhen(offer.created_at)} · {STATE_LABEL[offer.status] || offer.status}</span>
    <p>{offer.words}</p>
    {offer.share_consent_at && <span className="muted small">Agreed their name and email can be shared if the offer is accepted ({friendlyWhen(offer.share_consent_at)}).</span>}
    {offer.status === 'waiting' && ask.status === 'approved' && <form className="form compact-form" onSubmit={(e) => { e.preventDefault(); act({ action: 'introduce', offer_id: offer.gt_id, both_said_yes: bothYes, intro_note: note }, `Mark ${ask.name} and ${offer.name} introduced? Do this after you have sent the introduction email yourself.`, 'Marked introduced.'); }}>
      <label className="check-row"><input type="checkbox" checked={bothYes} onChange={(e) => setBothYes(e.target.checked)} /> Both people said yes to sharing names</label>
      <div className="field"><label htmlFor={`note-${offer.gt_id}`}>Note (optional)</label><input id={`note-${offer.gt_id}`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Introduced by email on…" /></div>
      <div className="actions"><button className="btn primary" type="submit" disabled={busy || !bothYes}>Mark introduced</button><button className="btn danger" type="button" disabled={busy} onClick={() => act({ action: 'decline_offer', offer_id: offer.gt_id }, 'Decline this offer? No names are shared.', 'Offer declined.')}>Decline offer</button></div>
    </form>}
  </div>;
}
