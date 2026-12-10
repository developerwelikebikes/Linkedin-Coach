import { useEffect, useMemo, useRef, useState } from "react";
import { api, copy, currentEvent, Link, Match, Participant, Role, ROLE_COLOR, ROLE_LABEL } from "../api";
import { NeedEvent } from "./Coach";

// The people map. Two views of the same people:
//  - Radar: you in the middle, your best 5 close, everyone else further out.
//  - Topics: what connects you (🚲 E-bikes, 🏢 a company, 🎓 a school…) sits between you and the people.
// Pan with drag, zoom with pinch / Ctrl+scroll / buttons. Tap once to preview, twice to open the card.

const VB = 640, C = VB / 2;
const ROLES: Role[] = ["hiring", "seeking", "networking"];
type View = "radar" | "topics";
type Pos = { x: number; y: number };
type Topic = { key: string; icon: string; label: string; ids: string[] };
type Cam = { k: number; x: number; y: number };

const topicKey = (l: Link) => `${l.kind}:${l.label.toLowerCase().replace(/[^a-z0-9äöüß]/g, "").replace(/(?<=[a-z]{3})s$/, "")}`;
const firstName = (n: string | null | undefined) => (n ?? "Guest").replace(/\(.*?\)/g, "").trim().split(/\s+/)[0] || "Guest";
const initials = (n: string | null | undefined) =>
  (n ?? "?").replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
const isNew = (p: Participant) => !!p.joined_at && Date.now() - Date.parse(p.joined_at) < 90_000;

export default function MapPage() {
  const ev = currentEvent();
  const [people, setPeople] = useState<Participant[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [busy, setBusy] = useState(false);
  const [coach, setCoach] = useState("");
  const [open, setOpen] = useState<string | null>(null);     // full card (sheet)
  const [selected, setSelected] = useState<string | null>(null); // preview on the map
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState<View>("radar");
  const [topic, setTopic] = useState<string | null>(null);
  const [roles, setRoles] = useState<Set<Role>>(new Set(ROLES));
  const [query, setQuery] = useState("");
  const [badPhoto, setBadPhoto] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const tried = useRef(false);

  const load = () => ev && api(`/events/${ev.id}/participants`).then((r) => { setPeople(r.participants); setMe(r.me); });

  // live list of people: poll every 3 s so new people (the jury scanning the QR) appear
  useEffect(() => {
    if (!ev) return;
    api(`/me?eventId=${ev.id}`).catch((e) => setError(e.message));
    api(`/matches?eventId=${ev.id}`).then((r) => setMatches(r.matches)).catch(() => {});
    let stop = false;
    const tick = () => api(`/events/${ev.id}/participants`).then((r) => { if (!stop) { setPeople(r.participants); setMe(r.me); } }).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  // first visit: find the best 5 as soon as there is someone else
  useEffect(() => {
    if (!tried.current && me && people.length > 1 && matches.length === 0) { tried.current = true; findMatches(); }
  }, [me, people.length, matches.length]);

  async function findMatches() {
    if (!ev) return;
    setBusy(true); setError("");
    try { const r = await api("/match-people", { body: { eventId: ev.id } }); setMatches(r.matches); setCoach(r.coach); load(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  const others = useMemo(() => people.filter((p) => p.id !== me), [people, me]);
  const meP = people.find((p) => p.id === me);
  const matchOf = useMemo(() => new Map(matches.map((m) => [m.to_id, m])), [matches]);

  // everything people share with me, most common first
  const topics = useMemo(() => {
    const all = new Map<string, Topic>();
    for (const p of others) for (const l of p.links ?? []) {
      if (l.kind === "goal") continue;
      const k = topicKey(l);
      if (!all.has(k)) all.set(k, { key: k, icon: l.icon, label: l.label, ids: [] });
      all.get(k)!.ids.push(p.id);
    }
    return [...all.values()].sort((a, b) => b.ids.length - a.ids.length);
  }, [others]);
  const shownTopics = topics.slice(0, 8);

  // ---------- layout ----------
  const target = useMemo(() => {
    const pos: Record<string, Pos> = {};
    if (me) pos[me] = { x: C, y: C };
    const best = matches.filter((m) => others.some((p) => p.id === m.to_id));
    const bestIds = new Set(best.map((m) => m.to_id));
    const rest = others.filter((p) => !bestIds.has(p.id)).sort((a, b) => (b.links?.length ?? 0) - (a.links?.length ?? 0));

    if (view === "topics" && shownTopics.length) {
      const T = shownTopics.length;
      const angle = new Map<string, number>();
      shownTopics.forEach((t, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / T;
        angle.set(t.key, a);
        pos[`t:${t.key}`] = { x: C + 145 * Math.cos(a), y: C + 145 * Math.sin(a) };
      });
      const groups = new Map<string, string[]>(); const none: string[] = [];
      for (const p of [...others].sort((a, b) => (matchOf.get(a.id)?.rank ?? 99) - (matchOf.get(b.id)?.rank ?? 99))) {
        const t = (p.links ?? []).map(topicKey).find((k) => angle.has(k));
        if (t) groups.set(t, [...(groups.get(t) ?? []), p.id]); else none.push(p.id);
      }
      for (const [t, ids] of groups) {
        const k = ids.length, step = Math.min(0.24, ((2 * Math.PI) / T) * 0.85 / Math.max(1, k - 1));
        ids.forEach((id, j) => {
          const a = angle.get(t)! + (j - (k - 1) / 2) * step, d = 232 + (j % 2) * 40;
          pos[id] = { x: C + d * Math.cos(a), y: C + d * Math.sin(a) };
        });
      }
      none.forEach((id, i) => {
        const a = -Math.PI / 2 + Math.PI / T + (i * 2 * Math.PI) / Math.max(10, none.length);
        pos[id] = { x: C + 296 * Math.cos(a), y: C + 296 * Math.sin(a) };
      });
      return pos;
    }

    best.forEach((m, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(5, best.length);
      const d = 112 + (m.rank - 1) * 14; // rank 1 closest
      pos[m.to_id] = { x: C + d * Math.cos(a), y: C + d * Math.sin(a) };
    });
    rest.forEach((p, i) => {
      const a = -Math.PI / 2 + 0.31 + (i * 2 * Math.PI) / Math.max(10, rest.length);
      const d = 272 - Math.min(p.links?.length ?? 0, 4) * 14 - (rest.length > 16 ? (i % 2) * 26 : 0);
      pos[p.id] = { x: C + d * Math.cos(a), y: C + d * Math.sin(a) };
    });
    return pos;
  }, [JSON.stringify([view, me, others.map((p) => [p.id, p.links?.length]), matches.map((m) => [m.to_id, m.rank]), shownTopics.map((t) => t.key)])]);
  const at = useTween(target);

  // ---------- who is lit up ----------
  const q = query.trim().toLowerCase();
  const topicIds = topic ? new Set(topics.find((t) => t.key === topic)?.ids ?? []) : null;
  const passes = (p: Participant) => roles.has(p.role) && (!topicIds || topicIds.has(p.id)) && (!q || (p.display_name ?? "").toLowerCase().includes(q));
  const focus = hover ?? selected;
  const focusTopics = new Set((others.find((p) => p.id === focus)?.links ?? []).map(topicKey));
  const nodeOpacity = (p: Participant) => {
    if (!passes(p)) return 0.13;
    if (focus && focus !== p.id && !(focus.startsWith("t:") && (p.links ?? []).some((l) => `t:${topicKey(l)}` === focus))) return 0.45;
    return 1;
  };
  const metCount = matches.filter((m) => m.met).length;

  // ---------- camera: pan, pinch, zoom ----------
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<Cam>({ k: 1, x: 0, y: 0 });
  const camRef = useRef(cam); camRef.current = cam;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; pinch?: number }>({ moved: false });
  const toSvg = (cx: number, cy: number) => {
    const s = svgRef.current!, r = s.getBoundingClientRect();
    return { x: ((cx - r.left) / r.width) * VB, y: ((cy - r.top) / r.height) * VB };
  };
  const zoomAt = (factor: number, p: Pos = { x: C, y: C }) => setCam((c) => {
    const k = Math.min(4, Math.max(0.6, c.k * factor)), f = k / c.k;
    return { k, x: p.x - (p.x - c.x) * f, y: p.y - (p.y - c.y) * f };
  });
  const focusOn = (id: string) => {
    const p = at[id]; if (!p) return;
    const k = Math.max(camRef.current.k, 1.8);
    setCam({ k, x: C - p.x * k, y: C - p.y * k });
  };
  useEffect(() => {
    const s = svgRef.current; if (!s) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || document.fullscreenElement)) return; // let the page scroll
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0022), toSvg(e.clientX, e.clientY));
    };
    s.addEventListener("wheel", wheel, { passive: false });
    return () => s.removeEventListener("wheel", wheel);
  }, [ev?.id]);
  const onDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) gesture.current = { moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId); if (!prev) return;
    const pts = pointers.current;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a2, b2] = [...pts.values()];
      const after = Math.hypot(a2.x - b2.x, a2.y - b2.y);
      if (before > 0) zoomAt(after / before, toSvg((a2.x + b2.x) / 2, (a2.y + b2.y) / 2));
      gesture.current.moved = true;
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    if (!gesture.current.moved && Math.hypot(dx, dy) < 4) return;
    if (!gesture.current.moved) (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    gesture.current.moved = true;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = svgRef.current!.getBoundingClientRect();
    setCam((c) => ({ ...c, x: c.x + (dx / r.width) * VB, y: c.y + (dy / r.height) * VB }));
  };
  const onUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); };
  const tap = (fn: () => void) => () => { if (!gesture.current.moved) fn(); };
  const pick = (id: string) => tap(() => { if (selected === id) setOpen(id); else setSelected(id); });

  const [full, setFull] = useState(false);
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : wrapRef.current?.requestFullscreen?.());

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "+" || e.key === "=") zoomAt(1.25);
    else if (e.key === "-") zoomAt(0.8);
    else if (e.key === "0") setCam({ k: 1, x: 0, y: 0 });
    else if (e.key === "Escape") { setSelected(null); setTopic(null); }
  };

  if (!ev) return <NeedEvent />;
  const openMatch = matches.find((m) => m.to_id === open);
  const openPerson = people.find((p) => p.id === open);
  const sel = others.find((p) => p.id === selected);
  const selMatch = sel && matchOf.get(sel.id);
  const failPhoto = (id: string) => setBadPhoto((s) => new Set(s).add(id));
  const showName = (p: Participant) => matchOf.has(p.id) || cam.k >= 1.35 || others.length <= 16 || focus === p.id || (!!q && passes(p));
  const tip = hover && !hover.startsWith("t:") && at[hover] ? others.find((p) => p.id === hover) : null;

  return (
    <div>
      <h1>People at {ev.name}</h1>
      <p className="lead">The lines show what connects you. Tap someone to see why, tap again for their card.</p>

      <div className="maptools">
        <div className="seg" role="tablist" aria-label="Map view">
          <button className={view === "radar" ? "on" : ""} onClick={() => setView("radar")}>◎ Radar</button>
          <button className={view === "topics" ? "on" : ""} onClick={() => setView("topics")}>🧩 What connects us</button>
        </div>
        <input className="search" type="search" placeholder="Find a person…" value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { const f = others.find(passes); if (f) { setSelected(f.id); focusOn(f.id); } } }} />
        <SelfieButton eventId={ev.id} photo={meP?.photo && !badPhoto.has(meP.id) ? meP.photo : null} onDone={() => { setBadPhoto((s) => { const n = new Set(s); if (me) n.delete(me); return n; }); load(); }} />
      </div>

      {topics.length > 0 && (
        <div className="topicbar" aria-label="Filter by what you share">
          {topics.slice(0, 12).map((t) => (
            <button key={t.key} className={`chip${topic === t.key ? " on" : ""}`} onClick={() => setTopic(topic === t.key ? null : t.key)}
              onMouseEnter={() => setHover(`t:${t.key}`)} onMouseLeave={() => setHover(null)}>
              {t.icon} {t.label} <b>{t.ids.length}</b>
            </button>
          ))}
        </div>
      )}

      <div ref={wrapRef} className={`mapwrap${full ? " full" : ""}`} tabIndex={0} onKeyDown={onKey}>
        <svg ref={svgRef} className="radar map" viewBox={`0 0 ${VB} ${VB}`} role="img" aria-label="People map"
          style={{ touchAction: cam.k > 1.05 || full ? "none" : "pan-y" }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onUp}
          onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).classList.contains("bg")) tap(() => setSelected(null))(); }}>
          <defs>
            <clipPath id="face" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5" /></clipPath>
            {ROLES.map((r) => (
              <radialGradient key={r} id={`g-${r}`} cx="35%" cy="30%" r="80%">
                <stop offset="0" stopColor="#fff" stopOpacity=".35" /><stop offset=".55" stopColor={ROLE_COLOR[r]} /><stop offset="1" stopColor={ROLE_COLOR[r]} />
              </radialGradient>
            ))}
            <radialGradient id="glow"><stop offset="0" stopColor="#0a66c2" stopOpacity=".16" /><stop offset="1" stopColor="#0a66c2" stopOpacity="0" /></radialGradient>
          </defs>
          <rect className="bg" x={-VB} y={-VB} width={VB * 3} height={VB * 3} fill="transparent" />
          <g transform={`translate(${cam.x} ${cam.y}) scale(${cam.k})`}>
            <circle className="bg" cx={C} cy={C} r={300} fill="url(#glow)" />
            {view === "radar" ? (<>
              <circle cx={C} cy={C} r={175} fill="#f6f7f9" />
              <circle cx={C} cy={C} r={175} fill="none" stroke="#e5e7eb" />
              <circle cx={C} cy={C} r={265} fill="none" stroke="#e5e7eb" strokeDasharray="4 7" />
              <text x={C} y={C - 180} textAnchor="middle" fontSize="11" fill="#9ca3af" letterSpacing="1.5">YOUR BEST 5</text>
            </>) : (
              <circle cx={C} cy={C} r={145} fill="none" stroke="#e5e7eb" strokeDasharray="2 6" />
            )}

            {/* lines */}
            {view === "radar" && others.map((p) => {
              const a = at[p.id], m = matchOf.get(p.id), links = p.links ?? [];
              if (!a || (!m && !links.length)) return null;
              const lit = focus === p.id || (topicIds?.has(p.id) ?? false) || (focus?.startsWith("t:") && links.some((l) => `t:${topicKey(l)}` === focus));
              // icon just outside "You", so it never sits on the person's name
              const t = 60 / Math.max(60, Math.hypot(a.x - C, a.y - C)), mx = C + (a.x - C) * t, my = C + (a.y - C) * t;
              return (
                <g key={`l-${p.id}`} onClick={pick(p.id)} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }} opacity={passes(p) ? 1 : 0.15}>
                  <title>{links.map((l) => l.detail).join(" · ") || "Suggested by the coach"}</title>
                  <line x1={C} y1={C} x2={a.x} y2={a.y} stroke="transparent" strokeWidth={14} />
                  <line className={lit ? "flow" : undefined} x1={C} y1={C} x2={a.x} y2={a.y} stroke={ROLE_COLOR[p.role]}
                    strokeOpacity={lit ? 0.85 : m ? 0.4 : 0.13} strokeLinecap="round"
                    strokeWidth={(m ? 1.6 : 1) + Math.min(links.length, 5) * (m ? 0.9 : 0.35) + (lit ? 1.2 : 0)}
                    strokeDasharray={lit ? "6 6" : links.length ? undefined : "3 5"} />
                  {(m || lit) && links[0] && (
                    <g transform={`translate(${mx} ${my})`}>
                      <circle r={13} fill="#fff" stroke={ROLE_COLOR[p.role]} strokeOpacity={0.6} />
                      <text y={5} textAnchor="middle" fontSize="13">{links[0].icon}</text>
                      {links.length > 1 && (<><circle cx={11} cy={-10} r={7.5} fill="#111827" /><text x={11} y={-6.8} textAnchor="middle" fontSize="9" fill="#fff" fontWeight="700">{links.length}</text></>)}
                    </g>
                  )}
                </g>
              );
            })}
            {view === "topics" && shownTopics.map((t) => {
              const tp = at[`t:${t.key}`]; if (!tp) return null;
              const lit = topic === t.key || focus === `t:${t.key}` || focusTopics.has(t.key);
              return (
                <g key={`tl-${t.key}`} opacity={topic && topic !== t.key ? 0.2 : 1}>
                  <line x1={C} y1={C} x2={tp.x} y2={tp.y} stroke="#111827" strokeOpacity={lit ? 0.5 : 0.15} strokeWidth={1 + t.ids.length * 0.9} strokeLinecap="round" />
                  {t.ids.map((id) => {
                    const a = at[id], p = others.find((x) => x.id === id); if (!a || !p) return null;
                    const on = lit || focus === id;
                    return <path key={id} className={on ? "flow" : undefined} d={`M${tp.x},${tp.y} Q${(tp.x + a.x) / 2 + (C - a.x) * 0.08},${(tp.y + a.y) / 2 + (C - a.y) * 0.08} ${a.x},${a.y}`}
                      fill="none" stroke={ROLE_COLOR[p.role]} strokeOpacity={on ? 0.8 : passes(p) ? 0.28 : 0.06} strokeWidth={on ? 2.4 : 1.4} strokeDasharray={on ? "6 6" : undefined} />;
                  })}
                </g>
              );
            })}

            {/* topic bubbles */}
            {view === "topics" && shownTopics.map((t) => {
              const tp = at[`t:${t.key}`]; if (!tp) return null;
              const on = topic === t.key, r = 21 + Math.min(t.ids.length, 6) * 2;
              return (
                <g key={`t-${t.key}`} transform={`translate(${tp.x} ${tp.y})`} style={{ cursor: "pointer" }}
                  onClick={tap(() => setTopic(on ? null : t.key))} onMouseEnter={() => setHover(`t:${t.key}`)} onMouseLeave={() => setHover(null)}
                  opacity={topic && !on ? 0.35 : 1}>
                  <title>{`${t.label}: ${t.ids.length} ${t.ids.length === 1 ? "person" : "people"}`}</title>
                  <circle r={r} fill={on ? "#111827" : "#fff"} stroke="#111827" strokeOpacity={0.25} strokeWidth={1.5} className="bubble" />
                  <text y={-2} textAnchor="middle" fontSize="18">{t.icon}</text>
                  <text y={13} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={on ? "#fff" : "#374151"}>{t.label.length > 13 ? t.label.slice(0, 12) + "…" : t.label}</text>
                  <circle cx={r * 0.72} cy={-r * 0.72} r={8} fill={on ? "#fff" : "#111827"} />
                  <text x={r * 0.72} y={-r * 0.72 + 3.5} textAnchor="middle" fontSize="10" fontWeight="700" fill={on ? "#111827" : "#fff"}>{t.ids.length}</text>
                </g>
              );
            })}

            {/* people */}
            {others.map((p) => {
              const a = at[p.id]; if (!a) return null;
              const m = matchOf.get(p.id);
              const r = m ? 23 : others.length > 24 ? 13 : 16;
              const isSel = selected === p.id;
              return (
                <g key={p.id} transform={`translate(${a.x} ${a.y})`} className="person" opacity={nodeOpacity(p)}
                  onClick={passes(p) ? pick(p.id) : undefined} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)}
                  style={{ cursor: passes(p) ? "pointer" : "default" }}>
                  {isNew(p) && <circle r={r + 6} fill="none" stroke={ROLE_COLOR[p.role]} strokeWidth={3} className="pulse" />}
                  {isSel && <circle r={r + 7} fill="none" stroke="#111827" strokeWidth={2.5} strokeDasharray="5 4" className="spin" />}
                  <g className="face-g">
                    <circle r={r + 3} fill={ROLE_COLOR[p.role]} />
                    <Face p={p} r={r} bad={badPhoto.has(p.id)} onBad={() => failPhoto(p.id)} />
                  </g>
                  {m && <g transform={`translate(${-r * 0.78} ${-r * 0.78})`}><circle r={9} fill="#111827" stroke="#fff" strokeWidth={2} /><text y={3.8} textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">{m.rank}</text></g>}
                  {m?.met && <g transform={`translate(${r * 0.78} ${-r * 0.78})`}><circle r={9} fill="#1f9d55" stroke="#fff" strokeWidth={2} /><text y={3.8} textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">✓</text></g>}
                  {p.job_ad && <g transform={`translate(${r * 0.78} ${r * 0.78})`}><circle r={8.5} fill="#fff" stroke={ROLE_COLOR.hiring} strokeWidth={1.5} /><text y={3.6} textAnchor="middle" fontSize="9.5">💼</text></g>}
                  {showName(p) && <text className="name" y={r + 16} textAnchor="middle" fontSize={m ? 12.5 : 11} fontWeight={m ? 700 : 500} fill="#374151">{firstName(p.display_name)}</text>}
                </g>
              );
            })}

            {/* me */}
            <g transform={`translate(${C} ${C})`}>
              <circle r={36} fill="#111827" opacity={0.08} className="breathe" />
              <circle r={29} fill="#111827" />
              {meP?.photo && !badPhoto.has(meP.id)
                ? <image href={meP.photo} x={-26} y={-26} width={52} height={52} clipPath="url(#face)" preserveAspectRatio="xMidYMid slice" onError={() => failPhoto(meP.id)} />
                : <text y={5} textAnchor="middle" fill="#fff" fontSize="14" fontWeight="700">You</text>}
              {meP?.photo && !badPhoto.has(meP.id) && <><rect x={-17} y={22} width={34} height={15} rx={7.5} fill="#111827" /><text y={33} textAnchor="middle" fill="#fff" fontSize="10" fontWeight="700">You</text></>}
            </g>
          </g>
        </svg>

        {tip && (() => {
          const a = at[tip.id];
          const left = ((a.x * cam.k + cam.x) / VB) * 100, top = ((a.y * cam.k + cam.y) / VB) * 100;
          return (
            <div className="tip" style={{ left: `${left}%`, top: `${top}%` }}>
              <b>{tip.display_name ?? "Guest"}</b>{tip.who && <div className="muted">{tip.who}</div>}
              {!!tip.links?.length && <div>{tip.links.slice(0, 3).map((l) => <span key={l.label}>{l.icon} {l.label} </span>)}</div>}
            </div>
          );
        })()}

        <div className="zoomctl">
          <button onClick={() => zoomAt(1.3)} aria-label="Zoom in">+</button>
          <button onClick={() => zoomAt(1 / 1.3)} aria-label="Zoom out">−</button>
          <button onClick={() => setCam({ k: 1, x: 0, y: 0 })} aria-label="Reset view" title="Reset (0)">⟲</button>
          <button onClick={toggleFull} aria-label="Full screen" title="Full screen">{full ? "✕" : "⛶"}</button>
        </div>

        <div className="maplegend">
          {ROLES.map((r) => (
            <button key={r} className={roles.has(r) ? "on" : ""} aria-pressed={roles.has(r)}
              onClick={() => setRoles((s) => { const n = new Set(s); if (n.has(r) && n.size > 1) n.delete(r); else n.add(r); return n; })}>
              <i style={{ background: ROLE_COLOR[r] }} />{{ hiring: "Hiring", seeking: "Looking", networking: "Networking" }[r]}
              <span className="muted"> {others.filter((p) => p.role === r).length}</span>
            </button>
          ))}
        </div>

        {sel && (
          // shown on the other half of the map, so it never covers the person you tapped
          <div className={`peek${at[sel.id] && at[sel.id].y * cam.k + cam.y > VB * 0.5 ? " top" : ""}`} style={{ borderTopColor: ROLE_COLOR[sel.role] }}>
            <div className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
              <FaceImg p={sel} size={48} bad={badPhoto.has(sel.id)} onBad={() => failPhoto(sel.id)} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{sel.display_name ?? "Guest"}</b> <span className="small" style={{ color: ROLE_COLOR[sel.role] }}>· {ROLE_LABEL[sel.role]}</span>
                {selMatch && <span className="pill" style={{ marginLeft: 6 }}>#{selMatch.rank}{selMatch.score != null ? ` · ${selMatch.score}%` : ""}</span>}
                {sel.who && <div className="small muted ellipsis">{sel.who}</div>}
                {sel.job_ad && <div className="small">💼 {sel.job_ad}</div>}
              </div>
              <button className="ghost small x" onClick={() => setSelected(null)} aria-label="Close">✕</button>
            </div>
            {!!sel.links?.length
              ? <div className="links">{sel.links.map((l) => <span key={l.label} className="pill link" title={l.detail}>{l.icon} {l.label}</span>)}</div>
              : <p className="small muted" style={{ margin: "6px 0 0" }}>Nothing in common found yet. A good reason to ask!</p>}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="small" onClick={() => setOpen(sel.id)}>{selMatch ? "Open card" : "Why talk?"}</button>
              {selMatch && <button className={`small ${selMatch.met ? "" : "ghost"}`} style={selMatch.met ? { background: "var(--green)" } : undefined}
                onClick={async () => { const r = await api(`/matches/${selMatch.id}`, { method: "PATCH", body: { met: !selMatch.met } }); setMatches((all) => all.map((x) => (x.id === selMatch.id ? { ...x, met: r.match.met } : x))); }}>
                {selMatch.met ? "✓ We met" : "We met"}</button>}
              <button className="ghost small" onClick={() => focusOn(sel.id)}>🔍 Zoom</button>
            </div>
          </div>
        )}
      </div>

      <div className="mapstats">
        <span><b>{people.length}</b> here</span>
        {matches.length > 0 && <span className="metbar" title="People from your best 5 you met">
          <span>Met <b>{metCount}</b>/{matches.length}</span>
          <i><em style={{ width: `${(100 * metCount) / Math.max(1, matches.length)}%` }} /></i>
        </span>}
        {topics[0] && <span>Most shared: <b>{topics[0].icon} {topics[0].label}</b> ({topics[0].ids.length})</span>}
        <span className="muted small hide-touch">Drag to move · Ctrl+scroll to zoom</span>
      </div>

      {error && <p className="error">{error}</p>}
      <div className="row" style={{ justifyContent: "center" }}>
        <button onClick={findMatches} disabled={busy || people.length < 2}>{busy ? "Finding your best 5…" : matches.length ? "Refresh my best 5" : "Find my best 5"}</button>
        {coach === "offline" && <span className="tag">Offline coach (simple rules)</span>}
      </div>

      {matches.length > 0 && (<>
        <h2>Your best 5</h2>
        {matches.map((m) => {
          const p = others.find((x) => x.id === m.to_id) ?? (m.to as Participant | undefined);
          return (
            <div key={m.id} className={`card best${hover === m.to_id ? " lit" : ""}`} onClick={() => setOpen(m.to_id)}
              onMouseEnter={() => setHover(m.to_id)} onMouseLeave={() => setHover(null)}
              style={{ cursor: "pointer", borderLeft: `6px solid ${m.to ? ROLE_COLOR[m.to.role] : "#ccc"}` }}>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                {p && <FaceImg p={p} size={44} bad={badPhoto.has(p.id)} onBad={() => failPhoto(p.id)} />}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <b>{m.rank}. {m.to?.display_name ?? "Guest"} {m.met && <span className="ok">✓</span>}</b>{m.score != null && <span className="pill">{m.score}% fit</span>}
                  </div>
                  <div className="small muted">{m.card.who}{m.card.company ? ` · ${m.card.company}` : ""}</div>
                </div>
              </div>
              {!!m.links?.length && <div className="links">{m.links.map((l) => <span key={l.label} className="pill link" title={l.detail}>{l.icon} {l.label}</span>)}</div>}
            </div>
          );
        })}
      </>)}

      {open && openPerson && (
        <div className="overlay" onClick={() => setOpen(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {openMatch
              ? <PersonCard match={openMatch} person={openPerson} mePhoto={meP?.photo ?? null} onChange={(m) => setMatches((all) => all.map((x) => (x.id === m.id ? { ...x, met: m.met } : x)))} />
              : <OtherCard p={openPerson} mePhoto={meP?.photo ?? null} busy={busy} onRefresh={() => { setOpen(null); findMatches(); }} />}
            <button className="ghost" style={{ marginTop: 12, width: "100%" }} onClick={() => setOpen(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Smoothly move every node from where it is to where the layout wants it.
function useTween(target: Record<string, Pos>, ms = 700) {
  const [cur, setCur] = useState(target);
  const curRef = useRef(target);
  useEffect(() => {
    const from = curRef.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      const next: Record<string, Pos> = {};
      for (const id in target) {
        const a = from[id] ?? { x: C, y: C }, b = target[id]; // new people fly out from you
        next[id] = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
      }
      curRef.current = next; setCur(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return cur;
}

/** Photo inside the SVG (clipped to a circle), or initials on the role colour. */
function Face({ p, r, bad, onBad }: { p: Participant; r: number; bad: boolean; onBad: () => void }) {
  if (p.photo && !bad) return <image href={p.photo} x={-r} y={-r} width={r * 2} height={r * 2} clipPath="url(#face)" preserveAspectRatio="xMidYMid slice" onError={onBad} />;
  return (<>
    <circle r={r} fill={`url(#g-${p.role})`} />
    <text y={r * 0.36} textAnchor="middle" fill="#fff" fontSize={r * 0.82} fontWeight="700">{initials(p.display_name)}</text>
  </>);
}

/** Same, as HTML for lists and cards. */
function FaceImg({ p, size, bad, onBad }: { p: Participant; size: number; bad?: boolean; onBad?: () => void }) {
  const [own, setOwn] = useState(false);
  if (p.photo && !bad && !own) return <img className="face" src={p.photo} width={size} height={size} alt="" onError={() => { setOwn(true); onBad?.(); }} style={{ borderColor: ROLE_COLOR[p.role] }} />;
  return <span className="face" style={{ width: size, height: size, fontSize: size * 0.38, background: ROLE_COLOR[p.role], borderColor: ROLE_COLOR[p.role] }}>{initials(p.display_name)}</span>;
}

/** Take or pick a photo, crop it square, shrink it to 240 px, upload. */
function SelfieButton({ eventId, photo, onDone }: { eventId: string; photo: string | null; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function pickFile(f: File | undefined) {
    if (!f) return;
    setBusy(true); setErr("");
    try {
      const img = await createImageBitmap(f);
      const s = Math.min(img.width, img.height), out = 240;
      const c = document.createElement("canvas"); c.width = c.height = out;
      c.getContext("2d")!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, out, out);
      await api("/me/photo", { body: { eventId, dataUrl: c.toDataURL("image/jpeg", 0.82) } });
      onDone();
    } catch (e: any) { setErr(e.message ?? "Could not use this photo"); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return (
    <>
      <button className="ghost small" disabled={busy} onClick={() => input.current?.click()} title="Only people at this event see it. Deleted with your data.">
        {busy ? "Uploading…" : photo ? "📸 Change my photo" : "📸 Add my photo"}
      </button>
      <input ref={input} type="file" accept="image/*" capture="user" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
      {err && <span className="error small">{err}</span>}
    </>
  );
}

function OtherCard({ p, mePhoto, busy, onRefresh }: { p: Participant; mePhoto: string | null; busy: boolean; onRefresh: () => void }) {
  return (
    <div>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <FaceImg p={p} size={64} />
        <div>
          <h2 style={{ margin: 0 }}>{p.display_name ?? "Guest"}</h2>
          <span className="pill" style={{ color: ROLE_COLOR[p.role] }}>{ROLE_LABEL[p.role]}</span>
        </div>
      </div>
      {p.who && <p style={{ margin: "10px 0 0" }}>{p.who}</p>}
      {p.job_ad && <p style={{ margin: "6px 0 0" }}>💼 Hiring: <b>{p.job_ad}</b></p>}
      {!!p.links?.length && (<><h3 style={{ marginTop: 14 }}>What connects you</h3><Bridge links={p.links} p={p} mePhoto={mePhoto} /></>)}
      <p className="muted small">Not in your best 5 right now.</p>
      <div className="row">
        <button className="ghost" disabled={busy} onClick={onRefresh}>Refresh my best 5</button>
        {p.linkedin_url && <a className="btn ghost" href={p.linkedin_url} target="_blank" rel="noreferrer">Open LinkedIn</a>}
      </div>
    </div>
  );
}

function PersonCard({ match, person, mePhoto, onChange }: { match: Match; person: Participant; mePhoto: string | null; onChange: (m: Match) => void }) {
  const c = match.card ?? {};
  const [copied, setCopied] = useState(false);
  const [opened, setOpened] = useState(false);
  async function toggleMet() {
    const r = await api(`/matches/${match.id}`, { method: "PATCH", body: { met: !match.met } });
    onChange(r.match);
  }
  const role = match.to?.role;
  const links = match.links?.length ? match.links : person.links ?? [];
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <FaceImg p={person} size={64} />
          <h2 style={{ margin: 0 }}>{match.to?.display_name ?? "Guest"}</h2>
        </div>
        {role && <span className="pill" style={{ color: "#fff", background: ROLE_COLOR[role], borderColor: ROLE_COLOR[role] }}>{ROLE_LABEL[role]}</span>}
      </div>
      <p style={{ margin: "6px 0" }}>{c.who}</p>
      {c.company && <p className="muted" style={{ margin: 0 }}>{c.company}</p>}
      {links.length ? (<><h3 style={{ marginTop: 14 }}>What connects you</h3><Bridge links={links} p={person} mePhoto={mePhoto} /></>)
        : !!c.in_common?.length && (<><h3 style={{ marginTop: 14 }}>What you have in common</h3><ul style={{ margin: 0 }}>{c.in_common.map((x) => <li key={x}>{x}</li>)}</ul></>)}
      {!!c.top_interests?.length && (<><h3 style={{ marginTop: 14 }}>Top interests</h3><div>{c.top_interests.slice(0, 3).map((i) => <span key={i} className="pill">{i}</span>)}</div></>)}
      {c.looking_for && (<><h3 style={{ marginTop: 14 }}>Looking for</h3><p style={{ margin: 0 }}>{c.looking_for}</p></>)}
      {c.job_ad && (<><h3 style={{ marginTop: 14 }}>Job ad</h3><p style={{ margin: 0 }}>{c.job_ad}</p></>)}
      {!!c.openers?.length && (<><h3 style={{ marginTop: 14 }}>How to start the talk</h3><ol style={{ margin: 0 }}>{c.openers.map((x) => <li key={x}>{x}</li>)}</ol></>)}
      {c.linkedin_note && (<><h3 style={{ marginTop: 14 }}>LinkedIn note</h3><pre className="post">{c.linkedin_note}</pre></>)}
      <div className="row" style={{ marginTop: 14 }}>
        {c.linkedin_note && <button onClick={async () => { await copy(c.linkedin_note!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied ✓" : "Copy LinkedIn note"}</button>}
        {/* LinkedIn has no way to pre-fill its message box from outside, so copy the note
            in the same click (before the new tab takes focus) and tell the user to paste. */}
        {match.to?.linkedin_url && <a className="btn ghost" href={match.to.linkedin_url} target="_blank" rel="noreferrer"
          onClick={() => { if (c.linkedin_note) { copy(c.linkedin_note); setOpened(true); } }}>{c.linkedin_note ? "Open LinkedIn + copy note" : "Open LinkedIn"}</a>}
        <button className={match.met ? "" : "ghost"} style={match.met ? { background: "var(--green)" } : undefined} onClick={toggleMet}>{match.met ? "✓ We met" : "We met"}</button>
      </div>
      {opened && <p className="small muted" style={{ marginBottom: 0 }}>Note copied. On LinkedIn press <b>Message</b> (or <b>Connect → Add a note</b>) and paste with Ctrl+V.</p>}
    </div>
  );
}

// You ↔ Them: one curved line per shared thing, each running through a chip
function Bridge({ links, p, mePhoto }: { links: Link[]; p: Participant; mePhoto: string | null }) {
  const W = 340, row = 38, H = Math.max(72, links.length * row + 10), mid = H / 2;
  const color = ROLE_COLOR[p.role];
  const cut = (s: string) => (s.length > 17 ? s.slice(0, 16) + "…" : s);
  const node = (x: number, photo: string | null | undefined, fill: string, label: string) => (
    <g transform={`translate(${x} ${mid})`}>
      <circle r={24} fill={fill} />
      {photo ? <image href={photo} x={-21} y={-21} width={42} height={42} clipPath="url(#bface)" preserveAspectRatio="xMidYMid slice" />
        : <text y={4.5} textAnchor="middle" fill="#fff" fontSize="12" fontWeight="700">{label}</text>}
    </g>
  );
  return (
    <div>
      <svg className="bridge" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`What connects you and ${p.display_name ?? "this person"}`}>
        <defs><clipPath id="bface" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5" /></clipPath></defs>
        {links.map((l, i) => {
          const y = 5 + i * row + row / 2;
          return (
            <g key={l.label} className="bridge-row" style={{ animationDelay: `${i * 90}ms` }}>
              <title>{l.detail}</title>
              <path d={`M56,${mid} C80,${mid} 76,${y} 100,${y}`} fill="none" stroke={color} strokeOpacity={0.5} strokeWidth={2} />
              <path d={`M240,${y} C264,${y} 260,${mid} 284,${mid}`} fill="none" stroke={color} strokeOpacity={0.5} strokeWidth={2} />
              <rect x={100} y={y - 14} width={140} height={28} rx={14} fill="#fff" stroke={color} strokeOpacity={0.6} />
              <text x={170} y={y + 4.5} textAnchor="middle" fontSize="12.5" fill="#111827">{l.icon} {cut(l.label)}</text>
            </g>
          );
        })}
        {node(32, mePhoto, "#111827", "You")}
        {node(308, p.photo, color, initials(p.display_name))}
      </svg>
      <ul className="small muted" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{links.map((l) => <li key={l.label}>{l.detail}</li>)}</ul>
    </div>
  );
}
