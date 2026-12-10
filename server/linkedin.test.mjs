// Mapping tests for the LinkedIn Apify scraper. No network, no Apify spend:
// server/fixtures/linkedin-profiles.json holds trimmed copies of real output from
// harvestapi/linkedin-profile-scraper, captured 2026-12-10 from two live runs —
// one profile with 0 skills and one with 64, because the actor behaves differently.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { toProfile, roleFromProfile, cleanLinkedInUrl } from "./linkedin.mjs";

const li = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "fixtures", "linkedin-profiles.json"), "utf8"),
);

test("the actor omits empty sections, so every read tolerates undefined", () => {
  const g = toProfile(li.gates);
  assert.equal(g.name, "Bill Gates");
  assert.deepEqual(g.skills, [], "p.skills is absent, not []");
  assert.equal(g.topSkills, "");
  assert.deepEqual(g.certifications, []);
  assert.deepEqual(g.languages, []);
  assert.equal(g.about, "", "null about must not leak through as null");
  assert.equal(g.industry, "Philanthropic Fundraising Services", "from { id, name }");
  assert.equal(g.sectionTotals.skills, 0);
});

test("sections map correctly when the person has them", () => {
  const p = toProfile(li.pharmacist);
  assert.equal(p.topSkills, "Pharmacology, Patient Counseling", "array of plain strings");
  assert.deepEqual(p.skills, ["Drug Therapy Optimization", "Medication Safety", "Workload Prioritization"],
    "skills are { name, positions, endorsements }");
  assert.deepEqual(p.certifications, ["Excel Essential Training (Microsoft 365)", "Registered Pharmacist License"],
    "certifications use title, not name");
  assert.deepEqual(p.languages, ["Bengali", "English"], "languages are { name, proficiency }");
  assert.equal(p.photo, "https://media.licdn.com/y.jpg", "falls back to profilePicture.url");
});

test("followed PEOPLE are not stored as interests", () => {
  // LinkedIn returns interests in groups; "Top Voices" is a list of people the
  // person follows, which made Bill Gates' interests read "Narendra Modi".
  const g = toProfile(li.gates);
  assert.deepEqual(g.interests, ["Microsoft", "LinkedIn", "The Monthly Tech-In", "Lakeside School"]);
  assert.ok(!g.interests.includes("Narendra Modi"));
  assert.ok(!g.interests.includes("Sal Khan"));
  assert.deepEqual(g.interestGroups.map((x) => x.group),
    ["Top Voices", "Companies", "Newsletters", "Schools"], "the full labelled data is still kept");
});

test("experience period is a date range, not a duration", () => {
  const g = toProfile(li.gates);
  assert.equal(g.experience[0].period, "2000 – Present", "e.duration says '27 yrs', which is not a period");
  assert.equal(g.experience[0].duration, "27 yrs", "kept alongside");
  assert.equal(g.education[0].period, "1973 - 1975");
});

test("roleFromProfile returns values from the ROLES enum in index.mjs", () => {
  assert.equal(roleFromProfile(toProfile(li.jobseeker)), "seeking");
  assert.equal(roleFromProfile(toProfile(li.recruiter)), "hiring");
  assert.equal(roleFromProfile(toProfile(li.neither)), null, "neither flag set is the common case");
  assert.equal(roleFromProfile(undefined), null);
});

test("cleanLinkedInUrl normalises and rejects", () => {
  assert.equal(cleanLinkedInUrl("https://de.linkedin.com/in/elmarzapf/"), "https://www.linkedin.com/in/elmarzapf");
  assert.equal(cleanLinkedInUrl("linkedin.com/in/williamhgates"), "https://www.linkedin.com/in/williamhgates");
  assert.equal(cleanLinkedInUrl("https://example.com/in/x"), null);
  assert.equal(cleanLinkedInUrl("not a url"), null);
});
