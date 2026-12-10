import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, currentEvent, JobAd } from "../api";

type Suggestion = { id: string; section: string; current: string; suggested: string; why: string; points: number };
type Score = {
  id: string; job_ad_id: string; score_before: number; score_after: number; suggestions: Suggestion[];
  next_steps: { skills_to_build: string[]; steps: { type: string; title: string; why: string }[] }; coach?: string;
};

export function NeedEvent() {
  return <div className="card" style={{ marginTop: 24 }}><h3>Join an event first</h3><p className="muted">Scan the QR code at the event.</p><Link className="btn" to="/">Go to start</Link></div>;
}

export default function Coach() {
  const ev = currentEvent();
  const [ads, setAds] = useState<JobAd[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, Score>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ev) return;
    (async () => {
      try {
        const [{ participant, job_ads: mine }, { job_ads }, { scores }] = await Promise.all([
          api(`/me?eventId=${ev.id}`), api(`/events/${ev.id}/job-ads`), api(`/scores?eventId=${ev.id}`),
        ]);
        // hiring people see their own ad, everyone else sees all ads at the event
        const list: JobAd[] = participant.role === "hiring" && mine.length ? mine : job_ads.filter((j: JobAd) => j.participant_id !== participant.id);
        setAds(list);
        setScores(Object.fromEntries(scores.map((s: Score) => [s.job_ad_id, s])));
        if (list[0]) setActive(list[0].id);
      } catch (e: any) { setError(e.message); }
    })();
  }, []);

  useEffect(() => { if (active && !scores[active] && loading !== active) check(active); }, [active]);

  async function check(adId: string) {
    if (!ev) return;
    setLoading(adId); setError("");
    try {
      const { score } = await api("/coach-score", { body: { eventId: ev.id, jobAdId: adId } });
      localStorage.removeItem(`lc_acc_${adId}`);
      setScores((s) => ({ ...s, [adId]: score }));
    } catch (e: any) { setError(e.message); }
    finally { setLoading(null); }
  }

  if (!ev) return <NeedEvent />;
  return (
    <div>
      <h1>Your profile</h1>
      <p className="lead">How well does your profile fit each job at {ev.name}?</p>
      {error && <p className="error">{error}</p>}
      {!ads.length && !error && <div className="card"><p className="muted" style={{ margin: 0 }}>No job ads at this event yet. When someone who is hiring joins, their job shows up here.</p></div>}
      <div className="tabs">
        {ads.map((a) => <button key={a.id} className={active === a.id ? "on" : ""} onClick={() => setActive(a.id)}>{a.title}{a.company ? ` · ${a.company}` : ""}</button>)}
      </div>
      {active && (loading === active ? <div className="card"><p className="muted" style={{ margin: 0 }}>The coach is reading your profile and the job ad…</p></div>
        : scores[active] ? <ScoreView key={scores[active].id} adId={active} score={scores[active]} onRedo={() => check(active)} /> : null)}
    </div>
  );
}

function ScoreView({ adId, score, onRedo }: { adId: string; score: Score; onRedo: () => void }) {
  const key = `lc_acc_${adId}`;
  const [state, setState] = useState<Record<string, "accepted" | "ignored">>(() => JSON.parse(localStorage.getItem(key) ?? "{}"));
  const [bump, setBump] = useState<{ n: number; pts: number } | null>(null);
  useEffect(() => localStorage.setItem(key, JSON.stringify(state)), [state]);

  const current = score.score_before + score.suggestions.filter((s) => state[s.id] === "accepted").reduce((a, s) => a + s.points, 0);
  function decide(s: Suggestion, d: "accepted" | "ignored") {
    setState((st) => ({ ...st, [s.id]: d }));
    if (d === "accepted") setBump({ n: Date.now(), pts: s.points });
  }

  return (
    <div>
      <div className="card" style={{ textAlign: "center" }}>
        <div className="row" style={{ justifyContent: "center" }}>
          <span key={bump?.n} className={`score ${bump ? "bump" : ""}`}>{Math.min(100, current)}</span>
          {bump && <span key={`p${bump.n}`} className="plus">+{bump.pts}</span>}
        </div>
        <p className="muted" style={{ margin: "6px 0 0" }}>Score now · was {score.score_before} · up to {score.score_after} if you accept all</p>
        {score.coach === "offline" && <p style={{ marginTop: 8 }}><span className="tag">Offline coach (simple rules)</span></p>}
      </div>

      <h2>Suggestions</h2>
      {score.suggestions.length === 0 && <p className="muted">Your profile already fits this job well.</p>}
      {score.suggestions.map((s) => (
        <div key={s.id} className={`card sugg ${state[s.id] ?? ""}`}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="pill">{s.section}</span><b className="ok">+{s.points}</b>
          </div>
          <p className="small muted" style={{ margin: "8px 0 2px" }}>Now: {s.current}</p>
          <p style={{ margin: "2px 0 8px", fontWeight: 600 }}>{s.suggested}</p>
          <p className="small muted" style={{ margin: "0 0 10px" }}>{s.why}</p>
          {!state[s.id] ? (
            <div className="row"><button className="small" onClick={() => decide(s, "accepted")}>Accept</button><button className="small ghost" onClick={() => decide(s, "ignored")}>Ignore</button></div>
          ) : (
            <div className="row"><span className="small">{state[s.id] === "accepted" ? "✓ Accepted – copy it into your LinkedIn profile" : "Ignored"}</span>
              <button className="small ghost" onClick={() => setState(({ [s.id]: _, ...rest }) => rest)}>Undo</button></div>
          )}
        </div>
      ))}

      {!!score.next_steps?.skills_to_build?.length && (<>
        <h2>Skills to build</h2>
        <div>{score.next_steps.skills_to_build.map((k) => <span key={k} className="pill">{k}</span>)}</div>
      </>)}
      {!!score.next_steps?.steps?.length && (<>
        <h2>Next steps</h2>
        {score.next_steps.steps.map((n, i) => (
          <div key={i} className="card"><span className="pill">{n.type}</span><h3 style={{ marginTop: 6 }}>{n.title}</h3><p className="small muted" style={{ margin: 0 }}>{n.why}</p></div>
        ))}
        <Link className="btn" to="/events">📅 Find real events that teach these skills</Link>
      </>)}
      <button className="ghost small" style={{ marginTop: 12 }} onClick={onRedo}>Check again</button>
    </div>
  );
}
