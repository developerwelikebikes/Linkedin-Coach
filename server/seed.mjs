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
        now: "Head of People at VeloWerk, a growing e-bike and bike shop chain in Munich",
        skills: "Recruiting, employer branding, retail operations, cycling",
        looking: "A store manager for our new Munich shop: someone who knows bikes, e-commerce and customers",
        interests: "Cycling, e-bikes, sustainable mobility, retail, Shopify",
        future: "Grow VeloWerk to 10 shops in Bavaria",
      } } };
    db.participants.push(p);
    db.job_ads.push({ id: uuid(), event_id: event.id, participant_id: p.id, title: "Store Manager E-Bikes (m/f/d)", company: "VeloWerk",
      text: "VeloWerk is opening a new e-bike store in Munich. You lead a team of 6, run sales and workshop planning, and grow our online shop (Shopify) and local marketing. You know bikes and e-bikes, you love customers, and you have experience in retail or running your own business. Nice to have: e-commerce, social media marketing, German and English, B2B fleet sales (company bikes / JobRad leasing)." });
    console.log("Added test recruiter", p.id);
  } else console.log("Test recruiter exists", p.id);
}
save();
