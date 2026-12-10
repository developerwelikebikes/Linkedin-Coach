import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, EventInfo, Role, ROLE_COLOR, ROLE_LABEL, setCurrentEvent, userToken } from "../api";

const QUESTIONS: { key: string; q: string; hint: string }[] = [
  { key: "now", q: "What do you do now?", hint: "Job, field, or what you studied" },
  { key: "skills", q: "What are your top 3 skills?", hint: "e.g. sales, bike repair, Shopify" },
  { key: "looking", q: "What are you looking for at this event?", hint: "A job as …, a co-founder, customers, ideas" },
  { key: "interests", q: "Which topics excite you?", hint: "e.g. e-bikes, sustainability, AI" },
  { key: "future", q: "Where do you want to be in 2 years?", hint: "One sentence is enough" },
];

const CONSENT =
  "I agree that LinkedIn Coach reads my own public LinkedIn profile and shows my card to people at this event. Everything is deleted 24 hours after the event.";

export default function Join() {
  const { code = "" } = useParams();
  const nav = useNavigate();
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [mode, setMode] = useState<"voice" | "quiz">("quiz");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [voice, setVoice] = useState("");
  const [name, setName] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [joinedAs, setJoinedAs] = useState<Role | null>(null);

  useEffect(() => {
    userToken(); // anonymous sign-in for this device
    api(`/events/${code}`).then((r) => setEvent(r.event)).catch((e) => setError(e.message));
  }, [code]);

  async function join() {
    if (!event || !role || !consent) return;
    setBusy(true); setError(""); setNote("");
    try {
      const quiz = mode === "voice" ? (voice.trim() ? { voice: voice.trim() } : null)
        : Object.values(answers).some((a) => a.trim()) ? { answers } : null;
      const r = await api("/join-event", {
        body: { eventCode: event.code, role, displayName: name || undefined, linkedinUrl: linkedin || undefined, quiz, consent: true },
      });
      setCurrentEvent(r.event);
      if (r.profileError) setNote("We could not read your LinkedIn profile right now. The coach uses your answers instead.");
      else if (r.participant.profile) setNote(`Hi ${r.participant.display_name}! We read your profile: “${r.participant.profile.headline}”.`);
      if (role === "hiring") setJoinedAs("hiring");
      else setTimeout(() => nav(role === "seeking" ? "/coach" : "/map"), r.profileError || r.participant.profile ? 1800 : 0);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  if (error && !event) return <p className="error" style={{ marginTop: 30 }}>{error}</p>;
  if (!event) return <p className="muted" style={{ marginTop: 30 }}>Loading event…</p>;
  if (joinedAs === "hiring") return <JobAdForm event={event} note={note} onDone={() => nav("/map")} />;

  return (
    <div>
      <h1>{event.name}</h1>
      <p className="lead">Join in one minute. Meet the right people.</p>

      <label>Why are you here?</label>
      <div className="roles">
        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
          <button key={r} type="button" className={`role ${role === r ? "on" : ""}`}
            style={{ color: ROLE_COLOR[r], background: role === r ? ROLE_COLOR[r] : "#fff" }} onClick={() => setRole(r)}>
            {ROLE_LABEL[r]}
          </button>
        ))}
      </div>

      <label>How should the coach learn about you?</label>
      <div className="tabs">
        <button type="button" className={mode === "voice" ? "on" : ""} onClick={() => setMode("voice")}>🎙 Talk</button>
        <button type="button" className={mode === "quiz" ? "on" : ""} onClick={() => setMode("quiz")}>✍️ Short quiz</button>
      </div>
      {mode === "voice" ? <Voice text={voice} setText={setVoice} /> : (
        <div>
          {QUESTIONS.map(({ key, q, hint }) => (
            <div key={key}>
              <label>{q}</label>
              <input placeholder={hint} value={answers[key] ?? ""} onChange={(e) => setAnswers({ ...answers, [key]: e.target.value })} />
            </div>
          ))}
        </div>
      )}

      <label>Your LinkedIn link (optional)</label>
      <input inputMode="url" placeholder="linkedin.com/in/your-name" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} />
      <p className="small muted">Only your own profile. We read it once, after you agree.</p>
      <label>Your name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder={linkedin ? "Taken from LinkedIn if we can read it" : "First and last name"} />

      <label className="check" style={{ marginTop: 20 }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>

      {error && <p className="error">{error}</p>}
      {note && <p className="ok">{note}</p>}
      <div className="row" style={{ marginTop: 16 }}>
        <button disabled={!consent || !role || busy} onClick={join}>{busy ? (linkedin ? "Reading your profile…" : "Joining…") : "Join"}</button>
        {!role && <span className="small muted">Choose why you are here first.</span>}
      </div>
    </div>
  );
}

function Voice({ text, setText }: { text: string; setText: (t: string) => void }) {
  const [on, setOn] = useState(false);
  const [lang, setLang] = useState("en-US");
  const rec = useRef<any>(null);
  const base = useRef("");
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  function start() {
    const r = new SR();
    r.lang = lang; r.continuous = true; r.interimResults = true;
    base.current = text ? text + " " : "";
    r.onresult = (e: any) => {
      let all = "";
      for (let i = 0; i < e.results.length; i++) all += e.results[i][0].transcript;
      setText(base.current + all);
    };
    r.onend = () => setOn(false);
    r.start(); rec.current = r; setOn(true);
  }
  const stop = () => { rec.current?.stop(); setOn(false); };

  return (
    <div className="card">
      <p className="small muted" style={{ marginTop: 0 }}>Tell the coach: what you do now, your top skills, what you look for here, and what excites you.</p>
      {SR ? (
        <div className="row">
          <button type="button" onClick={on ? stop : start} style={{ background: on ? "var(--red)" : undefined }}>{on ? "■ Stop" : "🎙 Start talking"}</button>
          <select style={{ width: "auto" }} value={lang} onChange={(e) => setLang(e.target.value)} disabled={on}>
            <option value="en-US">English</option><option value="de-DE">Deutsch</option>
          </select>
        </div>
      ) : <p className="small muted">Voice is not available in this browser. Type instead.</p>}
      <textarea style={{ marginTop: 10 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your words appear here. You can edit them." />
    </div>
  );
}

function JobAdForm({ event, note, onDone }: { event: EventInfo; note: string; onDone: () => void }) {
  const [ad, setAd] = useState({ title: "", company: "", text: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await api("/job-ads", { body: { eventId: event.id, ...ad } }); onDone(); }
    catch (err: any) { setError(err.message); setBusy(false); }
  }
  return (
    <form onSubmit={save}>
      <h1>Add your job ad</h1>
      {note && <p className="ok">{note}</p>}
      <p className="lead">People at {event.name} see it on your card, and the coach checks their profiles against it.</p>
      <label>Job title</label><input required value={ad.title} onChange={(e) => setAd({ ...ad, title: e.target.value })} placeholder="Store Manager E-Bikes" />
      <label>Company</label><input value={ad.company} onChange={(e) => setAd({ ...ad, company: e.target.value })} />
      <label>Job ad text</label><textarea required style={{ minHeight: 180 }} value={ad.text} onChange={(e) => setAd({ ...ad, text: e.target.value })} placeholder="Paste the job ad here" />
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: 16 }}>
        <button disabled={busy}>Save job ad</button>
        <button type="button" className="ghost" onClick={onDone}>Skip</button>
      </div>
    </form>
  );
}
