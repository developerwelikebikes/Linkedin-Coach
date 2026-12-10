// "What connects us": the links between two people at an event, for the map lines
// and the You ↔ Them graphic. Hard facts (same company, school, city, goals that fit)
// are checked here in code so they are never made up; shared topics come from the
// coach's in_common list (Claude or the offline rules).

import { STOP, words, personText } from "./fallback.mjs";

const norm = (s) => String(s ?? "").toLowerCase()
  .replace(/\b(gmbh|ag|se|kg|ug|ltd|inc|llc|co|corp|e\.?\s?v\.?)\b\.?/g, "")
  .replace(/[^a-z0-9äöüß]+/g, " ").trim();

const pick = (list, fn) => [...new Set((list ?? []).map(fn).filter(Boolean))];

function companies(p) {
  const pr = p.profile ?? {};
  return pick(pr.experience, (e) => e?.company).concat(pick(p.job_ads, (j) => j?.company));
}
const schools = (p) => pick(p.profile?.education, (e) => e?.school);
const city = (p) => p.profile?.city || String(p.profile?.location ?? "").split(",")[0].trim();
// "German (Native or bilingual)" -> "German"; English is skipped: nearly everyone has it
const languages = (p) => pick(p.profile?.languages, (l) => String(l).split(/[(\-–,]/)[0].trim())
  .filter((l) => l && !/^english|^englisch/i.test(l));

function same(a, b) {
  const right = new Map(b.map((x) => [norm(x), x]));
  return a.filter((x) => norm(x) && right.has(norm(x)));
}

const TOPIC_ICONS = [
  [/e-?bike|bike|bicycle|cycling|velo|rad|jobrad|leasing|mobility/i, "🚲"],
  [/digital|ai\b|software|automat|erp|shopify|data|tech|it\b|cloud|code|saas|e-?commerce/i, "💻"],
  [/retail|store|shop|sales|customer/i, "🛍️"],
  [/recruit|hiring|talent|people|hr\b|team|leader/i, "👥"],
  [/sustain|climate|green|energy/i, "🌱"],
  [/startup|founder|business|growth|marketing|brand/i, "🚀"],
];
const topicIcon = (t) => TOPIC_ICONS.find(([re]) => re.test(t))?.[1] ?? "💡";

/**
 * @param {object} me      participant row (profile, quiz, role, job_ads)
 * @param {object} other   participant row
 * @param {string[]} [topics] in_common from the coach
 * @returns {{ kind: string, icon: string, label: string, detail: string }[]} strongest first, max 5
 */
export function sharedLinks(me, other, topics = []) {
  const out = [];
  const add = (kind, icon, label, detail) => {
    if (!out.some((l) => norm(l.label) === norm(label))) out.push({ kind, icon, label, detail });
  };

  for (const c of same(companies(me), companies(other)).slice(0, 2)) add("colleague", "🏢", c, `You both worked at ${c}`);
  for (const s of same(schools(me), schools(other)).slice(0, 1)) add("school", "🎓", s, `You both studied at ${s}`);

  if (me.role === "seeking" && other.role === "hiring") add("goal", "🤝", "Their open role", "They are hiring and you are looking");
  if (me.role === "hiring" && other.role === "seeking") add("goal", "🤝", "Your open role", "They are looking for a job like yours");

  const [a, b] = [city(me), city(other)];
  if (a && b && norm(a) === norm(b)) add("place", "📍", a, `You both live in ${a}`);

  for (const t of topics ?? []) {
    const label = String(t).trim();
    if (!label || out.some((l) => norm(l.label).includes(norm(label)))) continue; // already said, maybe better
    // "Process" then "Process automation": keep the more specific one
    const shorter = out.find((l) => l.kind === "topic" && norm(label).includes(norm(l.label)));
    if (shorter) Object.assign(shorter, { icon: topicIcon(label), label, detail: `You both care about ${label}` });
    else add("topic", topicIcon(label), label, `You both care about ${label}`);
  }

  for (const l of same(languages(me), languages(other)).slice(0, 1)) add("language", "🗣️", l, `You both speak ${l}`);
  return out.slice(0, 5);
}

// ---------- shared topics without the AI (for everyone on the map) ----------
// "e-bikes" and "E-Bike" are the same thing; "companies" and "company" too
const stem = (w) => norm(w).replace(/ies\b/g, "y").replace(/(?<=[a-z]{3})s\b/g, "");

/** Things a person lists on purpose: skills, interests, quiz answers. */
function listed(p) {
  const pr = p.profile ?? {};
  const q = p.quiz?.answers ?? {};
  const split = (s) => String(s ?? "").split(/[,;·|/]| and | und /i);
  return [
    ...(pr.skills ?? []), ...(pr.interests ?? []).map((i) => (typeof i === "string" ? i : i?.name)),
    ...split(pr.topSkills), ...split(q.skills), ...split(q.interests),
  ].map((s) => String(s ?? "").trim()).filter((s) => s.length > 1 && s.length <= 30);
}

const titleCase = (s) => (s === s.toLowerCase() ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * Topics both people show: first the items both list (skills, interests), then the
 * words that appear most in both texts.
 * @returns {string[]} max n labels
 */
export function commonTopics(me, other, n = 5) {
  const theirs = new Map(listed(other).map((s) => [stem(s), s]));
  const out = [];
  for (const s of listed(me)) if (theirs.has(stem(s)) && !out.some((o) => stem(o) === stem(s))) out.push(titleCase(s));

  const shown = new Map(); // stem -> the word as written ("e-bikes", not "e bike")
  const freq = (p) => {
    const m = new Map();
    for (const w of words(personText(p))) {
      if (STOP.has(w) || w.length <= 3) continue;
      const s = stem(w);
      m.set(s, (m.get(s) ?? 0) + 1);
      if (!shown.has(s)) shown.set(s, w);
    }
    return m;
  };
  const [a, b] = [freq(me), freq(other)];
  const shared = [...a.keys()].filter((w) => b.has(w))
    .sort((x, y) => Math.min(b.get(y), a.get(y)) - Math.min(b.get(x), a.get(x)));
  for (const w of shared) {
    if (out.length >= n) break;
    if (!out.some((o) => stem(o) === w || stem(o).split(" ").includes(w) || stem(o).replace(/ /g, "") === w.replace(/ /g, ""))) out.push(titleCase(shown.get(w)));
  }
  return out.slice(0, n);
}
