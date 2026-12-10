// LinkedIn Coach API. Data lives in data/db.json (never committed).
// Privacy rules: only a person's own profile, only after they agree,
// never scrape other people, all event data deleted 24 h after the event ends.
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { tables, save, uuid, now, cleanup } from "./db.mjs";
import { cleanLinkedInUrl, fetchLinkedInProfile } from "./linkedin.mjs";
import { askClaude, hasClaude } from "./claude.mjs";
import { isLumaUrl, fetchLumaEvent } from "./luma.mjs";
import { sharedLinks, commonTopics } from "./common.mjs";
import { cityName, cityEvents, rankEvents, exampleEvents, lumaSlug } from "./events.mjs";
import { offlineScore, offlineMatches, offlineGoingPost, offlineFollowUp, offlineProfileTips } from "./fallback.mjs";

const app = express();
app.use(express.json({ limit: "200kb" }));

// ---------- helpers ----------
const ROLES = ["hiring", "seeking", "networking"];
const db = tables;

/** Anonymous sign-in: each device holds a random id, sent as a Bearer token. */
function userId(req) {
  const t = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  return /^[0-9a-f-]{36}$/i.test(t) ? t : null;
}
const auth = (req, res, next) => {
  req.uid = userId(req);
  if (!req.uid) return res.status(401).json({ error: "Not signed in" });
  next();
};
const myRow = (eventId, uid) => db().participants.find((p) => p.event_id === eventId && p.user_id === uid);
const adsOf = (pid) => db().job_ads.filter((j) => j.participant_id === pid);
const publicEvent = (e) => e && ({ id: e.id, code: e.code, name: e.name, luma_url: e.luma_url, hashtag: e.hashtag, ends_at: e.ends_at,
  starts_at: e.starts_at ?? null, venue: e.venue ?? null, city: e.city ?? null, cover_url: e.cover_url ?? null });
// What connects two people: coach topics first (best 5), then topics found by rules.
const linksBetween = (me, other, card) => {
  const [a, b] = [{ ...me, job_ads: adsOf(me.id) }, { ...other, job_ads: adsOf(other.id) }];
  return sharedLinks(a, b, [...(card?.in_common ?? []), ...commonTopics(a, b)]);
};
// Photos go through /api/photo so the browser never talks to LinkedIn's CDN directly,
// and a selfie works for people who joined without LinkedIn. ?v= busts the cache on change.
const photoUrl = (p) => (p.selfie || p.profile?.photo)
  ? `/api/photo/${p.id}?v=${(p.selfie_at ?? p.created_at ?? "").replace(/\D/g, "").slice(-8)}` : null;
const whoOf = (p) => String(p.profile?.headline || p.quiz?.answers?.now || "").slice(0, 120);
const countIn = (eventId) => db().participants.filter((p) => p.event_id === eventId).length;
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  console.error(e);
  res.status(500).json({ error: e.message ?? "Server error" });
});

/** Compact view of a person for the AI: only data they shared for this event. */
function forAI(p) {
  const pr = p.profile ?? {};
  return {
    id: p.id, role: p.role, name: p.display_name,
    headline: pr.headline, about: pr.about?.slice(0, 1200), location: pr.location, industry: pr.industry,
    skills: pr.skills?.slice(0, 25), interests: pr.interests?.slice(0, 10),
    experience: pr.experience?.slice(0, 4).map((e) => ({ ...e, description: e.description?.slice(0, 300) })),
    education: pr.education?.slice(0, 3), languages: pr.languages,
    quiz: p.quiz, job_ads: adsOf(p.id).map((j) => ({ title: j.title, company: j.company, text: j.text.slice(0, 2000) })),
  };
}

// ---------- events ----------
app.post("/api/events", auth, (req, res) => {
  const { name, luma_url, hashtag, ends_at, starts_at, venue, city, cover_url } = req.body ?? {};
  if (!name || !ends_at || isNaN(Date.parse(ends_at))) return res.status(400).json({ error: "Name and end time are needed" });
  let code = String(req.body.code ?? "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (code && db().events.some((e) => e.code === code)) return res.status(409).json({ error: "This code is taken" });
  if (!code) do code = Math.random().toString(36).slice(2, 8); while (db().events.some((e) => e.code === code));
  const event = { id: uuid(), code, name, luma_url: luma_url || null, hashtag: hashtag || null,
    ends_at: new Date(ends_at).toISOString(), starts_at: starts_at || null, venue: venue || null, city: city || null,
    cover_url: cover_url || null, host_id: req.uid, created_at: now() };
  db().events.push(event);
  save();
  res.json({ event: publicEvent(event) });
});

// Host pastes a Luma link: we fill in name, times and venue from the public event page.
app.post("/api/luma-import", auth, wrap(async (req, res) => {
  const url = String(req.body?.url ?? "");
  if (!isLumaUrl(url)) return res.status(400).json({ error: "Use a link like lu.ma/your-event" });
  try { res.json({ event: await fetchLumaEvent(url) }); }
  catch (e) { console.warn("Luma import failed:", e.message); res.status(502).json({ error: "Could not read this Luma page. Please type the details." }); }
}));

app.get("/api/events/:code", (req, res) => {
  const e = db().events.find((x) => x.code === req.params.code.toLowerCase());
  if (!e) return res.status(404).json({ error: "Event not found" });
  res.json({ event: publicEvent(e), count: countIn(e.id) });
});

// Live list of people for the map. Only for people who joined this event.
app.get("/api/events/:id/participants", auth, (req, res) => {
  if (!myRow(req.params.id, req.uid)) return res.status(403).json({ error: "Join the event first" });
  const me = myRow(req.params.id, req.uid);
  const cards = new Map(db().matches.filter((m) => m.from_id === me.id).map((m) => [m.to_id, m.card]));
  res.json({ me: me.id, participants: db().participants.filter((p) => p.event_id === req.params.id)
    .map((p) => ({ id: p.id, role: p.role, display_name: p.display_name, photo: photoUrl(p), who: whoOf(p),
      joined_at: p.created_at, linkedin_url: p.linkedin_url ?? null,
      job_ad: adsOf(p.id)[0]?.title ?? null,
      links: p.id === me.id ? [] : linksBetween(me, p, cards.get(p.id)) })) });
});

app.get("/api/events/:id/job-ads", auth, (req, res) => {
  if (!myRow(req.params.id, req.uid)) return res.status(403).json({ error: "Join the event first" });
  res.json({ job_ads: db().job_ads.filter((j) => j.event_id === req.params.id) });
});

// ---------- join-event ----------
app.post("/api/join-event", auth, wrap(async (req, res) => {
  const { eventCode, role, displayName, linkedinUrl, quiz, consent } = req.body ?? {};
  if (consent !== true) return res.status(400).json({ error: "Please agree first" });
  if (!ROLES.includes(role)) return res.status(400).json({ error: "Unknown role" });
  const event = db().events.find((e) => e.code === String(eventCode ?? "").toLowerCase());
  if (!event) return res.status(404).json({ error: "Event not found" });

  let profile = null, url = null, profileError = null;
  if (linkedinUrl) {
    url = cleanLinkedInUrl(linkedinUrl);
    if (!url) return res.status(400).json({ error: "Use a link like linkedin.com/in/your-name" });
    try { profile = await fetchLinkedInProfile(url); }
    catch (e) { profileError = e.message; console.warn("LinkedIn read failed:", e.message); /* join anyway, quiz still works */ }
  }

  const expiresAt = new Date(Date.parse(event.ends_at) + 24 * 3600e3).toISOString();
  let row = myRow(event.id, req.uid);
  // step 1 done? join with the saved profile, nothing to type again
  const saved = req.body?.useProfile ? myProfile(req.uid) : null;
  const fields = {
    role, display_name: profile?.name || displayName || saved?.display_name || row?.display_name || null,
    linkedin_url: url ?? saved?.linkedin_url ?? row?.linkedin_url ?? null, profile: profile ?? saved?.profile ?? row?.profile ?? null,
    quiz: quiz ?? saved?.quiz ?? row?.quiz ?? null, consent_at: now(), expires_at: expiresAt,
    ...(saved?.selfie && !row?.selfie ? { selfie: saved.selfie, selfie_at: now() } : {}),
  };
  if (row) Object.assign(row, fields);
  else db().participants.push(row = { id: uuid(), event_id: event.id, user_id: req.uid, ...fields, created_at: now() });
  save();
  res.json({ participant: row, event: publicEvent(event), profileError });
}));

// ---------- my profile (step 1: enter it once, reuse it at every event) ----------
// Separate from event data: it stays until you delete it, and only you can read it.
// At an event, people see your card only after you join that event.
const myProfile = (uid) => (db().profiles ??= []).find((p) => p.user_id === uid) ?? null;
const profileOut = (p) => p && ({ display_name: p.display_name, linkedin_url: p.linkedin_url, quiz: p.quiz,
  photo: photoUrl(p), headline: p.profile?.headline ?? null, skills: (p.profile?.skills ?? []).slice(0, 12),
  location: p.profile?.location ?? null, from_linkedin: !!p.profile, updated_at: p.updated_at,
  goal: p.goal ?? null, target: p.target ?? null, tips: p.tips ?? null });

app.get("/api/profile", auth, (req, res) => res.json({ profile: profileOut(myProfile(req.uid)) }));

app.put("/api/profile", auth, wrap(async (req, res) => {
  const { displayName, linkedinUrl, quiz, consent } = req.body ?? {};
  if (consent !== true) return res.status(400).json({ error: "Please agree first" });
  let p = myProfile(req.uid);
  if (!p) db().profiles.push(p = { id: uuid(), user_id: req.uid, created_at: now() });
  let profileError = null;
  if (linkedinUrl) {
    const url = cleanLinkedInUrl(linkedinUrl);
    if (!url) return res.status(400).json({ error: "Use a link like linkedin.com/in/your-name" });
    if (url !== p.linkedin_url || !p.profile) {
      try { p.profile = await fetchLinkedInProfile(url); p.linkedin_url = url; photoCache.delete(p.id); }
      catch (e) { profileError = e.message; console.warn("LinkedIn read failed:", e.message); }
    }
  }
  if (quiz !== undefined) p.quiz = quiz;
  p.display_name = p.profile?.name || displayName || p.display_name || null;
  p.consent_at = now(); p.updated_at = now();
  // keep my cards at events I already joined up to date
  for (const r of db().participants.filter((x) => x.user_id === req.uid))
    Object.assign(r, { display_name: p.display_name, linkedin_url: p.linkedin_url ?? r.linkedin_url, profile: p.profile ?? r.profile, quiz: p.quiz ?? r.quiz });
  save();
  res.json({ profile: profileOut(p), profileError });
}));

app.delete("/api/profile", auth, (req, res) => {
  const t = db();
  const p = myProfile(req.uid);
  if (p) photoCache.delete(p.id);
  t.profiles = (t.profiles ?? []).filter((x) => x.user_id !== req.uid);
  save();
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => {
  const row = myRow(req.query.eventId, req.uid);
  if (!row) return res.status(404).json({ error: "Not joined" });
  res.json({ participant: row, job_ads: adsOf(row.id) });
});

// "Delete my data now" – the person can leave at any time.
app.delete("/api/me", auth, (req, res) => {
  const row = myRow(req.query.eventId, req.uid);
  if (!row) return res.json({ ok: true });
  const t = db();
  t.participants = t.participants.filter((p) => p.id !== row.id);
  photoCache.delete(row.id);
  t.job_ads = t.job_ads.filter((j) => j.participant_id !== row.id);
  t.profile_scores = t.profile_scores.filter((s) => s.participant_id !== row.id);
  t.matches = t.matches.filter((m) => m.from_id !== row.id && m.to_id !== row.id);
  save();
  res.json({ ok: true });
});

// ---------- photos ----------
// Your own selfie (taken in the app, already shrunk to ~240 px). Only people at this
// event see it, and it is deleted with the rest of your data.
app.post("/api/me/photo", auth, (req, res) => {
  const { eventId, dataUrl } = req.body ?? {};
  const me = myRow(eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Join the event first" });
  photoCache.delete(me.id);
  if (dataUrl === null) { me.selfie = null; me.selfie_at = now(); save(); return res.json({ photo: photoUrl(me) }); }
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(dataUrl)) || dataUrl.length > 150_000)
    return res.status(400).json({ error: "Use a JPG, PNG or WebP photo under 100 KB" });
  me.selfie = dataUrl; me.selfie_at = now(); save();
  res.json({ photo: photoUrl(me) });
});

// No auth header on <img> requests: the participant id (a random UUID) is the key.
const photoCache = new Map(); // id -> { type, buf }
app.get("/api/photo/:id", wrap(async (req, res) => {
  const p = db().participants.find((x) => x.id === req.params.id) ?? (db().profiles ?? []).find((x) => x.id === req.params.id);
  if (!p) return res.status(404).end();
  let hit = photoCache.get(p.id);
  if (!hit && p.selfie) {
    const [, type, b64] = p.selfie.match(/^data:([^;]+);base64,(.*)$/) ?? [];
    if (type) hit = { type, buf: Buffer.from(b64, "base64") };
  }
  if (!hit && p.profile?.photo && /^https:\/\//.test(p.profile.photo)) {
    const r = await fetch(p.profile.photo, { signal: AbortSignal.timeout(6000) }).catch(() => null);
    const type = r?.headers.get("content-type") ?? "";
    if (r?.ok && type.startsWith("image/")) hit = { type, buf: Buffer.from(await r.arrayBuffer()) };
  }
  if (!hit) return res.status(404).end();
  photoCache.set(p.id, hit);
  res.set({ "Content-Type": hit.type, "Cache-Control": "private, max-age=3600" }).send(hit.buf);
}));

// ---------- job ads (only your own) ----------
app.post("/api/job-ads", auth, (req, res) => {
  const { eventId, title, company, text } = req.body ?? {};
  const me = myRow(eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Join the event first" });
  if (!title || !text) return res.status(400).json({ error: "Title and text are needed" });
  const ad = { id: uuid(), event_id: eventId, participant_id: me.id, title, company: company || null, text };
  db().job_ads.push(ad);
  save();
  res.json({ job_ad: ad });
});

// ---------- coach-score ----------
const SCORE_PROMPT = `You are a LinkedIn profile coach. Compare the person's profile (and quiz answers) with the job ad.
JSON: { "score_before": 0-100,
  "suggestions": [{ "id": "s1", "section": "headline|about|experience|skills",
                    "current": "...", "suggested": "...", "why": "...", "points": number }],
  "score_after": 0-100 if all suggestions are accepted,
  "skills_to_build": ["..."],
  "next_steps": [{ "type": "course|workshop|event", "title": "...", "why": "..." }] }
Only suggest what is true for this person. Never invent experience or skills.
The points of all suggestions must add up to score_after minus score_before.`;

app.post("/api/coach-score", auth, wrap(async (req, res) => {
  const { eventId, jobAdId } = req.body ?? {};
  const me = myRow(eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Join the event first" });
  const ad = db().job_ads.find((j) => j.id === jobAdId && j.event_id === eventId);
  if (!ad) return res.status(404).json({ error: "Job ad not found" });

  let out, coach = "claude";
  try {
    const { job_ads, id, ...person } = forAI(me);
    out = await askClaude(SCORE_PROMPT, JSON.stringify({ person, job_ad: { title: ad.title, company: ad.company, text: ad.text } }));
    if (typeof out.score_before !== "number" || !Array.isArray(out.suggestions)) throw new Error("Bad JSON shape");
  } catch (e) {
    console.warn("coach-score offline:", e.message);
    out = offlineScore(me, ad); coach = "offline";
  }
  // keep the maths honest: score_after = before + sum(points)
  out.suggestions = out.suggestions.map((s, i) => ({ ...s, id: s.id ?? `s${i + 1}`, points: Math.max(0, Math.round(Number(s.points) || 0)) }));
  out.score_after = Math.min(100, out.score_before + out.suggestions.reduce((a, s) => a + s.points, 0));

  const t = db();
  t.profile_scores = t.profile_scores.filter((s) => !(s.participant_id === me.id && s.job_ad_id === ad.id));
  const row = { id: uuid(), event_id: eventId, participant_id: me.id, job_ad_id: ad.id,
    score_before: out.score_before, score_after: out.score_after, suggestions: out.suggestions,
    next_steps: { skills_to_build: out.skills_to_build ?? [], steps: out.next_steps ?? [] }, coach };
  t.profile_scores.push(row);
  save();
  res.json({ score: row });
}));

app.get("/api/scores", auth, (req, res) => {
  const me = myRow(req.query.eventId, req.uid);
  res.json({ scores: me ? db().profile_scores.filter((s) => s.participant_id === me.id) : [] });
});

// ---------- match-people ----------
const MATCH_PROMPT = `You match people at a networking event. You get ME and OTHERS who joined the same event.
Pick the 5 best people for ME.
JSON: { "matches": [{ "id": "<participant id from the input>", "rank": 1-5, "score": 0-100,
  "card": { "who": "one line", "company": "...", "top_interests": [3 items],
            "looking_for": "...", "job_ad": "title or null", "in_common": ["..."],
            "openers": [3 short ways to start the talk],
            "linkedin_note": "max 300 characters" } }] }
in_common: up to 4 short topic labels (1-3 words each, e.g. "E-bikes", "Digital retail", "AI automation")
that BOTH people show in their data. Strongest first. They are drawn on a map, so no sentences.
Use only facts from the data. If you are not sure about something, leave it out.`;

function matchesFor(me) {
  return db().matches.filter((m) => m.from_id === me.id).sort((a, b) => a.rank - b.rank).map((m) => {
    const to = db().participants.find((p) => p.id === m.to_id);
    // computed on read, so matches saved before this feature get links too
    const links = to ? linksBetween(me, to, m.card) : [];
    return { ...m, links, to: to && { id: to.id, role: to.role, display_name: to.display_name, linkedin_url: to.linkedin_url, photo: photoUrl(to) } };
  });
}

app.post("/api/match-people", auth, wrap(async (req, res) => {
  const { eventId } = req.body ?? {};
  const me = myRow(eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Join the event first" });
  const all = db().participants.filter((p) => p.event_id === eventId && p.id !== me.id);
  const want = { seeking: ["hiring"], hiring: ["seeking"], networking: ROLES }[me.role];
  let pool = all.filter((p) => want.includes(p.role));
  if (pool.length < 5) pool = [...pool, ...all.filter((p) => !pool.includes(p))];
  pool = pool.slice(0, 40);
  if (!pool.length) return res.json({ matches: [], coach: "none" });

  const ids = new Set(pool.map((p) => p.id));
  let picked, coach = "claude";
  try {
    const out = await askClaude(MATCH_PROMPT, JSON.stringify({ ME: forAI(me), OTHERS: pool.map(forAI) }), 6000);
    picked = (out.matches ?? []).filter((m) => ids.has(m.id));
    if (!picked.length) throw new Error("No valid matches in answer");
  } catch (e) {
    console.warn("match-people offline:", e.message);
    picked = offlineMatches(me, pool.map((p) => ({ ...p, job_ads: adsOf(p.id) }))); coach = "offline";
  }

  const t = db();
  const old = new Map(t.matches.filter((m) => m.from_id === me.id).map((m) => [m.to_id, m]));
  t.matches = t.matches.filter((m) => m.from_id !== me.id);
  [...new Map(picked.map((m) => [m.id, m])).values()].slice(0, 5)
    .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))
    .forEach((m, i) => t.matches.push({
      id: old.get(m.id)?.id ?? uuid(), event_id: eventId, from_id: me.id, to_id: m.id,
      rank: i + 1, score: m.score ?? null, card: m.card ?? {},
      met: old.get(m.id)?.met ?? false, follow_up: old.get(m.id)?.follow_up ?? null,
    }));
  save();
  res.json({ matches: matchesFor(me), coach });
}));

app.get("/api/matches", auth, (req, res) => {
  const me = myRow(req.query.eventId, req.uid);
  res.json({ matches: me ? matchesFor(me) : [] });
});

app.patch("/api/matches/:id", auth, (req, res) => {
  const m = db().matches.find((x) => x.id === req.params.id);
  const me = m && db().participants.find((p) => p.id === m.from_id);
  if (!m || me?.user_id !== req.uid) return res.status(404).json({ error: "Not found" });
  m.met = Boolean(req.body?.met);
  save();
  res.json({ match: m });
});

// ---------- coach-text ----------
app.post("/api/coach-text", auth, wrap(async (req, res) => {
  const { eventId, type, toId } = req.body ?? {};
  const me = myRow(eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Join the event first" });
  const event = db().events.find((e) => e.id === eventId);

  if (type === "going_post") {
    try {
      const out = await askClaude(
        `You write a LinkedIn "I'm going" post for a person who will attend an event. Use their profile and why they come (role).
Use the event hashtag if there is one. Keep it short, warm and real, no buzzwords, max 120 words, and end with a "meet me there" line.
JSON: { "text": "...", "tags": ["#..."], "picture_idea": "..." }
Use only facts from the data.`,
        JSON.stringify({ person: forAI(me), event: publicEvent(event) }), 1500);
      return res.json({ ...out, coach: "claude" });
    } catch (e) {
      console.warn("going_post offline:", e.message);
      return res.json({ ...offlineGoingPost(me, event), coach: "offline" });
    }
  }

  if (type === "follow_up") {
    const m = db().matches.find((x) => x.from_id === me.id && x.to_id === toId);
    if (!m) return res.status(404).json({ error: "Match not found" });
    if (!m.met) return res.status(400).json({ error: "Mark this person as met first" });
    const other = db().participants.find((p) => p.id === toId);
    let text, coach = "claude";
    try {
      const out = await askClaude(
        `You write a short LinkedIn follow-up message after two people met at an event. Max 500 characters, friendly, specific, one clear next step.
JSON: { "text": "..." }
Use only facts from the data.`,
        JSON.stringify({ me: forAI(me), them: { name: other?.display_name, role: other?.role }, card: m.card, event: event?.name }), 1000);
      text = out.text;
      if (!text) throw new Error("No text");
    } catch (e) {
      console.warn("follow_up offline:", e.message);
      text = offlineFollowUp(me, other ?? {}, m.card); coach = "offline";
    }
    m.follow_up = text;
    save();
    return res.json({ follow_up: text, coach });
  }
  res.status(400).json({ error: "Unknown type" });
}));

// ---------- find an event and join it ----------
// Search: events that already have a group here (with how many joined), then public Luma
// events in the city (the same 6 h cache as "Events for you"). A pasted Luma link works too.
const plain = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9äöüß ]+/g, " ");
const matchesQuery = (q, ...fields) => !q || plain(q).split(/\s+/).filter(Boolean).every((w) => plain(fields.join(" ")).includes(w));

app.get("/api/find-events", auth, wrap(async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 120);
  const city = cityName(req.query.city) ?? "Munich";
  const open = db().events.filter((e) => Date.parse(e.ends_at) > Date.now());
  const roomOf = (url) => { const s = lumaSlug(url); return s && open.find((e) => lumaSlug(e.luma_url) === s); };
  const room = (e) => ({ kind: "room", code: e.code, name: e.name, start: e.starts_at, end: e.ends_at, venue: e.venue, city: e.city,
    cover: e.cover_url, url: e.luma_url, people: countIn(e.id) });

  if (lumaSlug(q)) { // a pasted Luma link
    const r = roomOf(q);
    if (r) return res.json({ city, results: [room(r)] });
    const facts = await lumaFacts(q);
    return res.json({ city, results: [{ kind: "luma", ...facts, people: 0 }] });
  }
  const rooms = open.filter((e) => matchesQuery(q, e.name, e.venue, e.city, e.code)).map(room)
    .sort((a, b) => b.people - a.people);
  let luma = [], error = null;
  try { luma = (await cityEvents(db(), save, city)).events; } catch (e) { error = "Luma is not reachable right now."; }
  const lumaResults = luma.filter((e) => !roomOf(e.url) && matchesQuery(q, e.name, e.venue, e.organiser, e.categories.join(" ")))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((e) => ({ kind: "luma", url: e.url, name: e.name, start: e.start, end: e.end, venue: e.venue, city: e.city, cover: e.cover, guests: e.guests, people: 0 }));
  // groups with people first; empty groups go between the Luma events by date
  const byDate = (a, b) => Date.parse(a.start ?? a.end) - Date.parse(b.start ?? b.end);
  const results = [...rooms.filter((r) => r.people > 0), ...[...rooms.filter((r) => !r.people), ...lumaResults].sort(byDate)];
  res.json({ city, results: results.slice(0, 40), error });
}));

/** Event facts for a Luma link: from the city cache when we have it, else read the page. */
async function lumaFacts(url) {
  const slug = lumaSlug(url);
  const hit = Object.values(db().event_cache ?? {}).flatMap((c) => c.events).find((e) => lumaSlug(e.url) === slug);
  if (hit) return { url: hit.url, name: hit.name, start: hit.start, end: hit.end, venue: hit.venue, city: hit.city, cover: hit.cover };
  const e = await fetchLumaEvent(url); // Apify, ~$0.0025
  return { url: e.luma_url, name: e.name, start: e.starts_at, end: e.ends_at, venue: e.venue, city: e.city, cover: e.cover_url };
}

// Join a Luma event in the app: reuse its group, or open one (the first person to join opens it).
app.post("/api/events/from-luma", auth, wrap(async (req, res) => {
  const url = String(req.body?.url ?? "");
  const slug = lumaSlug(url);
  if (!slug) return res.status(400).json({ error: "Use a Luma link like lu.ma/abc123" });
  const existing = db().events.find((e) => lumaSlug(e.luma_url) === slug && Date.parse(e.ends_at) > Date.now());
  if (existing) return res.json({ event: publicEvent(existing) });
  const mine = db().events.filter((e) => e.host_id === req.uid && Date.now() - Date.parse(e.created_at) < 3600e3).length;
  if (mine >= 10) return res.status(429).json({ error: "You opened many events in the last hour. Try again later." });

  const f = await lumaFacts(url);
  const end = f.end ?? new Date(Date.parse(f.start) + 4 * 3600e3).toISOString();
  if (!f.name || isNaN(Date.parse(end)) || Date.parse(end) < Date.now()) return res.status(400).json({ error: "This event is over or could not be read." });
  const base = plain(f.name).trim().split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|und|der|die|das|for|mit|with)$/.test(w)).slice(0, 2).join("-").slice(0, 20) || "event";
  let code;
  do code = `${base}-${Math.random().toString(36).slice(2, 5)}`; while (db().events.some((e) => e.code === code));
  const event = { id: uuid(), code, name: f.name, luma_url: f.url ?? url, hashtag: null, ends_at: new Date(end).toISOString(),
    starts_at: f.start ?? null, venue: f.venue ?? null, city: f.city ?? null, cover_url: f.cover ?? null,
    host_id: req.uid, created_at: now(), from_luma: true };
  db().events.push(event);
  save();
  res.json({ event: publicEvent(event) });
}));

// ---------- events for you (real upcoming Luma events, ranked for me) ----------
// My saved profile in the shape of a participant row, so the event ranking works without joining an event.
const profileAsMe = (p) => p && ({ ...p, id: null, event_id: null, role: ROLES.includes(p.goal) ? p.goal : "networking",
  quiz: { ...(p.quiz ?? {}), answers: { ...(p.quiz?.answers ?? {}), ...(p.target ? { target: p.target } : {}) } } });
const cityOf = (q, me, event) => cityName(q) ?? cityName(String(me?.profile?.location ?? "").split(",")[0].replace(/^greater /i, "").replace(/ (metropolitan )?(area|region)$/i, "")) ?? cityName(event?.city) ?? "Munich";

async function eventsFor(city) {
  try { return { entry: await cityEvents(db(), save, city), error: null }; }
  catch (e) {
    console.warn("suggested-events:", e.message);
    return { entry: { city, source: "example", fetched_at: now(), events: exampleEvents(city) }, error: "Could not load Luma events right now, showing examples." };
  }
}

app.get("/api/suggested-events", auth, wrap(async (req, res) => {
  // joined an event: use that card and the crowd; otherwise the saved profile (step 1) is enough
  const saved = myProfile(req.uid);
  const me = myRow(req.query.eventId, req.uid) ?? profileAsMe(saved);
  if (!me) return res.status(403).json({ error: "Save your profile first" });
  const event = me.event_id ? db().events.find((e) => e.id === me.event_id) : null;
  const city = cityOf(req.query.city, me, event);
  const { entry, error } = await eventsFor(city);

  // what I want to learn: skills to build from my profile checks and my profile tips
  const toBuild = [...new Set([...(me.id ? db().profile_scores.filter((s) => s.participant_id === me.id)
    .flatMap((s) => s.next_steps?.skills_to_build ?? []) : []), ...(saved?.tips?.skills_to_build ?? [])])].slice(0, 8);
  // what the people at today's event share with me
  const cards = new Map(db().matches.filter((m) => m.from_id === me.id).map((m) => [m.to_id, m.card]));
  const counts = new Map();
  for (const p of db().participants.filter((x) => x.event_id === me.event_id && x.id !== me.id))
    for (const l of linksBetween(me, p, cards.get(p.id))) if (l.kind === "topic") counts.set(l.label, (counts.get(l.label) ?? 0) + 1);
  const crowd = [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 10);

  const { picked, more } = rankEvents(me, entry.events, { toBuild, crowd });
  res.json({ city, source: entry.source, fetched_at: entry.fetched_at, to_build: toBuild, crowd: crowd.slice(0, 6), picked, more, error,
    based_on: me.id ? "event" : "profile", goal: me.role, target: saved?.target ?? null });
}));

// ---------- how to adapt my profile: no job ad needed, just my goal and the events ahead ----------
const TIPS_PROMPT = `You are a LinkedIn profile coach. There is no job ad. You get the PERSON (profile, quiz answers),
their GOAL (seeking = looking for a job, hiring = looking for people, networking = meeting people) and TARGET (what they want next, may be empty),
and EVENTS: upcoming events that fit them.
JSON: { "score_before": 0-100 (how clearly the profile shows who they are and what they want),
  "suggestions": [{ "id": "t1", "section": "headline|about|skills|experience|featured|photo|open_to_work",
                    "current": "...", "suggested": "ready-to-paste text", "why": "one short sentence", "points": number }],
  "score_after": 0-100 if all suggestions are accepted,
  "skills_to_build": ["max 4 skills the target needs that the profile does not show yet"],
  "pitch": "two sentences to introduce yourself at these events",
  "event_tips": [{ "event_id": "id from EVENTS", "tip": "one sentence: why go and what to do there" }] }
3 to 5 suggestions, most important first. Max 3 event_tips.
Only suggest what is true for this person. Never invent experience, skills, numbers or employers.
Write suggested text in the language of the person's profile. Short, plain words.
The points of all suggestions must add up to score_after minus score_before.`;

app.post("/api/profile/tips", auth, wrap(async (req, res) => {
  const p = myProfile(req.uid);
  if (!p) return res.status(404).json({ error: "Save your profile first" });
  const { goal, target, city: askCity } = req.body ?? {};
  if (ROLES.includes(goal)) p.goal = goal;
  if (typeof target === "string") p.target = target.trim().slice(0, 160) || null;
  const me = profileAsMe(p);
  const city = cityOf(askCity, me);

  // events: a fresh fetch can take a minute; give it 3 s and let it finish in the background for /events
  const quick = await Promise.race([eventsFor(city), new Promise((r) => setTimeout(() => r(null), 3000))]);
  const rank = (toBuild) => quick ? rankEvents(me, quick.entry.events, { toBuild }).picked : [];
  const before = rank(p.tips?.skills_to_build ?? []).slice(0, 5);

  let out, coach = "claude";
  try {
    const { job_ads, id, ...person } = forAI(me);
    out = await askClaude(TIPS_PROMPT, JSON.stringify({ PERSON: person, GOAL: me.role, TARGET: p.target ?? "",
      EVENTS: before.map((e) => ({ id: e.id, name: e.name, start: e.start, categories: e.categories, about: e.text?.slice(0, 400) })) }));
    if (typeof out.score_before !== "number" || !Array.isArray(out.suggestions)) throw new Error("Bad JSON shape");
  } catch (e) {
    console.warn("profile-tips offline:", e.message);
    out = offlineProfileTips(me, before); coach = "offline";
  }
  const suggestions = out.suggestions.slice(0, 5).map((s, i) => ({ id: s.id ?? `t${i + 1}`, section: String(s.section ?? "profile"),
    current: String(s.current ?? ""), suggested: String(s.suggested ?? ""), why: String(s.why ?? ""), points: Math.max(0, Math.round(Number(s.points) || 0)) }));
  const score_before = Math.max(0, Math.min(100, Math.round(out.score_before)));
  p.tips = { score_before, score_after: Math.min(100, score_before + suggestions.reduce((a, s) => a + s.points, 0)), suggestions,
    skills_to_build: (out.skills_to_build ?? []).map(String).slice(0, 4), pitch: String(out.pitch ?? ""),
    event_tips: (out.event_tips ?? []).filter((t) => before.some((e) => e.id === t.event_id)).slice(0, 3),
    goal: me.role, target: p.target ?? null, city, coach, at: now() };
  save();
  // re-rank with the new skills to build, so the events teach what the tips say is missing
  const ranked = quick ? rank(p.tips.skills_to_build) : [];
  const tipped = p.tips.event_tips.map((t) => ranked.find((e) => e.id === t.event_id) ?? before.find((e) => e.id === t.event_id)).filter(Boolean);
  const events = [...tipped, ...ranked.filter((e) => !tipped.includes(e))].slice(0, 3)
    .map(({ text, ...e }) => ({ ...e, tip: p.tips.event_tips.find((t) => t.event_id === e.id)?.tip ?? null }));
  res.json({ tips: p.tips, events, events_loading: !quick });
}));

// ---------- continue on another device (like WhatsApp Web) ----------
// The new screen (PC) asks for a one-time code and shows it as a QR. The phone that
// already joined scans it and approves; then the PC gets the phone's device id.
// Codes live 5 minutes in memory, work once, and need the phone owner's tap.
const pairings = new Map(); // code -> { expires, uid, eventId }
const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const pairGc = () => { for (const [k, v] of pairings) if (v.expires < Date.now()) pairings.delete(k); };

app.post("/api/pair/start", (_req, res) => {
  pairGc();
  if (pairings.size > 2000) return res.status(429).json({ error: "Too many open codes, try again in a minute" });
  let code;
  do { code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join(""); }
  while (pairings.has(code));
  pairings.set(code, { expires: Date.now() + 5 * 60e3, uid: null, eventId: null });
  res.json({ code, expires_in: 300 });
});

// the new screen polls this
app.get("/api/pair/:code", (req, res) => {
  const p = pairings.get(String(req.params.code).toUpperCase());
  if (!p || p.expires < Date.now()) return res.json({ status: "expired" });
  if (!p.uid) return res.json({ status: "waiting" });
  pairings.delete(req.params.code.toUpperCase()); // hand over once
  const event = db().events.find((e) => e.id === p.eventId);
  res.json({ status: "done", token: p.uid, event: publicEvent(event) ?? null });
});

// the phone approves (it sends its own device id as usual)
app.post("/api/pair/:code/approve", auth, (req, res) => {
  const p = pairings.get(String(req.params.code).toUpperCase());
  if (!p || p.expires < Date.now()) return res.status(410).json({ error: "This code expired. Reload the page on the other screen." });
  if (p.uid) return res.status(409).json({ error: "This code was already used." });
  const me = myRow(req.body?.eventId, req.uid);
  if (!me) return res.status(403).json({ error: "Open this on the phone where you joined the event." });
  Object.assign(p, { uid: req.uid, eventId: me.event_id });
  res.json({ ok: true });
});

app.get("/api/config", (_req, res) => res.json({ publicUrl: process.env.PUBLIC_URL || null, claude: hasClaude(), apify: Boolean(process.env.APIFY_TOKEN) }));

// ---------- static app ----------
const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

cleanup();
setInterval(cleanup, 3600e3);
const port = Number(process.env.PORT ?? 8787);
app.listen(port, "0.0.0.0", () => console.log(`LinkedIn Coach API on http://localhost:${port} (Claude: ${hasClaude() ? "on" : "offline coach"}, Apify: ${process.env.APIFY_TOKEN ? "on" : "off"})`));
