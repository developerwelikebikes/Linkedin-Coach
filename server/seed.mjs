// Demo data: event "smash" (ends today 23:59 Europe/Berlin) and,
// with --recruiter, a test recruiter (role hiring) with a bike-business job ad.
// The recruiter is a made-up person with quiz answers only: we never read
// anyone's LinkedIn profile without their own OK.
import fs from "node:fs";
import path from "node:path";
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
// --crowd: 10 made-up people so the map has something to show in a demo.
// Fictional names and companies; photos are AI portraits of people who do not exist.
if (process.argv.includes("--crowd")) {
  const P = (n, role, city, headline, companies, school, skills, interests, languages = ["German", "English"]) => ({
    n, role, profile: { name: n, headline, city, location: `${city}, Germany`, photo: null,
      experience: companies.map((c, i) => ({ title: i ? "Earlier role" : headline.split(" at ")[0], company: c, description: "" })),
      education: school ? [{ school, degree: "" }] : [], skills, interests, languages } });
  const people = [
    P("Mia K.", "seeking", "Munich", "Product owner e-commerce", ["Isar Digital", "VeloWerk"], "TU München",
      ["Shopify", "E-commerce", "Scrum", "Process automation"], ["E-bikes", "AI", "Sustainable mobility"]),
    P("Jonas W.", "hiring", "Munich", "CTO at CargoCycle", ["CargoCycle", "Isar Digital"], "LMU München",
      ["Software architecture", "AI", "Cloud"], ["Cargo bikes", "E-bikes", "Startups"]),
    P("Sara L.", "networking", "Munich", "Founder of a bike leasing startup", ["Leasewheel"], "TU München",
      ["Bike leasing", "Sales", "Fundraising"], ["E-bikes", "Startups", "Retail"], ["German", "English", "Spanish"]),
    P("Tobias R.", "seeking", "Augsburg", "Store manager in bike retail", ["Radhaus Süd"], null,
      ["Retail", "Team leadership", "Workshop planning"], ["E-bikes", "Cycling"]),
    P("Elena G.", "hiring", "Munich", "Head of Talent at MobilityLab", ["MobilityLab"], "LMU München",
      ["Recruiting", "Employer branding"], ["Sustainable mobility", "AI", "Diversity"], ["Spanish", "German", "English"]),
    P("Lukas B.", "networking", "Munich", "Data analyst", ["Isar Digital"], "TU München",
      ["Python", "Data", "AI", "Dashboards"], ["Cycling", "AI"]),
    P("Aylin S.", "seeking", "Nuremberg", "Marketing manager", ["Pedalwerk"], null,
      ["Social media", "Brand", "Content", "Shopify"], ["E-bikes", "Retail", "Sustainable mobility"], ["German", "English", "Turkish"]),
    P("Felix H.", "networking", "Munich", "ERP consultant", ["VeloWerk", "Ops Partners"], "LMU München",
      ["ERP", "Process automation", "Change management"], ["Retail", "AI"]),
    P("Nora P.", "hiring", "Munich", "COO at Pedalwerk", ["Pedalwerk", "Radhaus Süd"], null,
      ["Operations", "Retail", "P&L"], ["E-bikes", "Retail", "Startups"]),
    P("David M.", "seeking", "Munich", "Full-stack developer", ["CargoCycle"], "TU München",
      ["React", "Node.js", "AI", "Cloud"], ["Startups", "Cycling", "AI"]),
  ];
  const exp = new Date(Date.parse(event.ends_at) + 24 * 3600e3).toISOString();
  people.forEach((x, i) => {
    const userId = `00000000-0000-4000-8000-0000000c${String(i).padStart(4, "0")}`;
    let row = db.participants.find((r) => r.event_id === event.id && r.user_id === userId);
    if (row) return;
    // AI-generated portraits of people who do not exist (server/fixtures/crowd/<first name>.jpg)
    const face = path.join(import.meta.dirname, "fixtures", "crowd", `${x.n.split(" ")[0].toLowerCase()}.jpg`);
    const selfie = fs.existsSync(face) ? `data:image/jpeg;base64,${fs.readFileSync(face).toString("base64")}` : null;
    row = { id: uuid(), event_id: event.id, user_id: userId, role: x.role, display_name: x.n, linkedin_url: null,
      consent_at: now(), expires_at: exp, created_at: now(), profile: x.profile, quiz: null, selfie, selfie_at: selfie ? now() : undefined };
    db.participants.push(row);
    if (x.role === "hiring") db.job_ads.push({ id: uuid(), event_id: event.id, participant_id: row.id,
      title: { "Jonas W.": "Senior Full-stack Engineer (m/f/d)", "Elena G.": "Product Manager Mobility (m/f/d)", "Nora P.": "Store Lead Munich (m/f/d)" }[x.n],
      company: x.profile.experience[0].company, text: `${x.profile.headline}. We need: ${x.profile.skills.join(", ")}. Interest in ${x.profile.interests.join(", ")}.` });
  });
  console.log("Demo crowd ready:", people.length, "people");
}
// --profiles: real people who agreed to stay in the demo, from data/demo-profiles.json.
// That file is in data/ (gitignored): their LinkedIn data never goes into the public repo.
// Fill it with:  node server/seed.mjs --save-demo "Anna" "Ben"  (first names as on the map)
if (process.argv.includes("--save-demo")) {
  const names = process.argv.slice(process.argv.indexOf("--save-demo") + 1).filter((a) => !a.startsWith("--"));
  const file = "data/demo-profiles.json";
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  for (const n of names) {
    const p = db.participants.find((x) => x.event_id === event.id && (x.display_name ?? "").toLowerCase().startsWith(n.toLowerCase()));
    if (!p) { console.log("Not on the map:", n); continue; }
    const keep = { display_name: p.display_name, role: p.role, linkedin_url: p.linkedin_url, profile: p.profile, quiz: p.quiz, selfie: p.selfie ?? null };
    const i = saved.findIndex((x) => x.display_name === p.display_name);
    if (i >= 0) saved[i] = keep; else saved.push(keep);
    console.log("Saved for the demo:", p.display_name);
  }
  fs.writeFileSync(file, JSON.stringify(saved, null, 1));
}
if (process.argv.includes("--profiles")) {
  const file = "data/demo-profiles.json";
  const people = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const exp = new Date(Date.parse(event.ends_at) + 24 * 3600e3).toISOString();
  for (const x of people) {
    if (db.participants.some((r) => r.event_id === event.id && r.display_name === x.display_name)) { console.log("Already on the map:", x.display_name); continue; }
    const row = { id: uuid(), event_id: event.id, user_id: uuid(), ...x, consent_at: now(), selfie_at: x.selfie ? now() : undefined, expires_at: exp, created_at: now() };
    db.participants.push(row);
    console.log("Added demo profile:", x.display_name);
  }
  if (!people.length) console.log("No data/demo-profiles.json yet: run with --save-demo first.");
}
save();
