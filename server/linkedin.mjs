// Reads ONE person's OWN public LinkedIn profile, only after they agreed.
// Apify actor harvestapi/linkedin-profile-scraper (no cookies, ~$0.004 per profile).
// The Apify dataset is deleted right after reading so Apify does not keep the data.
const ACTOR = "harvestapi~linkedin-profile-scraper";
const API = "https://api.apify.com/v2";

export function cleanLinkedInUrl(url) {
  const m = String(url).trim().match(/^(?:https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]+)\/?/i);
  return m ? `https://www.linkedin.com/in/${m[2]}` : null;
}

export async function fetchLinkedInProfile(url) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN is not set");
  const auth = { Authorization: `Bearer ${token}` };

  const run = await fetch(`${API}/acts/${ACTOR}/runs?waitForFinish=60&maxTotalChargeUsd=0.05`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ profileScraperMode: "Profile details no email ($4 per 1k)", queries: [url] }),
  }).then((r) => r.json());
  const datasetId = run.data?.defaultDatasetId;
  if (run.data?.status !== "SUCCEEDED" || !datasetId) throw new Error("Scraper failed: " + (run.error?.message ?? run.data?.status));

  const items = await fetch(`${API}/datasets/${datasetId}/items`, { headers: auth }).then((r) => r.json());
  await fetch(`${API}/datasets/${datasetId}`, { method: "DELETE", headers: auth }).catch(() => {});
  const p = Array.isArray(items) ? items[0] : null;
  if (!p) throw new Error("Profile not found or not public");

  return {
    name: [p.firstName, p.lastName].filter(Boolean).join(" "),
    headline: p.headline ?? "",
    about: p.about ?? "",
    photo: p.photo ?? null,
    location: p.location?.linkedinText ?? "",
    industry: p.industry ?? "",
    interests: p.interests ?? [],
    topSkills: p.topSkills ?? "",
    skills: (p.skills ?? []).map((s) => s.name ?? s.title).filter(Boolean),
    experience: (p.experience ?? []).map((e) => ({
      title: e.position ?? e.title, company: e.companyName,
      period: e.duration ?? "", description: e.description ?? "",
    })),
    education: (p.education ?? []).map((e) => ({ school: e.title, degree: e.degree ?? "" })),
    certifications: (p.certifications ?? []).map((c) => c.title).filter(Boolean),
    languages: (p.languages ?? []).map((l) => l.name ?? l.title).filter(Boolean),
  };
}
