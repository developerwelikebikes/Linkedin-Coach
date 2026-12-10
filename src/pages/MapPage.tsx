import { useEffect, useMemo, useRef, useState } from "react";
import { api, copy, currentEvent, Match, Participant, ROLE_COLOR, ROLE_LABEL } from "../api";
import { NeedEvent } from "./Coach";

const C = 200; // centre of the 400x400 radar

export default function MapPage() {
  const ev = currentEvent();
  const [people, setPeople] = useState<Participant[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [busy, setBusy] = useState(false);
  const [coach, setCoach] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const tried = useRef(false);

  // live list of people: poll every 3 s so new people (the jury scanning the QR) appear
  useEffect(() => {
    if (!ev) return;
    api(`/me?eventId=${ev.id}`).then((r) => setMe(r.participant.id)).catch((e) => setError(e.message));
    api(`/matches?eventId=${ev.id}`).then((r) => setMatches(r.matches)).catch(() => {});
    let stop = false;
    const tick = () => api(`/events/${ev.id}/participants`).then((r) => !stop && setPeople(r.participants)).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  // first visit: find the best 5 as soon as there is someone else
  useEffect(() => {
    if (!tried.current && me && people.length > 1 && matches.length === 0) { tried.current = true; findMatches(); }
  }, [me, people.length, matches.length]);

  async function findMatches() {
    if (!ev) return;
    setBusy(true); setError("");
    try { const r = await api("/match-people", { body: { eventId: ev.id } }); setMatches(r.matches); setCoach(r.coach); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  const layout = useMemo(() => {
    const top = new Map(matches.map((m) => [m.to_id, m]));
    const inner = matches.filter((m) => people.some((p) => p.id === m.to_id));
    const outer = people.filter((p) => p.id !== me && !top.has(p.id));
    const dots: { p: Participant; x: number; y: number; r: number; rank?: number }[] = [];
    inner.forEach((m, i) => {
      const p = people.find((x) => x.id === m.to_id)!;
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(5, inner.length);
      const dist = 62 + (m.rank - 1) * 14; // rank 1 closest
      dots.push({ p, x: C + dist * Math.cos(a), y: C + dist * Math.sin(a), r: 15, rank: m.rank });
    });
    outer.forEach((p, i) => {
      const a = -Math.PI / 2 + 0.3 + (i * 2 * Math.PI) / Math.max(8, outer.length);
      dots.push({ p, x: C + 165 * Math.cos(a), y: C + 165 * Math.sin(a), r: 10 });
    });
    return dots;
  }, [people, matches, me]);

  if (!ev) return <NeedEvent />;
  const openMatch = matches.find((m) => m.to_id === open);
  const openPerson = people.find((p) => p.id === open);

  return (
    <div>
      <h1>People at {ev.name}</h1>
      <p className="lead">You are in the middle. Your best 5 are closest. Tap a dot.</p>
      <svg className="radar" viewBox="0 0 400 400" role="img" aria-label="People map">
        <circle cx={C} cy={C} r={130} fill="#f6f7f9" />
        <circle cx={C} cy={C} r={165} fill="none" stroke="#e5e7eb" strokeDasharray="4 6" />
        <circle cx={C} cy={C} r={130} fill="none" stroke="#e5e7eb" />
        <circle cx={C} cy={C} r={24} fill="#111827" />
        <text x={C} y={C + 5} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700">You</text>
        {layout.map(({ p, x, y, r, rank }) => (
          <g key={p.id} onClick={() => setOpen(p.id)} style={{ cursor: "pointer" }}>
            <circle className="dot" cx={x} cy={y} r={r} fill={ROLE_COLOR[p.role]} stroke="#fff" strokeWidth="3">
              <animate attributeName="r" from="0" to={r} dur="0.4s" />
            </circle>
            {rank && <text x={x} y={y + 4.5} textAnchor="middle" fill="#fff" fontSize="12" fontWeight="700">{rank}</text>}
            <text x={x} y={y + r + 13} textAnchor="middle" fontSize="11" fill="#374151">{(p.display_name ?? "Guest").split(" ")[0]}</text>
          </g>
        ))}
      </svg>
      <div className="legend" style={{ textAlign: "center" }}>
        <span><i style={{ background: ROLE_COLOR.hiring }} />Hiring</span>
        <span><i style={{ background: ROLE_COLOR.seeking }} />Looking for a job</span>
        <span><i style={{ background: ROLE_COLOR.networking }} />Networking</span>
      </div>
      <p className="muted small" style={{ textAlign: "center" }}>{people.length} people joined</p>
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ justifyContent: "center" }}>
        <button onClick={findMatches} disabled={busy || people.length < 2}>{busy ? "Finding your best 5…" : matches.length ? "Refresh my best 5" : "Find my best 5"}</button>
        {coach === "offline" && <span className="tag">Offline coach (simple rules)</span>}
      </div>

      {matches.length > 0 && (<>
        <h2>Your best 5</h2>
        {matches.map((m) => (
          <div key={m.id} className="card" onClick={() => setOpen(m.to_id)} style={{ cursor: "pointer", borderLeft: `6px solid ${m.to ? ROLE_COLOR[m.to.role] : "#ccc"}` }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>{m.rank}. {m.to?.display_name ?? "Guest"}</b>{m.score != null && <span className="pill">{m.score}% fit</span>}
            </div>
            <div className="small muted">{m.card.who}{m.card.company ? ` · ${m.card.company}` : ""}</div>
          </div>
        ))}
      </>)}

      {open && openPerson && (
        <div className="overlay" onClick={() => setOpen(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {openMatch ? <PersonCard match={openMatch} onChange={(m) => setMatches((all) => all.map((x) => (x.id === m.id ? { ...x, met: m.met } : x)))} />
              : (<div>
                  <h2 style={{ marginTop: 0 }}>{openPerson.display_name ?? "Guest"}</h2>
                  <span className="pill" style={{ color: ROLE_COLOR[openPerson.role] }}>{ROLE_LABEL[openPerson.role]}</span>
                  <p className="muted">Not in your best 5 right now. Tap “Refresh my best 5” to include new people.</p>
                </div>)}
            <button className="ghost" style={{ marginTop: 12, width: "100%" }} onClick={() => setOpen(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function PersonCard({ match, onChange }: { match: Match; onChange: (m: Match) => void }) {
  const c = match.card ?? {};
  const [copied, setCopied] = useState(false);
  async function toggleMet() {
    const r = await api(`/matches/${match.id}`, { method: "PATCH", body: { met: !match.met } });
    onChange(r.match);
  }
  const role = match.to?.role;
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>{match.to?.display_name ?? "Guest"}</h2>
        {role && <span className="pill" style={{ color: "#fff", background: ROLE_COLOR[role], borderColor: ROLE_COLOR[role] }}>{ROLE_LABEL[role]}</span>}
      </div>
      <p style={{ margin: "6px 0" }}>{c.who}</p>
      {c.company && <p className="muted" style={{ margin: 0 }}>{c.company}</p>}
      {!!c.top_interests?.length && (<><h3 style={{ marginTop: 14 }}>Top interests</h3><div>{c.top_interests.slice(0, 3).map((i) => <span key={i} className="pill">{i}</span>)}</div></>)}
      {c.looking_for && (<><h3 style={{ marginTop: 14 }}>Looking for</h3><p style={{ margin: 0 }}>{c.looking_for}</p></>)}
      {c.job_ad && (<><h3 style={{ marginTop: 14 }}>Job ad</h3><p style={{ margin: 0 }}>{c.job_ad}</p></>)}
      {!!c.in_common?.length && (<><h3 style={{ marginTop: 14 }}>What you have in common</h3><ul style={{ margin: 0 }}>{c.in_common.map((x) => <li key={x}>{x}</li>)}</ul></>)}
      {!!c.openers?.length && (<><h3 style={{ marginTop: 14 }}>How to start the talk</h3><ol style={{ margin: 0 }}>{c.openers.map((x) => <li key={x}>{x}</li>)}</ol></>)}
      {c.linkedin_note && (<><h3 style={{ marginTop: 14 }}>LinkedIn note</h3><pre className="post">{c.linkedin_note}</pre></>)}
      <div className="row" style={{ marginTop: 14 }}>
        {c.linkedin_note && <button onClick={async () => { await copy(c.linkedin_note!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied ✓" : "Copy LinkedIn note"}</button>}
        {match.to?.linkedin_url && <a className="btn ghost" href={match.to.linkedin_url} target="_blank" rel="noreferrer">Open LinkedIn</a>}
        <button className={match.met ? "" : "ghost"} style={match.met ? { background: "var(--green)" } : undefined} onClick={toggleMet}>{match.met ? "✓ We met" : "We met"}</button>
      </div>
    </div>
  );
}
