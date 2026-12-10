import test from "node:test";
import assert from "node:assert/strict";
import { offlineProfileTips } from "./fallback.mjs";

const quizOnly = { display_name: "Anna Example", goal: "seeking", target: "Product manager in e-mobility",
  quiz: { answers: { now: "Shop manager at a bike store", skills: "sales, Shopify, bike repair", interests: "e-bikes, AI" } } };

test("offline tips: goal in the headline, open to work, honest maths", () => {
  const t = offlineProfileTips(quizOnly, [{ id: "e1", name: "Mobility Meetup" }]);
  const head = t.suggestions.find((s) => s.section === "headline");
  assert.match(head.suggested, /Open to Product manager in e-mobility/);
  assert.ok(t.suggestions.some((s) => s.section === "open_to_work"));
  assert.equal(t.score_after, Math.min(100, t.score_before + t.suggestions.reduce((a, s) => a + s.points, 0)));
  assert.deepEqual(t.event_tips.map((e) => e.event_id), ["e1"]);
  assert.match(t.pitch, /^Hi, I'm Anna/);
});

test("offline tips: never adds a skill the person did not name", () => {
  const t = offlineProfileTips(quizOnly);
  const sk = t.suggestions.find((s) => s.section === "skills");
  for (const w of sk.suggested.replace("Add: ", "").split(", ")) assert.match(JSON.stringify(quizOnly).toLowerCase(), new RegExp(w.toLowerCase()));
});

test("offline tips: hiring goal", () => {
  const t = offlineProfileTips({ ...quizOnly, goal: "hiring", target: "2 bike mechanics" });
  assert.match(t.suggestions[0].suggested, /Hiring: 2 bike mechanics/);
  assert.ok(!t.suggestions.some((s) => s.section === "open_to_work"));
});
