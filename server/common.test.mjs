// Tests for "what connects us" (server/common.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharedLinks } from "./common.mjs";

const person = (role, profile = {}, job_ads = []) => ({ role, profile, job_ads });

test("same company counts as colleagues, ignoring GmbH and case", () => {
  const me = person("networking", { experience: [{ company: "We Like Bikes GmbH" }] });
  const other = person("networking", { experience: [{ company: "we like bikes" }, { company: "BMW" }] });
  const links = sharedLinks(me, other);
  assert.equal(links[0].kind, "colleague");
  assert.equal(links[0].icon, "🏢");
});

test("job seeker meets recruiter: goal link; same city and school show up", () => {
  const me = person("seeking", { city: "Munich", education: [{ school: "TU München" }] });
  const other = person("hiring", { location: "Munich, Bavaria", education: [{ school: "TU München" }] });
  const kinds = sharedLinks(me, other).map((l) => l.kind);
  assert.deepEqual(kinds, ["school", "goal", "place"]);
});

test("topics get icons, duplicates and English are skipped, max 5", () => {
  const me = person("networking", { experience: [{ company: "VeloWerk" }], languages: ["English (Native)", "Spanish (Full)"] });
  const other = person("networking", { languages: ["English", "Spanish"] }, [{ company: "VeloWerk" }]);
  const links = sharedLinks(me, other, ["E-bikes", "Digital retail", "VeloWerk", "AI automation", "Leadership", "Coffee"]);
  assert.equal(links.length, 5);
  assert.equal(links.filter((l) => l.label === "VeloWerk").length, 1);
  assert.equal(links.find((l) => l.label === "E-bikes").icon, "🚲");
  assert.equal(links.find((l) => l.label === "Digital retail").icon, "💻");
  assert.ok(!links.some((l) => /english/i.test(l.label)));
});

test("no data, no links: nothing is made up", () => {
  assert.deepEqual(sharedLinks(person("networking"), person("networking")), []);
});

test("the more specific topic wins, and spellings of the same topic merge", async () => {
  const { commonTopics } = await import("./common.mjs");
  const labels = sharedLinks(person("networking"), person("networking"), ["Process", "Process automation"]).map((l) => l.label);
  assert.deepEqual(labels, ["Process automation"]);
  const a = { role: "seeking", quiz: { answers: { skills: "Shopify, process automation", interests: "E-bikes, retail" } } };
  const b = { role: "hiring", quiz: { answers: { skills: "Process Automation", interests: "E-Bike, Retail, Shopify" } } };
  assert.deepEqual(commonTopics(a, b), ["Shopify", "Process automation", "E-bikes", "Retail"]);
});
