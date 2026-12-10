import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, EventInfo } from "../api";

const pad = (n: number) => String(n).padStart(2, "0");
/** ISO time -> value for <input type="datetime-local"> in this browser's time zone */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function todayAt2359() {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  return toLocalInput(d.toISOString());
}
type LumaExtra = { starts_at?: string | null; venue?: string | null; city?: string | null; cover_url?: string | null };

export default function Host() {
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState({ name: "", luma_url: "", hashtag: "", ends_at: todayAt2359(), code: "" });
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [base, setBase] = useState(location.origin);
  const [extra, setExtra] = useState<LumaExtra>({});
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState("");

  async function importLuma() {
    setImporting(true); setError(""); setImported("");
    try {
      const { event: e } = await api("/luma-import", { body: { url: form.luma_url } });
      setForm((f) => ({ ...f, name: e.name, luma_url: e.luma_url ?? f.luma_url, ends_at: e.ends_at ? toLocalInput(e.ends_at) : f.ends_at }));
      setExtra({ starts_at: e.starts_at, venue: e.venue, city: e.city, cover_url: e.cover_url });
      setImported([e.venue, e.city].filter(Boolean).join(", "));
    } catch (err: any) { setError(err.message); }
    finally { setImporting(false); }
  }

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
      const r = await api("/events", { body: { ...form, ...extra, ends_at: new Date(form.ends_at).toISOString() } });
      setParams({ code: r.event.code });
    } catch (err: any) { setError(err.message); }
  }

  if (code && event) {
    const url = `${base}/e/${event.code}`;
    return (
      <div style={{ textAlign: "center" }}>
        <h1>{event.name}</h1>
        <p className="lead">Scan to join and meet the right people.{event.venue ? ` · ${event.venue}` : ""}</p>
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
      <label>Luma link</label>
      <div className="row">
        <input style={{ flex: 1, minWidth: 200 }} value={form.luma_url} onChange={set("luma_url")} placeholder="https://lu.ma/..." />
        <button type="button" className="ghost" disabled={!form.luma_url || importing} onClick={importLuma}>{importing ? "Reading Luma…" : "Fill from Luma"}</button>
      </div>
      {imported && <p className="ok small">Filled from Luma{imported ? `: ${imported}` : ""}. Check the details below.</p>}
      <label>Event name</label><input required value={form.name} onChange={set("name")} placeholder="Claude Impact Lab Munich" />
      <label>Hashtag (optional)</label><input value={form.hashtag} onChange={set("hashtag")} placeholder="#ClaudeImpactLab" />
      <label>Event ends at</label><input type="datetime-local" required value={form.ends_at} onChange={set("ends_at")} />
      <label>Event code (optional)</label><input value={form.code} onChange={set("code")} placeholder="e.g. smash" />
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: 16 }}><button>Create event</button></div>
      <p className="small muted" style={{ marginTop: 16 }}>Already created? Open <code>/host?code=YOURCODE</code> to show its QR code.</p>
    </form>
  );
}
