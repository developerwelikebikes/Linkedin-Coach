// Ranking tests for "Events for you" (server/events.mjs). No network, no Apify spend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rankEvents, cityName } from "./events.mjs";

const soon = (days) => new Date(Date.now() + days * 86400e3).toISOString();
const ev = (id, name, text = "", extra = {}) => ({ id, url: `https://lu.ma/${id}`, name, start: soon(2), end: null, tz: "Europe/Berlin",
  format: "in-person", venue: "X", city: "München", free: true, price: 0, currency: null, sold_out: false, guests: 10, categories: [], cover: null, organiser: null, text, ...extra });
const me = { role: "seeking", quiz: { answers: { skills: "Shopify, ERP", interests: "E-bikes, AI" } } };

test("skills to build rank first, then interests; unrelated events go to 'more'", () => {
  const { picked, more } = rankEvents(me, [
    ev("a", "AI Meetup", "networking for AI people"),
    ev("b", "ERP hands-on workshop", "learn ERP rollout"),
    ev("c", "Christmas run", "6 km social run"),
  ], { toBuild: ["ERP"] });
  assert.deepEqual(picked.map((e) => e.id), ["b", "a"]);
  assert.equal(picked[0].reasons[0].text, "Learn ERP");
  assert.deepEqual(more.map((e) => e.id), ["c"]);
});

test("whole words only: 'AI' does not match 'training' or 'Thailand'", () => {
  const { picked } = rankEvents(me, [ev("a", "Sales training in Thailand")]);
  assert.equal(picked.length, 0);
});

test("people at the event count, and past events are dropped", () => {
  const { picked, more } = rankEvents(me, [
    ev("a", "Cargo bike meetup", "e-bikes and cargo bikes"),
    ev("old", "AI breakfast", "AI", { start: new Date(Date.now() - 3 * 3600e3).toISOString() }),
  ], { crowd: [{ label: "E-bikes", count: 5 }] });
  assert.equal(picked[0].id, "a");
  assert.ok(picked[0].reasons.some((r) => r.kind === "crowd" && r.text.startsWith("5 people")));
  assert.ok(![...picked, ...more].some((e) => e.id === "old"));
});

test("city names: local spellings map to Luma's, junk is refused", () => {
  assert.equal(cityName("München"), "Munich");
  assert.equal(cityName("berlin"), "Berlin");
  assert.equal(cityName("<script>"), null);
});

test("Luma links: any spelling gives the same event id, other sites are refused", async () => {
  const { lumaSlug } = await import("./events.mjs");
  assert.equal(lumaSlug("https://lu.ma/N2eesryj?tk=abc"), "n2eesryj");
  assert.equal(lumaSlug("luma.com/n2eesryj"), "n2eesryj");
  assert.equal(lumaSlug("https://example.com/n2eesryj"), null);
});
