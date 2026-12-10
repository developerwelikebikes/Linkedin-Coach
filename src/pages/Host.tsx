import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, EventInfo } from "../api";

function todayAt2359() {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T23:59`;
}

export default function Host() {
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState({ name: "", luma_url: "", hashtag: "", ends_at: todayAt2359(), code: "" });
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [base, setBase] = useState(location.origin);

  useEffect(() => { api("/config").then((c) => c.publicUrl && setBase(c.publicUrl.replace(/\/$/, ""))).catch(() => {}); }, []);

  const code = params.get("code");
  useEffect(() => {
    if (!code) return;
    let stop = false;
    const tick = () => api(`/events/${code}`).then((r) => { if (!stop) { setEvent(r.event); setCount(r.count); } }).catch((e) => setError(e.message));
    tick();
    const t = setInterval(tick, 2000);
    return () => { stop = true; clearInterval(t); };
  }, [code]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const r = await api("/events", { body: { ...form, ends_at: new Date(form.ends_at).toISOString() } });
      setParams({ code: r.event.code });
    } catch (err: any) { setError(err.message); }
  }

  if (code && event) {
    const url = `${base}/e/${event.code}`;
    return (
      <div style={{ textAlign: "center" }}>
        <h1>{event.name}</h1>
        <p className="lead">Scan to join and meet the right people.</p>
        <div className="qr"><QRCodeSVG value={url} size={320} level="M" marginSize={2} /></div>
        <p style={{ fontSize: 20, fontWeight: 600 }}>{url.replace(/^https?:\/\//, "")}</p>
        <div className="big">{count}</div>
        <p className="muted">people joined</p>
        {event.hashtag && <p className="pill">{event.hashtag}</p>}
        <p className="small muted">Event data is deleted 24 hours after {new Date(event.ends_at).toLocaleString()}.</p>
      </div>
    );
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <form onSubmit={create}>
      <h1>Host an event</h1>
      <p className="lead">Create the event, then show the QR code on screen.</p>
      <label>Event name</label><input required value={form.name} onChange={set("name")} placeholder="Claude Impact Lab Munich" />
      <label>Luma link</label><input value={form.luma_url} onChange={set("luma_url")} placeholder="https://lu.ma/..." />
      <label>Hashtag (optional)</label><input value={form.hashtag} onChange={set("hashtag")} placeholder="#ClaudeImpactLab" />
      <label>Event ends at</label><input type="datetime-local" required value={form.ends_at} onChange={set("ends_at")} />
      <label>Event code (optional)</label><input value={form.code} onChange={set("code")} placeholder="e.g. smash" />
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: 16 }}><button>Create event</button></div>
      <p className="small muted" style={{ marginTop: 16 }}>Already created? Open <code>/host?code=YOURCODE</code> to show its QR code.</p>
    </form>
  );
}
