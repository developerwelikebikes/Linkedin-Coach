// Demo data: event "smash" (ends today 23:59 Europe/Berlin) and,
// with --recruiter, a test recruiter (role hiring) with a bike-business job ad.
// The recruiter is a made-up person with quiz answers only: we never read
// anyone's LinkedIn profile without their own OK.
import { tables, save, uuid, now } from "./db.mjs";

function todayEndBerlin() {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()); // YYYY-MM-DD
  // find Berlin's UTC offset for today (CET +1 / CEST +2)
  const probe = new Date(`${day}T12:00:00Z`);
  const berlinHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false }).format(probe));
  const offset = berlinHour - 12;
  return new Date(`${day}T23:59:00+0${offset}:00`).toISOString();
}

const db = tables();
let event = db.events.find((e) => e.code === "smash");
if (!event) {
  event = { id: uuid(), code: "smash", name: "Claude Impact Lab Munich – Demo Day", luma_url: null,
    hashtag: "#ClaudeImpactLab", ends_at: todayEndBerlin(), host_id: "00000000-0000-4000-8000-000000000000", created_at: now() };
  db.events.push(event);
  console.log("Created event smash, ends", event.ends_at);
} else {
  event.ends_at = todayEndBerlin();
  console.log("Event smash exists, end time set to", event.ends_at);
}

if (process.argv.includes("--recruiter")) {
  const userId = "00000000-0000-4000-8000-00000000a001";
  let p = db.participants.find((x) => x.event_id === event.id && x.user_id === userId);
  if (!p) {
    p = { id: uuid(), event_id: event.id, user_id: userId, role: "hiring", display_name: "Lena Berg (test recruiter)",
      linkedin_url: null, consent_at: now(), expires_at: new Date(Date.parse(event.ends_at) + 24 * 3600e3).toISOString(), created_at: now(),
      profile: null,
      quiz: { answers: {
        now: "Head of People at VeloWerk, a growing e-bike retail and workshop chain in Bavaria",
        skills: "Recruiting, employer branding, retail operations, cycling",
        looking: "A Head of Digital & Operations who can digitalise our stores and workshops",
        interests: "E-bikes, sustainable mobility, retail, AI in operations, Shopify",
        future: "Grow VeloWerk from 4 to 10 stores in Bavaria",
      } } };
    db.participants.push(p);
    db.job_ads.push({ id: uuid(), event_id: event.id, participant_id: p.id, title: "Head of Digital & Operations (m/f/d)", company: "VeloWerk",
      text: "VeloWerk runs 4 e-bike stores with workshops in Bavaria and wants to grow to 10. You own our digital transformation: choose and roll out an ERP / workshop system, automate processes (invoices, leasing contracts, customer service) with AI, and grow our Shopify online shop. You lead a small IT and operations team and work closely with store managers. You bring: experience in retail or multi-site operations, ERP and process automation, change management, team leadership, P&L thinking, and ideally knowledge of e-bikes and bike leasing (JobRad, company bikes). German and English." });
    console.log("Added test recruiter", p.id);
  } else console.log("Test recruiter exists", p.id);
}
save();
