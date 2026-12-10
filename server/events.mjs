// "Events for you": real upcoming Luma events in your city, ranked by what YOU want
// to learn (skills to build from the profile check), what you like (skills, interests)
// and what the people at today's event share with you.
//
// Apify actor data_daemon/luma-events-scraper, $0.0015 per event. One fetch per city
// is cached for 6 hours and shared by everyone, so a busy event costs cents, not dollars.
// We keep only event facts, never host or guest personal data.
import { runActor, hasApify } from "./apify.mjs";
import { words, STOP, personText } from "./fallback.mjs";

const ACTOR = "data_daemon~luma-events-scraper";
const TTL = 6 * 3600e3;
const MAX_EVENTS = 80; // ~ $0.12 per city per 6 h at most

// Luma's discover feed names (87 cities). Local spellings map to them.
const ALIASES = { münchen: "Munich", munchen: "Munich", muenchen: "Munich", köln: "Cologne", koln: "Cologne", nürnberg: "Nuremberg",
  nurnberg: "Nuremberg", wien: "Vienna", zürich: "Zurich", zurich: "Zurich", frankfurt: "Frankfurt", "frankfurt am main": "Frankfurt" };
/** "https://lu.ma/abc?x" and "luma.com/abc" -> "abc" (Luma's short id for the event) */
export function lumaSlug(url) {
  const m = String(url ?? "").trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:lu\.ma|luma\.com)\/([A-Za-z0-9_-]+)/i);
  return m ? m[1].toLowerCase() : null;
}

export function cityName(c) {
  const s = String(c ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!/^[\p{L} .'-]{2,40}$/u.test(s)) return null;
  return ALIASES[s.toLowerCase()] ?? s.replace(/\b\p{L}/gu, (x) => x.toUpperCase());
}

// ---------- fetch + cache ----------
const inflight = new Map();

/** Upcoming events (next 30 days) in a city, from the cache when fresh. */
export async function cityEvents(db, save, city) {
  db.event_cache ??= {};
  for (const [k, v] of Object.entries(db.event_cache)) if (Date.now() - Date.parse(v.fetched_at) > 2 * 86400e3) delete db.event_cache[k];
  const hit = db.event_cache[city];
  if (hit && Date.now() - Date.parse(hit.fetched_at) < TTL) return hit;
  if (!hasApify()) return { city, fetched_at: new Date().toISOString(), source: "example", events: exampleEvents(city) };
  if (!inflight.has(city)) {
    inflight.set(city, (async () => {
      try {
        // Two feeds: the city's general feed (meetups of every kind) and the AI / tech / climate
        // feeds around it. With categories set, the actor skips the general feed, hence two runs.
        const base = { cities: [city], daysAhead: 30, includeDetails: true, eventFormat: "any" };
        const [general, topical] = await Promise.all([
          runActor(ACTOR, { ...base, maxEvents: MAX_EVENTS / 2 }, { maxChargeUsd: 0.08, waitSecs: 90 }),
          runActor(ACTOR, { ...base, categories: ["ai", "tech", "climate"], maxEvents: MAX_EVENTS / 2, maxEventsPerSource: 15 }, { maxChargeUsd: 0.08, waitSecs: 90 }),
        ]);
        const byId = new Map([...general, ...topical].map(slim).filter(Boolean).map((e) => [e.id, e]));
        const entry = { city, fetched_at: new Date().toISOString(), source: "luma", events: [...byId.values()] };
        db.event_cache[city] = entry;
        save();
        return entry;
      } finally { inflight.delete(city); }
    })());
  }
  return inflight.get(city);
}

/** Only event facts. No hosts, no guests. */
function slim(e) {
  if (!e?.name || !e?.url || !e?.startAt) return null;
  if (Date.parse(e.endAt ?? e.startAt) + (e.endAt ? 0 : 4 * 3600e3) < Date.now()) return null; // over
  return {
    id: String(e.id ?? e.url), url: e.url, name: String(e.name).slice(0, 160),
    start: e.startAt, end: e.endAt ?? null, tz: e.timezone ?? "Europe/Berlin",
    format: e.format ?? null, venue: e.venue ?? null, city: e.city ?? null,
    free: e.isFree ?? null, price: e.price ?? null, currency: e.currency ?? null,
    sold_out: Boolean(e.soldOut), guests: Number(e.guestCount) || 0,
    categories: (e.categories ?? []).map(String).slice(0, 6),
    cover: e.coverUrl ?? null,
    organiser: e.calendar && !e.calendar.isPersonal ? e.calendar.name ?? null : null,
    text: String(e.description ?? "").slice(0, 1500),
  };
}

// ---------- ranking ----------
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9äöüß+#]+/g, " ").trim();
const stem = (w) => w.replace(/ies\b/g, "y").replace(/(?<=[a-z]{3})s\b/g, "");
const has = (hay, term) => {
  const t = stem(norm(term));
  if (t.length < 2) return false;
  // whole words only: "AI" must not match "trAIning"
  return new RegExp(`(^| )${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`).test(hay);
};

const NETWORKING = /\b(networking|meetup|meet-up|stammtisch|founders?|community|mixer|afterwork|after work)\b/i;
const CAREER = /\b(career|job fair|hiring|recruit|talent|karriere)\b/i;
const LEARNING = /\b(workshop|hands-on|bootcamp|masterclass|training|course|kurs|seminar|hackathon|talk|lecture)\b/i;

function listed(p) {
  const pr = p.profile ?? {};
  const q = p.quiz?.answers ?? {};
  const split = (s) => String(s ?? "").split(/[,;·|/]| and | und /i);
  return [...(pr.skills ?? []), ...(pr.interests ?? []).map((i) => (typeof i === "string" ? i : i?.name)),
    ...split(pr.topSkills), ...split(q.skills), ...split(q.interests)]
    .map((s) => String(s ?? "").trim()).filter((s) => s.length > 1 && s.length <= 30);
}

/**
 * @param {object} me            participant row
 * @param {object[]} events      slim events
 * @param {object} ctx
 * @param {string[]} ctx.toBuild skills to build, from the profile check
 * @param {{label:string,count:number}[]} ctx.crowd topics people at today's event share with me
 */
export function rankEvents(me, events, { toBuild = [], crowd = [] } = {}) {
  const mine = [...new Set(listed(me).map((s) => s.trim()))];
  const textWords = new Set(words(personText(me)).filter((w) => !STOP.has(w) && w.length > 4));
  const out = events.map((e) => {
    const hay = stem(norm(`${e.name} ${e.name} ${e.categories.join(" ")} ${e.text}`));
    const reasons = [];
    let score = 0;
    for (const s of toBuild) if (has(hay, s)) { score += 6; reasons.push({ icon: "🎯", text: `Learn ${s}`, kind: "build" }); }
    for (const s of mine) if (has(hay, s) && !reasons.some((r) => norm(r.text).endsWith(norm(s)))) { score += 3; reasons.push({ icon: "💡", text: s.charAt(0).toUpperCase() + s.slice(1), kind: "interest" }); }
    for (const t of crowd) if (has(hay, t.label) && !reasons.some((r) => r.kind === "build" && norm(r.text).endsWith(norm(t.label)))) {
      score += reasons.some((r) => norm(r.text) === norm(t.label)) ? Math.min(t.count, 4) * 0.25 : 1 + Math.min(t.count, 4) * 0.5;
      reasons.push({ icon: "👥", text: `${t.count} ${t.count === 1 ? "person" : "people"} here like ${t.label}`, kind: "crowd" });
    }
    if (!reasons.length) for (const w of textWords) if (has(hay, w)) { score += 0.5; if (reasons.length < 2) reasons.push({ icon: "💬", text: w, kind: "word" }); }
    const raw = `${e.name} ${e.text}`;
    if (score > 0) {
      if (NETWORKING.test(raw)) { score += 1.5; reasons.push({ icon: "🤝", text: "Networking", kind: "type" }); }
      if (LEARNING.test(raw)) { score += 1; reasons.push({ icon: "🛠️", text: "Hands-on", kind: "type" }); }
      if (me.role === "seeking" && CAREER.test(raw)) { score += 2; reasons.push({ icon: "💼", text: "Career", kind: "type" }); }
      if (me.role === "hiring" && CAREER.test(raw)) { score += 1; reasons.push({ icon: "💼", text: "Meet candidates", kind: "type" }); }
    }
    if (e.sold_out) score -= 2;
    return { ...e, score: Math.round(score * 10) / 10, reasons: reasons.slice(0, 5) };
  });
  const byDate = (a, b) => Date.parse(a.start) - Date.parse(b.start);
  const live = out.filter((e) => Date.parse(e.start) > Date.now() - 3600e3); // the cache is up to 6 h old
  const picked = live.filter((e) => e.score >= 1.5).sort((a, b) => b.score - a.score || byDate(a, b)).slice(0, 12);
  const ids = new Set(picked.map((e) => e.id));
  return { picked, more: live.filter((e) => !ids.has(e.id)).sort(byDate).slice(0, 30).map(({ text, ...e }) => e) };
}

// ---------- no Apify token: clearly marked examples ----------
export function exampleEvents(city) {
  const d = (days, h) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x.toISOString(); };
  const E = (id, name, days, h, cats, text, free = true) => ({ id: `example-${id}`, url: null, name, start: d(days, h), end: d(days, h + 2), tz: "Europe/Berlin",
    format: "in-person", venue: "Example venue", city, free, price: free ? 0 : 15, currency: free ? null : "EUR", sold_out: false, guests: 20 + id * 7,
    categories: cats, cover: null, organiser: "Example", text });
  return [
    E(1, "AI in Retail Meetup (example)", 3, 18, ["AI", "Tech"], "Networking evening about AI automation, ERP and Shopify for shops."),
    E(2, "E-Bike & Mobility Founders Night (example)", 6, 19, ["Tech"], "Founders and teams from e-bikes, bike leasing and sustainable mobility meet."),
    E(3, "Hands-on Workshop: Process Automation (example)", 9, 17, ["Tech"], "Workshop: automate invoices and customer service with AI. Bring a laptop.", false),
    E(4, "Tech Career Evening (example)", 12, 18, ["Tech"], "Career evening: companies hiring in data, product and operations."),
    E(5, "Data & Dashboards Stammtisch (example)", 15, 19, ["Tech"], "Community for data analysts: Python, dashboards, data."),
  ];
}
