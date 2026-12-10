import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, copy, currentEvent, Match } from "../api";
import { NeedEvent } from "./Coach";

export default function FollowUp() {
  const ev = currentEvent();
  const [met, setMet] = useState<Match[] | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ev) return;
    api(`/matches?eventId=${ev.id}`).then((r) => {
      const list: Match[] = r.matches.filter((m: Match) => m.met);
      setMet(list);
      list.filter((m) => !m.follow_up).forEach((m) => write(m));
    }).catch((e) => setError(e.message));
  }, []);

  async function write(m: Match) {
    setBusy((b) => ({ ...b, [m.id]: true }));
    try {
      const r = await api("/coach-text", { body: { eventId: ev!.id, type: "follow_up", toId: m.to_id } });
      setMet((all) => all?.map((x) => (x.id === m.id ? { ...x, follow_up: r.follow_up } : x)) ?? null);
    } catch (e: any) { setError(e.message); }
    finally { setBusy((b) => ({ ...b, [m.id]: false })); }
  }

  if (!ev) return <NeedEvent />;
  return (
    <div>
      <h1>Follow-up</h1>
      <p className="lead">One message for each person you met at {ev.name}.</p>
      {error && <p className="error">{error}</p>}
      {met && met.length === 0 && <div className="card"><p style={{ marginTop: 0 }}>No one marked as met yet.</p><Link className="btn" to="/map">Open the people map</Link></div>}
      {met?.map((m) => (
        <div key={m.id} className="card">
          <h3>{m.to?.display_name ?? "Guest"}</h3>
          {busy[m.id] ? <p className="muted">Writing…</p> : <pre className="post">{m.follow_up}</pre>}
          <div className="row" style={{ marginTop: 10 }}>
            <button disabled={!m.follow_up || busy[m.id]} onClick={async () => { await copy(m.follow_up!); setCopied(m.id); setTimeout(() => setCopied(""), 1500); }}>{copied === m.id ? "Copied ✓" : "Copy"}</button>
            {m.to?.linkedin_url && <a className="btn ghost" href={m.to.linkedin_url} target="_blank" rel="noreferrer">Open LinkedIn</a>}
            <button className="ghost" disabled={busy[m.id]} onClick={() => write(m)}>Write again</button>
          </div>
        </div>
      ))}
    </div>
  );
}
