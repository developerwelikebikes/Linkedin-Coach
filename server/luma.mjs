// Reads a PUBLIC Luma event page (name, times, venue) so the host does not type it.
// Apify actor data_daemon/luma-events-scraper (~$0.0025 per event). We keep only
// event facts, never host or guest personal data, and delete the Apify dataset after.
const ACTOR = "data_daemon~luma-events-scraper";
const API = "https://api.apify.com/v2";

export function isLumaUrl(url) {
  return /^(https?:\/\/)?(www\.)?(lu\.ma|luma\.com)\/[A-Za-z0-9\-_/]+/i.test(String(url).trim());
}

export async function fetchLumaEvent(url) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN is not set");
  const auth = { Authorization: `Bearer ${token}` };
  const full = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;

  const run = await fetch(`${API}/acts/${ACTOR}/runs?waitForFinish=60&maxTotalChargeUsd=0.02`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ cities: [], startUrls: [full], maxEvents: 1, includeDetails: false }),
  }).then((r) => r.json());
  const datasetId = run.data?.defaultDatasetId;
  if (run.data?.status !== "SUCCEEDED" || !datasetId) throw new Error("Luma import failed: " + (run.error?.message ?? run.data?.status));

  const items = await fetch(`${API}/datasets/${datasetId}/items?fields=url,name,startAt,endAt,timezone,format,venue,city,coverUrl`, { headers: auth }).then((r) => r.json());
  await fetch(`${API}/datasets/${datasetId}`, { method: "DELETE", headers: auth }).catch(() => {});
  const e = Array.isArray(items) ? items[0] : null;
  if (!e?.name) throw new Error("No public Luma event found at this link");
  return {
    name: e.name, luma_url: e.url ?? full, starts_at: e.startAt ?? null, ends_at: e.endAt ?? null,
    timezone: e.timezone ?? null, venue: e.venue ?? null, city: e.city ?? null, cover_url: e.coverUrl ?? null,
  };
}
