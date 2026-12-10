import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, currentEvent, userToken } from "../api";
import { QUESTIONS, Voice } from "./Join";

// Step 1: your profile, entered once. Joining any event then takes one tap.
export type MyProfile = {
  display_name: string | null; linkedin_url: string | null; quiz: any; photo: string | null;
  headline: string | null; skills: string[]; location: string | null; from_linkedin: boolean; updated_at: string;
};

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

      {profile && !edit ? (
        <div className="card">
          <ProfileChip p={profile} />
          {!!profile.skills.length && <div className="links" style={{ marginTop: 10 }}>{profile.skills.slice(0, 8).map((s) => <span key={s} className="pill">{s}</span>)}</div>}
          {note && <p className="ok small">{note}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={() => nav(currentEvent() ? "/map" : "/")}>{currentEvent() ? "See people →" : "Next: find your event →"}</button>
            <button className="ghost" onClick={() => setEdit(true)}>Edit</button>
            <button className="ghost small" onClick={remove}>Delete my profile</button>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Want a sharper LinkedIn profile? <Link to="/coach">Check it against job ads</Link>.</p>
        </div>
      ) : (<>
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
