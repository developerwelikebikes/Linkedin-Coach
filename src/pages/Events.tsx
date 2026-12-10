import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { joinLuma } from "./FindEvents";
import { api, currentEvent } from "../api";
import { useMyProfile } from "./Me";

type Reason = { icon: string; text: string; kind: "build" | "interest" | "crowd" | "word" | "type" };
type Ev = {
  id: string; url: string | null; name: string; start: string; end: string | null; tz: string;
  format: string | null; venue: string | null; city: string | null; free: boolean | null; price: number | null; currency: string | null;
  sold_out: boolean; guests: number; categories: string[]; cover: string | null; organiser: string | null;
  text?: string; score?: number; reasons?: Reason[];
};
type Data = { city: string; source: "luma" | "example"; fetched_at: string; to_build: string[]; crowd: { label: string; count: number }[]; picked: Ev[]; more: Ev[]; error: string | null; based_on?: "event" | "profile"; target?: string | null };

const CITIES = ["Munich", "Berlin", "Hamburg", "Cologne", "Frankfurt", "Vienna", "Zurich", "London", "Paris", "Amsterdam"];
const SAVED = "lc_saved_events";

const when = (e: Ev) => {
  const d = new Date(e.start);
  const day = d.toLocaleDateString("en-GB", { timeZone: e.tz, weekday: "short", day: "numeric", month: "short" });
  const time = d.toLocaleTimeString("en-GB", { timeZone: e.tz, hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(d.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86400e3);
  return { day, time, soon: days <= 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? `In ${days} days` : null };
};
const priceOf = (e: Ev) => (e.free || !e.price ? "Free" : `${e.currency === "EUR" || !e.currency ? "€" : e.currency + " "}${e.price}`);

/** One-click "add to my calendar" as an .ics file. */
function downloadIcs(e: Ev) {
  const t = (s: string) => new Date(s).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s: string) => s.replace(/[\\,;]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
  const end = e.end ?? new Date(Date.parse(e.start) + 2 * 3600e3).toISOString();
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LinkedIn Coach//Events//EN", "BEGIN:VEVENT",
    `UID:${e.id}@linkedin-coach`, `DTSTAMP:${t(new Date().toISOString())}`, `DTSTART:${t(e.start)}`, `DTEND:${t(end)}`,
    `SUMMARY:${esc(e.name)}`, `LOCATION:${esc([e.venue, e.city].filter(Boolean).join(", "))}`, e.url ? `URL:${e.url}` : "",
    `DESCRIPTION:${esc(e.url ?? "")}`, "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = `${e.name.replace(/[^\w\- ]+/g, "").slice(0, 40) || "event"}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Events() {
  const ev = currentEvent();
  const [profile] = useMyProfile();
  const [city, setCity] = useState<string>(() => localStorage.getItem("lc_city") ?? "");
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [range, setRange] = useState<"week" | "month">("month");
  const [freeOnly, setFreeOnly] = useState(false);
  const [onlySaved, setOnlySaved] = useState(false);
  const [why, setWhy] = useState<string | null>(null); // reason filter
  const [saved, setSaved] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(SAVED) ?? "[]")));
  const [showMore, setShowMore] = useState(false);

  async function load(c = city) {
    setBusy(true); setError("");
    try {
      const r: Data = await api(`/suggested-events?eventId=${ev?.id ?? ""}${c ? `&city=${encodeURIComponent(c)}` : ""}`);
      setData(r);
      if (!c) setCity(r.city);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (ev || profile) load(); }, [!!profile]);

  function pickCity(c: string) {
    setCity(c); localStorage.setItem("lc_city", c); setWhy(null); load(c);
  }
  function toggleSave(id: string) {
    setSaved((s) => {
      const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id);
      localStorage.setItem(SAVED, JSON.stringify([...n]));
      return n;
    });
  }

  const filter = (list: Ev[]) => list.filter((e) =>
    (range === "month" || Date.parse(e.start) - Date.now() < 7 * 86400e3)
    && (!freeOnly || e.free || !e.price)
    && (!onlySaved || saved.has(e.id))
    && (!why || e.reasons?.some((r) => r.text === why)));
  const picked = useMemo(() => filter(data?.picked ?? []), [data, range, freeOnly, onlySaved, why, saved]);
  const more = useMemo(() => filter(data?.more ?? []), [data, range, freeOnly, onlySaved, why, saved]);
  const reasonChips = useMemo(() => {
    const m = new Map<string, { icon: string; n: number }>();
    for (const e of data?.picked ?? []) for (const r of e.reasons ?? []) if (r.kind !== "type" && r.kind !== "word") m.set(r.text, { icon: r.icon, n: (m.get(r.text)?.n ?? 0) + 1 });
    return [...m].sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  }, [data]);

  if (!ev && profile === undefined) return <p className="muted" style={{ marginTop: 30 }}>Loading…</p>;
  if (!ev && !profile) return (
    <div className="card" style={{ marginTop: 30 }}>
      <h2 style={{ marginTop: 0 }}>Events for you</h2>
      <p>Save your profile first. Then we pick real upcoming events that fit what you do and what you want next.</p>
      <Link className="btn" to="/me">Step 1: your profile →</Link>
    </div>
  );
  return (
    <div>
      <h1>Events for you</h1>
      <p className="lead">Real upcoming events{data ? ` in ${data.city}` : ""}, picked for what you want to learn and what you like{ev ? ", and what the people here share with you" : " (from your profile)"}.</p>

      <div className="maptools">
        <select value={CITIES.includes(city) ? city : "__other"} onChange={(e) => e.target.value !== "__other" && pickCity(e.target.value)} style={{ width: "auto" }} aria-label="City">
          {!CITIES.includes(city) && <option value="__other">{city || "City…"}</option>}
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <div className="seg">
          <button className={range === "week" ? "on" : ""} onClick={() => setRange("week")}>This week</button>
          <button className={range === "month" ? "on" : ""} onClick={() => setRange("month")}>30 days</button>
        </div>
        <button className={`chip${freeOnly ? " on" : ""}`} onClick={() => setFreeOnly(!freeOnly)}>Free only</button>
        <button className={`chip${onlySaved ? " on" : ""}`} onClick={() => setOnlySaved(!onlySaved)}>★ Saved {saved.size ? <b>{saved.size}</b> : null}</button>
      </div>

      {data && (

        <div className="card soft small">
          {data.to_build.length > 0
            ? <div>🎯 <b>You want to learn:</b> {data.to_build.join(", ")}</div>
            : <div>🎯 <Link to="/me">Get your profile tips</Link> and we also look for events that teach the skills you miss.</div>}
          {data.target && <div style={{ marginTop: 4 }}>🧭 <b>Next for you:</b> {data.target} · <Link to="/me">change</Link></div>}
          {data.crowd.length > 0 && <div style={{ marginTop: 4 }}>👥 <b>People here share with you:</b> {data.crowd.map((c) => `${c.label} (${c.count})`).join(", ")}</div>}
        </div>
      )}

      {reasonChips.length > 0 && (
        <div className="topicbar" aria-label="Filter by why it fits">
          {reasonChips.map(([text, { icon, n }]) => (
            <button key={text} className={`chip${why === text ? " on" : ""}`} onClick={() => setWhy(why === text ? null : text)}>{icon} {text} <b>{n}</b></button>
          ))}
        </div>
      )}

      {data?.source === "example" && <p className="tag">Example data: no Apify key, or Luma could not be reached. These events are not real.</p>}
      {data?.error && <p className="error">{data.error}</p>}
      {error && <p className="error">{error}</p>}
      {busy && <div className="evgrid">{[0, 1, 2].map((i) => <div key={i} className="evcard skeleton" />)}</div>}

      {!busy && data && (<>
        {picked.length === 0 && <div className="card"><p className="muted" style={{ margin: 0 }}>
          No event matches you{why || freeOnly || onlySaved || range === "week" ? " with these filters" : ""} yet. Try 30 days, another city, or add skills and interests to your profile.</p></div>}
        <div className="evgrid">{picked.map((e, i) => <EventCard key={e.id} e={e} top={i === 0 && !why} saved={saved.has(e.id)} onSave={() => toggleSave(e.id)} onReason={setWhy} />)}</div>

        {more.length > 0 && (<>
          <button className="ghost small" style={{ marginTop: 16 }} onClick={() => setShowMore(!showMore)}>{showMore ? "Hide" : "Show"} {more.length} more events in {data.city}</button>
          {showMore && <div className="evlist">{more.map((e) => {
            const w = when(e);
            return (
              <a key={e.id} className="evrow" href={e.url ?? undefined} target="_blank" rel="noreferrer">
                <span className="evdate"><b>{w.day.split(" ")[1]}</b>{w.day.split(" ")[2]}</span>
                <span style={{ flex: 1, minWidth: 0 }}><b className="ellipsis" style={{ display: "block" }}>{e.name}</b>
                  <span className="small muted">{w.day.split(" ")[0]} {w.time} · {e.venue ?? e.city ?? "Online"} · {priceOf(e)}</span></span>
              </a>
            );
          })}</div>}
        </>)}
        <p className="muted small" style={{ textAlign: "center", marginTop: 20 }}>
          {data.source === "luma" ? <>From public Luma pages · updated {new Date(data.fetched_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · refreshed every 6 hours</> : "Example data"}
        </p>
      </>)}
    </div>
  );
}

function EventCard({ e, top, saved, onSave, onReason }: { e: Ev; top: boolean; saved: boolean; onSave: () => void; onReason: (r: string) => void }) {
  const w = when(e);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const [joining, setJoining] = useState(false);
  const [err, setErr] = useState("");
  const match = Math.min(99, Math.round(40 + (e.score ?? 0) * 6));
  return (
    <div className={`evcard${top ? " top" : ""}`}>
      <div className="evcover" style={e.cover ? { backgroundImage: `url(${e.cover})` } : undefined}>
        {!e.cover && <span>{e.reasons?.[0]?.icon ?? "📅"}</span>}
        <span className="evwhen"><b>{w.day}</b> · {w.time}</span>
        {w.soon && <span className="evsoon">{w.soon}</span>}
        {top && <span className="evbest">Best for you</span>}
        <button className={`evsave${saved ? " on" : ""}`} onClick={onSave} aria-label={saved ? "Remove from saved" : "Save"} title={saved ? "Saved" : "Save"}>{saved ? "★" : "☆"}</button>
      </div>
      <div className="evbody">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "nowrap", alignItems: "flex-start" }}>
          <h3 style={{ margin: 0 }}>{e.name}</h3>
          <span className="evmatch" title="How well it fits you">{match}%</span>
        </div>
        <div className="small muted">
          {e.format === "online" ? "💻 Online" : `📍 ${[e.venue, e.city].filter(Boolean).join(", ") || "Address after sign-up"}`}
          {" · "}{priceOf(e)}{e.guests > 0 ? ` · ${e.guests} going` : ""}{e.sold_out ? " · Sold out" : ""}
        </div>
        {!!e.reasons?.length && (
          <div className="links">{e.reasons.map((r) => (
            <button key={r.text} className={`pill link why-${r.kind}`} onClick={() => r.kind !== "type" && onReason(r.text)} title="Why this fits you">{r.icon} {r.text}</button>
          ))}</div>
        )}
        {e.text && (<>
          <p className={`small evtext${open ? " open" : ""}`}>{e.text}</p>
          {e.text.length > 160 && <button className="linkish small" onClick={() => setOpen(!open)}>{open ? "Less" : "More"}</button>}
        </>)}
        <div className="row" style={{ marginTop: 10 }}>
          {e.url && <button className="small" disabled={joining} title="Meet the people going, on the People map"
            onClick={async () => { setJoining(true); setErr(""); try { await joinLuma(e.url!, nav); } catch (x: any) { setErr(x.message); setJoining(false); } }}>
            {joining ? "Opening…" : "Join in app"}</button>}
          {e.url && <a className="btn ghost small" href={e.url} target="_blank" rel="noreferrer">Luma ↗</a>}
          <button className="ghost small" onClick={() => downloadIcs(e)}>📅 Calendar</button>
        </div>
        {err && <p className="error small" style={{ margin: "6px 0 0" }}>{err}</p>}
      </div>
    </div>
  );
}
