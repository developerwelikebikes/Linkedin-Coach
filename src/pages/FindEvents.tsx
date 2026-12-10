import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

// Find an event and join it: events that already have people here, then public Luma
// events in your city. Paste a Luma link to join any public Luma event.
type Result = {
  kind: "room" | "luma"; code?: string; url: string | null; name: string; start: string | null; end: string | null;
  venue: string | null; city: string | null; cover: string | null; people: number; guests?: number;
};
const keyOf = (r: Result) => r.code ?? r.url ?? r.name;
const CITIES = ["Munich", "Berlin", "Hamburg", "Cologne", "Frankfurt", "Vienna", "Zurich", "London"];

const when = (r: Result) => {
  if (!r.start) return "";
  const s = Date.parse(r.start), e = r.end ? Date.parse(r.end) : s + 4 * 3600e3;
  if (s <= Date.now() && Date.now() < e) return "Now";
  const d = new Date(s);
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

/** Open the app's group for a Luma event (made on first join) and go to its join page. */
export async function joinLuma(url: string, nav: (to: string) => void) {
  const r = await api("/events/from-luma", { body: { url } });
  nav(`/e/${r.event.code}`);
}

export default function FindEvents({ compact = false }: { compact?: boolean }) {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [city, setCity] = useState(() => localStorage.getItem("lc_city") || "Munich");
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);

  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true); setError("");
      try {
        const r = await api(`/find-events?city=${encodeURIComponent(city)}&q=${encodeURIComponent(q.trim())}`);
        if (n === seq.current) { setResults(r.results); if (r.error) setError(r.error); }
      } catch (e: any) { if (n === seq.current) setError(e.message); }
      finally { if (n === seq.current) setBusy(false); }
    }, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [q, city]);

  async function join(r: Result) {
    setError("");
    if (r.kind === "room" && r.code) return nav(`/e/${r.code}`);
    if (!r.url) return;
    setJoining(keyOf(r));
    try { await joinLuma(r.url, nav); }
    catch (e: any) { setError(e.message); }
    finally { setJoining(null); }
  }

  const shown = (results ?? []).slice(0, compact ? 6 : 40);
  return (
    <div>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input type="search" style={{ flex: 1, minWidth: 0 }} placeholder="Search events, e.g. Impact Lab — or paste a Luma link"
          value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search events" />
        <select value={city} onChange={(e) => { setCity(e.target.value); localStorage.setItem("lc_city", e.target.value); }} style={{ width: "auto" }} aria-label="City">
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      {error && <p className="error small">{error}</p>}
      {busy && !results && <p className="muted small">Looking for events{q ? "" : ` in ${city}`}… (the first search in a city takes about 10 s)</p>}
      {results && results.length === 0 && !busy && <p className="muted small">No event found. Try another word, another city, or paste the event's Luma link.</p>}
      <div className="evlist" style={{ display: shown.length ? undefined : "none", opacity: busy ? 0.6 : 1 }}>
        {shown.map((r) => (
          <div key={keyOf(r)} className="evrow findrow">
            <span className="evthumb" style={r.cover ? { backgroundImage: `url(${r.cover})` } : undefined}>{!r.cover && "📅"}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b className="ellipsis" style={{ display: "block" }}>{r.name}</b>
              <span className="small muted">
                {when(r) === "Now" ? <b className="nowtag">● Now</b> : when(r)}{r.venue || r.city ? ` · ${r.venue ?? r.city}` : ""}
              </span>
              <span className="small" style={{ display: "block" }}>
                {r.people > 0 ? <b style={{ color: "var(--green)" }}>👥 {r.people} {r.people === 1 ? "person" : "people"} here</b>
                  : <span className="muted">Be the first here{r.guests ? ` · ${r.guests} going on Luma` : ""}</span>}
              </span>
            </span>
            <span className="row" style={{ flexWrap: "nowrap", gap: 6 }}>
              {r.url && !compact && <a className="btn ghost small" href={r.url} target="_blank" rel="noreferrer" title="Open on Luma">↗</a>}
              <button className="small" disabled={joining === keyOf(r)} onClick={() => join(r)}>{joining === keyOf(r) ? "Opening…" : "Join"}</button>
            </span>
          </div>
        ))}
      </div>
      {compact && (results?.length ?? 0) > shown.length && <p className="small" style={{ margin: "8px 0 0" }}>{(results?.length ?? 0) - shown.length} more: type to narrow down.</p>}
    </div>
  );
}
