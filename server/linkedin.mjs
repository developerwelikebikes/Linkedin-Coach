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

  return toProfile(p);
}

/** Map the actor's output to the small profile we keep (checked against a real run). */
export function toProfile(p) {
  const txt = (v) => (typeof v === "string" ? v : v?.name ?? v?.title ?? "");
  return {
    name: [p.firstName, p.lastName].filter(Boolean).join(" "),
    headline: p.headline ?? "",
    about: p.about ?? "",
    photo: p.photo ?? p.profilePicture?.url ?? null,
    location: p.location?.linkedinText ?? "",
    industry: txt(p.industry),
    // interests come as groups: [{ interestName, elements: [{ title }] }]
    interests: (p.interests ?? []).flatMap((g) => (g.elements ?? [g]).map(txt)).filter(Boolean).slice(0, 12),
    topSkills: Array.isArray(p.topSkills) ? p.topSkills.join(", ") : p.topSkills ?? "",
    skills: (p.skills ?? []).map(txt).filter(Boolean),
    experience: (p.experience ?? []).map((e) => ({
      title: e.position ?? e.title ?? "", company: e.companyName ?? "",
      period: e.duration ?? "", description: e.description ?? "",
    })),
    education: (p.education ?? []).map((e) => ({
      school: e.schoolName ?? e.title ?? "", degree: [e.degree, e.fieldOfStudy].filter(Boolean).join(", "),
    })),
    certifications: (p.certifications ?? []).map(txt).filter(Boolean),
    languages: (p.languages ?? []).map(txt).filter(Boolean),
  };
}
