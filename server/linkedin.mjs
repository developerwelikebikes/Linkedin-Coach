// Reads ONE person's OWN public LinkedIn profile, only after they agreed.
// Apify actor harvestapi/linkedin-profile-scraper (no cookies, ~$0.004 per profile).
// The Apify dataset is deleted right after reading so Apify does not keep the data.
//
// Field names below were checked against two real runs on 2026-12-10 (a profile with
// 0 skills and one with 64). Note: the actor OMITS a section entirely when the person
// has nothing in it — `skills`, `topSkills`, `certifications` and `languages` are simply
// absent rather than empty, so every read below must tolerate undefined.
import { runActor } from "./apify.mjs";

const ACTOR = "harvestapi~linkedin-profile-scraper";
const MODE = "Profile details no email ($4 per 1k)";

// Interest groups LinkedIn returns. "Top Voices" is a list of PEOPLE the person
// follows, so including it made someone's interests read "Narendra Modi".
const PERSON_INTEREST_GROUPS = new Set(["top voices", "people"]);

export function cleanLinkedInUrl(url) {
  const m = String(url).trim().match(/^(?:https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]+)\/?/i);
  return m ? `https://www.linkedin.com/in/${m[2]}` : null;
}

export async function fetchLinkedInProfile(url) {
  const items = await runActor(ACTOR, { profileScraperMode: MODE, queries: [url] },
    { maxChargeUsd: 0.05, waitSecs: 60 });
  const p = items[0];
  if (!p) throw new Error("Profile not found or not public");
  return toProfile(p);
}

/** Map the actor's output to the small profile we keep (checked against real runs). */
export function toProfile(p) {
  const txt = (v) => (typeof v === "string" ? v : v?.name ?? v?.title ?? "");
  // startDate/endDate come as { year, text }; "2000 – Present" beats "27 yrs"
  const span = (e) => {
    const a = e.startDate?.text ?? e.startDate?.year, b = e.endDate?.text ?? e.endDate?.year;
    return [a, b].filter(Boolean).join(" – ") || e.duration || "";
  };

  return {
    name: [p.firstName, p.lastName].filter(Boolean).join(" "),
    headline: p.headline ?? "",
    about: p.about ?? "",
    photo: p.photo ?? p.profilePicture?.url ?? null,
    location: p.location?.linkedinText ?? "",
    city: p.location?.parsed?.city ?? "",
    country: p.location?.parsed?.country ?? "",
    industry: txt(p.industry),

    // interests come as groups: [{ interestName, elements: [{ title }] }]
    interests: (p.interests ?? [])
      .filter((g) => !PERSON_INTEREST_GROUPS.has(String(g?.interestName ?? "").toLowerCase()))
      .flatMap((g) => (g.elements ?? [g]).map(txt)).filter(Boolean).slice(0, 12),
    // kept separately so the AI can tell a followed company from a followed person
    interestGroups: (p.interests ?? []).map((g) => ({
      group: g.interestName ?? "",
      items: (g.elements ?? []).map(txt).filter(Boolean).slice(0, 8),
    })).filter((g) => g.items.length),

    topSkills: Array.isArray(p.topSkills) ? p.topSkills.join(", ") : p.topSkills ?? "",
    skills: (p.skills ?? []).map(txt).filter(Boolean),
    experience: (p.experience ?? []).map((e) => ({
      title: e.position ?? e.title ?? "", company: e.companyName ?? "",
      period: span(e), duration: e.duration ?? "", description: e.description ?? "",
    })),
    education: (p.education ?? []).map((e) => ({
      school: e.schoolName ?? e.title ?? "", degree: [e.degree, e.fieldOfStudy].filter(Boolean).join(", "),
      period: e.period ?? "",
    })),
    certifications: (p.certifications ?? []).map(txt).filter(Boolean),
    languages: (p.languages ?? []).map(txt).filter(Boolean),

    // LinkedIn's own signals for why this person is here. The app asks in a quiz
    // too; these let the backend pre-select the role instead of guessing.
    openToWork: p.openToWork ?? null,
    hiring: p.hiring ?? null,

    linkedinUrl: p.linkedinUrl ?? null,
    publicIdentifier: p.publicIdentifier ?? null,
    websites: Array.isArray(p.websites) ? p.websites : [],
    followerCount: p.followerCount ?? null,
    // counts of the sections the actor did not return in full, so the coach can say
    // "you have no skills listed" instead of silently seeing an empty list
    sectionTotals: p.sectionTotals ?? null,
  };
}

/**
 * LinkedIn's own flags, as a role suggestion for the ROLES enum in index.mjs
 * ("hiring" | "seeking" | "networking"). null when the person set neither flag,
 * which is the common case — treat it as "ask the quiz", not as "networking".
 */
export function roleFromProfile(profile) {
  if (profile?.hiring) return "hiring";
  if (profile?.openToWork) return "seeking";
  return null;
}
