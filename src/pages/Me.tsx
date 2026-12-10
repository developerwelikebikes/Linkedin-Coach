import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, currentEvent, userToken, ROLE_LABEL, type Role } from "../api";
import { QUESTIONS, Voice } from "./Join";

// Step 1: your profile, entered once. Joining any event then takes one tap.
export type MyProfile = {
  display_name: string | null; linkedin_url: string | null; quiz: any; photo: string | null;
  headline: string | null; skills: string[]; location: string | null; from_linkedin: boolean; updated_at: string;
  goal: Role | null; target: string | null; tips: Tips | null;
};
type Tip = { id: string; section: string; current: string; suggested: string; why: string; points: number };
type Tips = { score_before: number; score_after: number; suggestions: Tip[]; skills_to_build: string[]; pitch: string;
  event_tips: { event_id: string; tip: string }[]; goal: Role; target: string | null; city: string; coach: "claude" | "offline"; at: string };
type TipEvent = { id: string; url: string | null; name: string; start: string; tz: string; venue: string | null; city: string | null; tip: string | null; reasons?: { icon: string; text: string }[] };

const CONSENT = "I agree that LinkedIn Coach reads my own public LinkedIn profile and keeps it for me until I delete it. People at an event see my card only after I join that event.";

export function useMyProfile() {
  const [profile, setProfile] = useState<MyProfile | null | undefined>(undefined); // undefined = loading
  useEffect(() => { userToken(); api("/profile").then((r) => setProfile(r.profile)).catch(() => setProfile(null)); }, []);
  return [profile, setProfile] as const;
}

export function ProfileChip({ p }: { p: MyProfile }) {
  const first = (p.display_name ?? "").replace(/\(.*?\)/g, "").trim();
  return (
    <div className="row" style={{ flexWrap: "nowrap" }}>
      {p.photo ? <img className="face" src={p.photo} width={52} height={52} alt="" style={{ borderColor: "var(--brand)" }} />
        : <span className="face" style={{ width: 52, height: 52, fontSize: 20, background: "var(--brand)", borderColor: "var(--brand)" }}>{first.slice(0, 1) || "?"}</span>}
      <div style={{ minWidth: 0 }}>
        <b>{first || "You"}</b> {p.from_linkedin && <span className="small" style={{ color: "var(--brand)" }}>✓ LinkedIn</span>}
        <div className="small muted ellipsis">{p.headline || p.quiz?.answers?.now || (p.quiz?.voice ? "From your voice answers" : "")}</div>
      </div>
    </div>
  );
}

export default function Me() {
  const nav = useNavigate();
  const [profile, setProfile] = useMyProfile();
  const [edit, setEdit] = useState(false);
  const [linkedin, setLinkedin] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"linkedin" | "quiz" | "voice">("linkedin");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [voice, setVoice] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!profile) return;
    setLinkedin(profile.linkedin_url ?? ""); setName(profile.display_name ?? "");
    if (profile.quiz?.answers) setAnswers(profile.quiz.answers);
    if (profile.quiz?.voice) setVoice(profile.quiz.voice);
  }, [profile?.updated_at]);

  async function save() {
    setBusy(true); setError(""); setNote("");
    try {
      const quiz = mode === "voice" ? (voice.trim() ? { voice: voice.trim() } : undefined)
        : mode === "quiz" && Object.values(answers).some((a) => a.trim()) ? { answers } : undefined;
      const r = await api("/profile", { method: "PUT", body: { consent: true, displayName: name || undefined, linkedinUrl: mode === "linkedin" ? linkedin || undefined : undefined, quiz } });
      setProfile(r.profile); setEdit(false);
      if (r.profileError) setNote("We could not read your LinkedIn profile right now. Add a few answers instead, or try again later.");
      else setNote(currentEvent() ? "Saved. Your card at the event is updated too." : "Saved. Next: find your event.");
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function remove() {
    await api("/profile", { method: "DELETE" });
    setProfile(null); setEdit(true); setNote("Your profile is deleted.");
  }

  if (profile === undefined) return <p className="muted" style={{ marginTop: 30 }}>Loading…</p>;
  const canSave = consent && !busy && (mode === "linkedin" ? !!linkedin.trim() : mode === "quiz" ? Object.values(answers).some((a) => a.trim()) && !!name.trim() : !!voice.trim() && !!name.trim());

  return (
    <div>
      <p className="steptag">Step 1 of 5</p>
      <h1>Your profile</h1>
      <p className="lead">Once. Then joining any event is one tap, and the coach knows who you are.</p>

      {profile && !edit ? (<>
        <div className="card">
          <ProfileChip p={profile} />
          {!!profile.skills.length && <div className="links" style={{ marginTop: 10 }}>{profile.skills.slice(0, 8).map((s) => <span key={s} className="pill">{s}</span>)}</div>}
          {note && <p className="ok small">{note}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={() => nav(currentEvent() ? "/map" : "/")}>{currentEvent() ? "See people →" : "Next: find your event →"}</button>
            <button className="ghost" onClick={() => setEdit(true)}>Edit</button>
            <button className="ghost small" onClick={remove}>Delete my profile</button>
          </div>
        </div>
        <ProfileTips p={profile} onTips={(tips, goal, target) => setProfile({ ...profile, tips, goal, target })} />
      </>) : (<>
        <div className="tabs">
          <button className={mode === "linkedin" ? "on" : ""} onClick={() => setMode("linkedin")}>🔗 My LinkedIn</button>
          <button className={mode === "quiz" ? "on" : ""} onClick={() => setMode("quiz")}>✍️ Short quiz</button>
          <button className={mode === "voice" ? "on" : ""} onClick={() => setMode("voice")}>🎙 Talk</button>
        </div>
        {mode === "linkedin" ? (<>
          <label>Your LinkedIn link</label>
          <input inputMode="url" placeholder="linkedin.com/in/your-name" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} />
          <p className="small muted">We read your photo, headline, experience and skills from your public profile. Only your own profile.</p>
        </>) : (<>
          <label>Your name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="First and last name" />
          {mode === "voice" ? <Voice text={voice} setText={setVoice} /> : QUESTIONS.filter((x) => x.key !== "looking").map(({ key, q, hint }) => (
            <div key={key}><label>{q}</label><input placeholder={hint} value={answers[key] ?? ""} onChange={(e) => setAnswers({ ...answers, [key]: e.target.value })} /></div>
          ))}
        </>)}
        <label className="check" style={{ marginTop: 20 }}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{CONSENT}</span>
        </label>
        {error && <p className="error">{error}</p>}
        {note && <p className="ok">{note}</p>}
        <div className="row" style={{ marginTop: 16 }}>
          <button disabled={!canSave} onClick={save}>{busy ? (mode === "linkedin" ? "Reading your profile… (about 20 s)" : "Saving…") : "Save my profile"}</button>
          {profile && <button className="ghost" onClick={() => setEdit(false)}>Cancel</button>}
        </div>
        <p className="small muted">Why not "Sign in with LinkedIn"? LinkedIn's sign-in only shares your name, photo and email, not your experience or skills, so the coach could not match you. Your link gives the coach what it needs.</p>
      </>)}
    </div>
  );
}

const SECTION: Record<string, string> = { headline: "Headline", about: "About", skills: "Skills", experience: "Experience", featured: "Featured", photo: "Photo", open_to_work: "Open to work" };
const TARGET_HINT: Record<Role, string> = { seeking: "e.g. Product manager in e-mobility", hiring: "e.g. 2 bike mechanics, a marketing lead", networking: "e.g. AI for small shops, co-founders" };

/** Step 1, part 2: how to adapt your profile for what you want next. No job ad needed. */
function ProfileTips({ p, onTips }: { p: MyProfile; onTips: (t: Tips, g: Role, target: string | null) => void }) {
  const [goal, setGoal] = useState<Role>(p.goal ?? "networking");
  const [target, setTarget] = useState(p.target ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<TipEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState("");
  const t = p.tips;

  async function run() {
    setBusy(true); setError("");
    try {
      const r = await api("/profile/tips", { method: "POST", body: { goal, target } });
      onTips(r.tips, goal, target.trim() || null); setEvents(r.events); setLoading(r.events_loading);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  function copy(id: string, text: string) {
    navigator.clipboard?.writeText(text).then(() => { setCopied(id); setTimeout(() => setCopied(""), 1500); });
  }
  const fmt = (e: TipEvent) => new Date(e.start).toLocaleDateString("en-GB", { timeZone: e.tz, weekday: "short", day: "numeric", month: "short" });
  const changed = !t || t.goal !== goal || (t.target ?? "") !== target.trim();

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>🧭 Make your profile fit what you want</h2>
      <p className="small muted" style={{ marginTop: 0 }}>No job ad needed. Tell the coach your goal; it tells you what to change and which events to go to.</p>
      <div className="seg" style={{ flexWrap: "wrap" }}>
        {(["seeking", "hiring", "networking"] as Role[]).map((r) => <button key={r} className={goal === r ? "on" : ""} onClick={() => setGoal(r)}>{ROLE_LABEL[r]}</button>)}
      </div>
      <label>What do you want next?</label>
      <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={TARGET_HINT[goal]} maxLength={160} />
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button disabled={busy} onClick={run}>{busy ? "The coach is reading your profile…" : t && !changed ? "Check again" : "Get my tips"}</button>
      </div>

      {t && (<>
        <div className="row" style={{ alignItems: "baseline", marginTop: 18, gap: 10 }}>
          <span className="score" style={{ fontSize: 44 }}>{t.score_before}</span>
          <span className="muted">→ up to <b className="ok">{t.score_after}</b> with these changes</span>
          {t.coach === "offline" && <span className="tag">Offline coach (simple rules)</span>}
        </div>
        {t.suggestions.map((s) => (
          <div key={s.id} className="card sugg" style={{ marginTop: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}><span className="pill">{SECTION[s.section] ?? s.section}</span>{s.points > 0 && <b className="ok">+{s.points}</b>}</div>
            {s.current && s.current !== "(unknown)" && <p className="small muted" style={{ margin: "8px 0 2px" }}>Now: {s.current}</p>}
            <p style={{ margin: "2px 0 8px", fontWeight: 600 }}>{s.suggested}</p>
            <p className="small muted" style={{ margin: "0 0 10px" }}>{s.why}</p>
            <button className="small ghost" onClick={() => copy(s.id, s.suggested.replace(/^Add: /, ""))}>{copied === s.id ? "✓ Copied" : "Copy"}</button>
          </div>
        ))}
        {t.pitch && (
          <div className="card soft" style={{ marginTop: 10 }}>
            <b>🎤 Say this at the next event</b>
            <p style={{ margin: "6px 0 8px" }}>{t.pitch}</p>
            <button className="small ghost" onClick={() => copy("pitch", t.pitch)}>{copied === "pitch" ? "✓ Copied" : "Copy"}</button>
          </div>
        )}
        {!!t.skills_to_build.length && <p className="small" style={{ marginTop: 12 }}>🎯 <b>Skills to build:</b> {t.skills_to_build.join(", ")}</p>}
        <h3 style={{ marginBottom: 6 }}>📅 Events for you{t.city ? ` in ${t.city}` : ""}</h3>
        {events?.length ? events.map((e) => (
          <a key={e.id} className="evrow" href={e.url ?? undefined} target="_blank" rel="noreferrer" style={{ alignItems: "flex-start" }}>
            <span className="evdate"><b>{fmt(e).split(" ")[1]}</b>{fmt(e).split(" ")[2]}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b>{e.name}</b>
              <span className="small muted" style={{ display: "block" }}>{e.reasons?.slice(0, 3).map((r) => `${r.icon} ${r.text}`).join(" · ")}</span>
              {e.tip && <span className="small" style={{ display: "block", marginTop: 2 }}>💡 {e.tip}</span>}</span>
          </a>
        )) : <p className="small muted">{loading ? "Loading events from Luma, this takes about a minute the first time." : ""}</p>}
        <Link className="btn ghost" to="/events" style={{ marginTop: 8 }}>All events for you →</Link>
      </>)}
    </div>
  );
}
