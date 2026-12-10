// Tiny JSON-file database. Same tables as the original SQL plan.
// All event data is deleted 24 h after the event ends (see cleanup()).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const FILE = process.env.DB_FILE ?? path.resolve("data/db.json");
const EMPTY = { events: [], participants: [], job_ads: [], profile_scores: [], matches: [], profiles: [] };

let db = load();

function load() {
  try {
    return { ...EMPTY, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {
    return structuredClone(EMPTY);
  }
}

export function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, FILE);
}

export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const tables = () => db;

/** Delete everything that has expired. Runs on start and every hour. */
export function cleanup() {
  const t = Date.now();
  const deadEvents = new Set(
    db.events.filter((e) => Date.parse(e.ends_at) + 24 * 3600e3 < t).map((e) => e.id),
  );
  db.events = db.events.filter((e) => !deadEvents.has(e.id));
  db.participants = db.participants.filter(
    (p) => !deadEvents.has(p.event_id) && Date.parse(p.expires_at) >= t,
  );
  const alive = new Set(db.participants.map((p) => p.id));
  db.job_ads = db.job_ads.filter((j) => alive.has(j.participant_id));
  const ads = new Set(db.job_ads.map((j) => j.id));
  db.profile_scores = db.profile_scores.filter((s) => alive.has(s.participant_id) && ads.has(s.job_ad_id));
  db.matches = db.matches.filter((m) => alive.has(m.from_id) && alive.has(m.to_id));
  save();
}
