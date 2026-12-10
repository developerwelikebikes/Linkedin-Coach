import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Link } from "react-router-dom";
import { api, EventInfo, Role, ROLE_COLOR, ROLE_LABEL, setCurrentEvent, userToken } from "../api";
import { ProfileChip, useMyProfile } from "./Me";

export const QUESTIONS: { key: string; q: string; hint: string }[] = [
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
  const [saved] = useMyProfile();
  const [other, setOther] = useState(false); // use other info than my saved profile
  const useSaved = !!saved && !other;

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
        body: useSaved ? { eventCode: event.code, role, useProfile: true, consent: true }
          : { eventCode: event.code, role, displayName: name || undefined, linkedinUrl: linkedin || undefined, quiz, consent: true },
      });
      setCurrentEvent(r.event);
      if (r.profileError) setNote("We could not read your LinkedIn profile right now. The coach uses your answers instead.");
      else if (r.participant.profile && !useSaved) setNote(`Hi ${r.participant.display_name}! We read your profile: “${r.participant.profile.headline}”.`);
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

      {saved === undefined ? null : useSaved ? (<>
        <label>You join as</label>
        <div className="card" style={{ marginTop: 0 }}>
          <ProfileChip p={saved!} />
          <p className="small muted" style={{ margin: "8px 0 0" }}>From your profile. <Link to="/me">Edit it</Link> · <button type="button" className="linkish small" onClick={() => setOther(true)}>Use other info for this event</button></p>
        </div>
      </>) : (<>
      {!saved && <p className="small card soft" style={{ margin: "14px 0 0" }}>💡 <Link to="/me">Save your profile once</Link> and joining your next events is one tap.</p>}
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
      </>)}

      <label className="check" style={{ marginTop: 20 }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>

      {error && <p className="error">{error}</p>}
      {note && <p className="ok">{note}</p>}
      <div className="row" style={{ marginTop: 16 }}>
        <button disabled={!consent || !role || busy} onClick={join}>{busy ? (linkedin && !useSaved ? "Reading your profile…" : "Joining…") : "Join"}</button>
        {!role && <span className="small muted">Choose why you are here first.</span>}
      </div>
    </div>
  );
}

// iPhone/iPad: every browser there is Safari underneath. The mic cannot be shared between
// a waveform and speech-to-text, and speech-to-text may only start right after a tap.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// The iPhone app whose settings hold the mic switch (all iOS browsers are Safari inside).
const IOS_APP = /CriOS/.test(navigator.userAgent) ? "Chrome" : /EdgiOS/.test(navigator.userAgent) ? "Edge" : /FxiOS/.test(navigator.userAgent) ? "Firefox" : "Safari";
const IOS_MIC_HELP = `On iPhone open Settings → Apps → ${IOS_APP} → turn on Microphone${IOS_APP === "Safari" ? "" : " and Speech Recognition"}, then reload this page. Or use Safari.`;

const VOICE_ERRORS: Record<string, string> = {
  "not-allowed": IOS
    ? `${IOS_APP} may not use the microphone. ${IOS_MIC_HELP}`
    : "Speech input is blocked. Allow the microphone via the 🔒 icon in the address bar, then press Start again.",
  "service-not-allowed": IOS
    ? "iPhone speech input is off. Turn on Settings → General → Keyboard → Enable Dictation (and Siri), then reload."
    : "This browser does not allow speech input. Use Chrome or Edge, or type instead.",
  "audio-capture": "The speech service could not use the microphone. Close other apps using it and try again.",
  network: "The speech service is unreachable. Brave, Opera and some company networks block it: use Chrome or Edge, or type instead.",
  "language-not-supported": "This language is not supported here. Try the other language.",
};
const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: "Microphone blocked. Click the 🔒 icon in the address bar, allow the microphone, reload.",
  NotFoundError: "No microphone found on this device.",
  NotReadableError: "The microphone is busy in another app (Teams, Zoom…). Close it and try again.",
};
type Step = "idle" | "wait" | "ok" | "fail";
const MARK: Record<Step, string> = { idle: "○", wait: "…", ok: "✓", fail: "✗" };

/** Live waveform of the microphone, so you can see it hears you (desktop and Android). */
function Wave({ stream }: { stream: MediaStream | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!stream || !canvas.current) return;
    const ctx = new AudioContext();
    ctx.resume().catch(() => {});
    const an = ctx.createAnalyser(); an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize), c = canvas.current, g = c.getContext("2d")!;
    let raf = 0;
    const draw = () => {
      const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio);
      an.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      g.clearRect(0, 0, w, h);
      g.lineWidth = 2 * devicePixelRatio;
      g.strokeStyle = peak > 6 ? "#1f9d55" : "#9ca3af";
      g.beginPath();
      for (let i = 0; i < buf.length; i++) {
        const x = (i / (buf.length - 1)) * w, y = h / 2 + ((buf[i] - 128) / 128) * (h / 2) * 2.5;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(raf); ctx.close(); };
  }, [stream]);
  return <canvas ref={canvas} style={{ width: "100%", height: 56, display: "block", marginTop: 10, background: "var(--soft)", borderRadius: 8 }} />;
}

/** Shown when the microphone is blocked. Web pages cannot open the iPhone Settings app
 *  (Apple blocks those links), so we show the exact steps for this browser instead. */
function MicHelp({ onRetry, onKeyboard }: { onRetry: () => void; onKeyboard: () => void }) {
  const steps = !IOS
    ? [<>Click the <b>🔒</b> icon at the left of the address bar.</>, <>Set <b>Microphone</b> to <b>Allow</b>.</>, <>Tap <b>Try again</b>.</>]
    : IOS_APP === "Safari"
    ? [<>Tap the <b>aA</b> / page menu button at the left of the address bar.</>, <><b>Website Settings</b> → <b>Microphone</b> → <b>Allow</b>.</>,
       <>Still blocked? Open the <b>Settings</b> app → <b>Apps</b> → <b>Safari</b> → <b>Microphone</b> on.</>, <>Come back and tap <b>Try again</b>.</>]
    : [<>Go to your home screen and open the <b>Settings</b> app ⚙️.</>, <>Scroll down: <b>Apps</b> → <b>{IOS_APP}</b>.</>,
       <>Turn on <b>Microphone</b> and <b>Speech Recognition</b>.</>, <>Come back to {IOS_APP} and tap <b>Try again</b> (or <b>Reload</b>).</>];
  return (
    <div style={{ marginTop: 10, padding: 12, borderRadius: 10, border: "1px solid var(--red)", background: "#fff5f5" }}>
      <p style={{ margin: "0 0 6px", fontWeight: 600 }}>🎙 The microphone is not allowed yet</p>
      <ol className="small" style={{ margin: "0 0 10px", paddingLeft: 20 }}>{steps.map((s, i) => <li key={i} style={{ marginBottom: 4 }}>{s}</li>)}</ol>
      <div className="row">
        <button type="button" onClick={onRetry}>Try again</button>
        <button type="button" className="ghost" onClick={() => location.reload()}>Reload</button>
        <button type="button" className="ghost" onClick={onKeyboard}>{IOS ? "Use keyboard 🎙 instead" : "Type instead"}</button>
      </div>
      {IOS && <p className="small muted" style={{ margin: "8px 0 0" }}>Keyboard 🎙 needs no permission: tap the text box, then the microphone key on your keyboard.</p>}
    </div>
  );
}

export function Voice({ text, setText }: { text: string; setText: (t: string) => void }) {
  const [on, setOn] = useState(false);
  const [lang, setLang] = useState(navigator.language?.toLowerCase().startsWith("de") ? "de-DE" : "en-US");
  const [err, setErr] = useState("");
  const [blocked, setBlocked] = useState(false); // permission missing: show how to fix it
  const box = useRef<HTMLTextAreaElement>(null);
  const [mic, setMic] = useState<Step>("idle");
  const [speech, setSpeech] = useState<Step>("idle");
  const [speechNote, setSpeechNote] = useState("");
  const [hearing, setHearing] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const rec = useRef<any>(null);
  const want = useRef(false);
  const micGranted = useRef(false);
  const done = useRef("");
  const interim = useRef("");
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const brave = !!(navigator as any).brave;
  const [diag, setDiag] = useState<string[]>([]);
  const t0 = useRef(Date.now());
  const showDiag = location.search.includes("debug");
  function log(msg: string) {
    const line = `${((Date.now() - t0.current) / 1000).toFixed(1)}s ${msg}`;
    if (showDiag) setDiag((d) => [...d.slice(-14), line]);
  }
  useEffect(() => { log(`open build=${(document.querySelector("script[type=module]") as HTMLScriptElement | null)?.src.split("/").pop()} ios=${IOS} SR=${!!(window as any).SpeechRecognition}/${!!(window as any).webkitSpeechRecognition} gUM=${!!navigator.mediaDevices?.getUserMedia} lang=${navigator.language} ua=${navigator.userAgent}`); }, []);

  const join = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b).trim();

  function listen() {
    const r = new SR();
    r.lang = lang; r.interimResults = true;
    r.continuous = !IOS; // iOS: one phrase per tap is what works reliably
    r.onstart = () => log("start");
    r.onsoundstart = () => log("sound");
    r.onaudiostart = () => { log("audiostart"); setSpeech("ok"); setSpeechNote("listening"); };
    r.onspeechstart = () => { log("speechstart"); setHearing(true); setSpeechNote("hearing words"); };
    r.onresult = (e: any) => {
      log(`result idx=${e.resultIndex} n=${e.results.length} final=${e.results[e.results.length - 1]?.isFinal} "${e.results[e.results.length - 1]?.[0]?.transcript?.slice(0, 30)}"`);
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim();
        if (e.results[i].isFinal) done.current = join(done.current, t);
        else live = join(live, t);
      }
      interim.current = live;
      setHearing(true); setSpeechNote("writing what you say");
      setText(join(done.current, live));
    };
    r.onerror = (e: any) => {
      log(`error ${e.error} ${e.message ?? ""}`);
      if (e.error === "no-speech" || e.error === "aborted") return;
      want.current = false; setSpeech("fail"); setSpeechNote(e.error);
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setBlocked(true);
      setErr(VOICE_ERRORS[e.error] ?? `Speech stopped (${e.error}). Type instead.`);
    };
    r.onend = () => {
      log("end");
      // Safari sometimes ends without marking the last words final: keep them.
      if (interim.current) { done.current = join(done.current, interim.current); interim.current = ""; setText(done.current); }
      setHearing(false);
      if (want.current && !IOS) { try { r.start(); return; } catch { /* give up */ } }
      finish();
    };
    log(`r.start lang=${lang} continuous=${r.continuous}`);
    try { r.start(); rec.current = r; }
    catch (e: any) { log(`start threw ${e?.name} ${e?.message}`); setSpeech("fail"); setErr(`Could not start speech input: ${e?.message ?? e}`); finish(); }
  }

  function finish() {
    want.current = false; setOn(false); setHearing(false);
    setStream((s) => { s?.getTracks().forEach((t) => t.stop()); return null; });
  }

  async function start() {
    setErr(""); setBlocked(false); setSpeechNote(""); setSpeech("idle");
    done.current = text.trim(); interim.current = "";
    if (IOS) {
      // No waveform on iPhone (the mic cannot be shared with speech-to-text).
      if (!SR) { setSpeech("fail"); setErr("Speech-to-text is not available here. Tap the text box below and use the 🎙 on your keyboard."); return; }
      // Chrome/Edge on iPhone only grant speech input after the page itself got the
      // microphone once ("Microphone permission check has failed" otherwise).
      if (!micGranted.current) {
        setSpeech("wait"); setSpeechNote("asking for the microphone");
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          s.getTracks().forEach((t) => t.stop());
          micGranted.current = true; log("gUM ok");
        } catch (e: any) {
          log(`gUM fail ${e?.name} ${e?.message}`);
          setSpeech("fail"); setSpeechNote(""); setBlocked(true); setErr(`${IOS_APP} may not use the microphone. ${IOS_MIC_HELP}`); return;
        }
      }
      want.current = true; setOn(true); setSpeech("wait");
      listen();
      return;
    }
    setMic("wait");
    let s: MediaStream;
    try { s = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e: any) { setMic("fail"); if (e?.name === "NotAllowedError") setBlocked(true); setErr(MIC_ERRORS[e?.name] ?? `Microphone error: ${e?.name ?? e}`); return; }
    setMic("ok"); setStream(s);
    if (!SR) { setSpeech("fail"); setErr("This browser has no speech-to-text (e.g. Firefox). The wave shows your mic works: type instead, or use Chrome/Edge."); return; }
    want.current = true; setOn(true); setSpeech("wait");
    listen();
  }
  const stop = () => { want.current = false; rec.current?.stop(); if (!IOS) finish(); };
  useEffect(() => () => { want.current = false; rec.current?.abort?.(); }, []);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  const active = on || !!stream;
  return (
    <div className="card">
      <p className="small muted" style={{ marginTop: 0 }}>Tell the coach: what you do now, your top skills, what you look for here, and what excites you.</p>
      <div className="row">
        <button type="button" onClick={active ? stop : start} style={{ background: active ? "var(--red)" : undefined }}>
          {active ? "■ Stop" : text.trim() ? "🎙 Continue talking" : "🎙 Start talking"}</button>
        <select style={{ width: "auto" }} value={lang} onChange={(e) => setLang(e.target.value)} disabled={on}>
          <option value="en-US">English</option><option value="de-DE">Deutsch</option>
        </select>
      </div>
      {stream && <Wave stream={stream} />}
      {IOS && on && <div className={`vbars ${hearing ? "hear" : "listen"}`}><span /><span /><span /><span /><span /></div>}
      {(mic !== "idle" || (IOS && speech !== "idle")) && (
        <p className="small muted" style={{ margin: "8px 0 0" }}>
          {!IOS && <>{MARK[mic]} Microphone{mic === "ok" ? " (wave turns green when it hears you)" : ""} &nbsp;·&nbsp;</>}
          {MARK[speech]} Speech-to-text{speechNote ? `: ${speechNote}` : ""}
        </p>
      )}
      {IOS && <p className="small muted" style={{ margin: "8px 0 0" }}>iPhone: tap Start, say one or two sentences, then tap <b>Continue talking</b> to add more. Or tap the text box and use the 🎙 on your keyboard.</p>}
      {brave && !err && <p className="small muted">Brave blocks speech-to-text. If nothing appears, use Chrome or Edge.</p>}
      {blocked ? <MicHelp onRetry={start} onKeyboard={() => { setBlocked(false); setErr(""); box.current?.focus(); }} />
        : err && <p className="error small">{err}</p>}
      {showDiag && !!diag.length && <pre className="small" style={{ fontSize: 11, whiteSpace: "pre-wrap", background: "var(--soft)", padding: 8, borderRadius: 8, maxHeight: 180, overflow: "auto" }}>{diag.join("\n")}</pre>}
      <textarea ref={box} style={{ marginTop: 10 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your words appear here. You can edit them." />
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
