// "Offline coach": simple keyword rules used when Claude is not available
// (no key, no network, bad JSON). Keeps the demo alive. Uses only facts
// from the person's own data, never invents experience or skills.
export const STOP = new Set(("about above after again also and any are because been before being below between both but can could did does doing down during each few for from further had has have having her here hers him his how into its itself just more most must our ours out over own same she should some such than that the their theirs them then there these they this those through under until very was were what when where which while who whom why will with would you your yours you're we're wir und der die das mit für ein eine einen bei auf ist sind von zu im in den dem des als auch oder nicht wie team work working role job looking join company experience years year new strong good great opening open manager nice have love lead grow local store shop munich team").split(/\s+/));

export const words = (t) => (String(t ?? "").toLowerCase().match(/[a-zäöüß][a-zäöüß+#.\-]{2,}/g) ?? []).map((w) => w.replace(/[.\-]+$/, "")).filter((w) => w.length > 2);

export function personText(p) {
  const pr = p.profile ?? {};
  const q = p.quiz ?? {};
  return [
    pr.headline, pr.about, pr.industry, pr.topSkills, (pr.skills ?? []).join(" "),
    (pr.experience ?? []).map((e) => `${e.title} ${e.company} ${e.description}`).join(" "),
    (pr.interests ?? []).map((i) => (typeof i === "string" ? i : i?.name ?? "")).join(" "),
    q.voice, Object.values(q.answers ?? {}).join(" "),
  ].filter(Boolean).join(" ");
}

function keywords(text, n = 15) {
  const freq = new Map();
  for (const w of words(text)) if (!STOP.has(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}

const title = (w) => w.charAt(0).toUpperCase() + w.slice(1);

export function offlineScore(me, ad) {
  const mine = new Set(words(personText(me)));
  const want = keywords(`${ad.title} ${ad.title} ${ad.text}`);
  const have = want.filter((w) => mine.has(w));
  const company = new Set(words(ad.company));
  const missing = want.filter((w) => !mine.has(w) && !company.has(w));
  const before = Math.min(85, 30 + Math.round((50 * have.length) / Math.max(1, want.length)));
  const pr = me.profile ?? {};
  const suggestions = [];
  const top = have.slice(0, 3).map(title);
  if (top.length) {
    suggestions.push({ id: "s1", section: "headline", current: pr.headline || "(empty)",
      suggested: `${pr.headline || me.quiz?.answers?.now || "Open to new roles"} | ${top.join(" · ")}`,
      why: `The ad asks for ${top.join(", ")}. You have it, so say it in the first line recruiters see.`, points: 6 });
    suggestions.push({ id: "s2", section: "about", current: (pr.about || "(empty)").slice(0, 140),
      suggested: `I'm open to roles like ${ad.title}. What I bring: ${top.join(", ")}.`,
      why: "Recruiters read the first two lines of About. Make your goal clear.", points: 5 });
  }
  const skillList = new Set((pr.skills ?? []).map((s) => s.toLowerCase()));
  const addSkills = have.filter((w) => !skillList.has(w)).slice(0, 4).map(title);
  if (addSkills.length) {
    suggestions.push({ id: "s3", section: "skills", current: (pr.skills ?? []).slice(0, 5).join(", ") || "(none)",
      suggested: `Add: ${addSkills.join(", ")}`, why: "These words are in the ad and in your own story, but not in your skills list.", points: 4 });
  }
  const after = Math.min(100, before + suggestions.reduce((s, x) => s + x.points, 0));
  return {
    score_before: before, score_after: after, suggestions,
    skills_to_build: missing.slice(0, 4).map(title),
    next_steps: missing.slice(0, 3).map((w, i) => ({
      type: ["course", "workshop", "event"][i], title: `${["Short course", "Hands-on workshop", "Meetup"][i]}: ${title(w)}`,
      why: `"${w}" is in the ad and not yet in your profile.`,
    })),
  };
}

export function offlineMatches(me, others) {
  const mine = new Set(words(personText(me)));
  const scored = others.map((o) => {
    const theirs = new Set(words(personText(o) + " " + o.job_ads.map((j) => `${j.title} ${j.text}`).join(" ")));
    const common = [...theirs].filter((w) => mine.has(w) && !STOP.has(w));
    const roleBonus = (me.role === "seeking" && o.role === "hiring") || (me.role === "hiring" && o.role === "seeking") ? 25 : 0;
    return { o, common, score: Math.min(99, 30 + roleBonus + common.length * 4) };
  }).sort((a, b) => b.score - a.score).slice(0, 5);

  return scored.map(({ o, common, score }, i) => {
    const pr = o.profile ?? {};
    const q = o.quiz?.answers ?? {};
    const ad = o.job_ads[0];
    const inCommon = common.slice(0, 3).map(title);
    return {
      id: o.id, rank: i + 1, score,
      card: {
        who: pr.headline || q.now || o.display_name || "Guest",
        company: pr.experience?.[0]?.company ?? ad?.company ?? "",
        top_interests: keywords(personText(o), 3).map(title),
        looking_for: q.looking || (o.role === "hiring" ? "Candidates for their open role" : o.role === "seeking" ? "A new job" : "Good contacts"),
        job_ad: ad?.title ?? null,
        in_common: inCommon,
        openers: [
          ad ? `What does a great first year look like in the ${ad.title} role?` : `What brought you to this event?`,
          inCommon[0] ? `I saw we both care about ${inCommon[0]}. How do you use it?` : `What are you working on right now?`,
          `Who else here should I meet?`,
        ],
        linkedin_note: `Hi ${o.display_name?.split(" ")[0] ?? ""}, great to meet you at the event${inCommon[0] ? ` – nice to find someone else into ${inCommon[0]}` : ""}. Let's stay in touch!`.slice(0, 300),
      },
    };
  });
}

export function offlineGoingPost(me, event) {
  const tag = event.hashtag ? (event.hashtag.startsWith("#") ? event.hashtag : `#${event.hashtag}`) : "";
  const pr = me.profile ?? {};
  const why = { hiring: "I'm hiring and would love to meet great people", seeking: "I'm looking for my next role", networking: "I'm here to meet new people" }[me.role];
  return {
    text: `I'm going to ${event.name}! ${why}.${pr.headline ? ` A bit about me: ${pr.headline}.` : ""}\n\nMeet me there – say hi if you see me.${event.luma_url ? `\n${event.luma_url}` : ""}`,
    tags: [tag, "#networking", "#Munich"].filter(Boolean),
    picture_idea: "A selfie at the venue entrance holding your phone with the event page.",
  };
}

export function offlineFollowUp(me, other, card) {
  const first = other.display_name?.split(" ")[0] ?? "";
  return `Hi ${first}, thanks for the talk today${card?.in_common?.[0] ? ` about ${card.in_common[0]}` : ""}! ${me.role === "seeking" && card?.job_ad ? `I'm very interested in the ${card.job_ad} role – could we continue the conversation this week?` : "I'd be happy to stay in touch and help where I can."} Best, ${me.display_name ?? ""}`.trim();
}

// ---------- profile tips without a job ad: goal + target + upcoming events ----------
const GOAL_LINE = {
  seeking: (t) => `Open to ${t || "new roles"}`,
  hiring: (t) => `Hiring${t ? `: ${t}` : ""}`,
  networking: (t) => (t ? `Let's talk about ${t}` : "Happy to connect"),
};

/** Rule-based profile tips, used when Claude is not available. Only uses the person's own words. */
export function offlineProfileTips(p, events = []) {
  const pr = p.profile ?? {};
  const q = p.quiz?.answers ?? {};
  const goal = p.goal ?? "networking";
  const target = (p.target ?? q.future ?? "").trim();
  const mine = new Set(words(personText(p)));
  const skills = pr.skills ?? [];
  const top = (skills.length ? skills : String(q.skills ?? "").split(/[,;]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 3);
  const headline = pr.headline || q.now || "";
  const goalLine = GOAL_LINE[goal](target);
  const targetWords = words(target).filter((w) => !STOP.has(w) && w.length > 3);
  const shows = (txt) => targetWords.some((w) => words(txt).includes(w));

  const checks = {
    photo: !!(pr.photo || p.selfie), headline: headline.length > 10, about: (pr.about ?? "").length > 200,
    skills: skills.length >= 5, experience: (pr.experience ?? []).length > 0,
    goal: !target || shows(`${headline} ${pr.about ?? ""}`),
  };
  const weight = { photo: 10, headline: 20, about: 20, skills: 15, experience: 15, goal: 20 };
  const before = Object.entries(checks).reduce((s, [k, ok]) => s + (ok ? weight[k] : 0), 0);

  const s = [];
  if (!checks.goal || !headline.includes(goalLine)) s.push({ id: "t1", section: "headline", current: headline || "(empty)",
    suggested: [headline || "Your role", top.length ? top.join(" · ") : null, goalLine].filter(Boolean).join(" | "),
    why: `People decide in one line. Say what you do and what you want: ${goalLine.toLowerCase()}.`, points: checks.goal ? 5 : weight.goal });
  if (!checks.about) s.push({ id: "t2", section: "about", current: (pr.about || "(empty)").slice(0, 140),
    suggested: `${headline ? `I work as ${headline}.` : ""} ${top.length ? `What I'm good at: ${top.join(", ")}.` : ""} ${goalLine}.`.trim(),
    why: "Only the first two lines of About show. Put your goal there.", points: weight.about });
  if (!checks.skills) {
    const add = [...new Set(words(`${q.skills ?? ""} ${q.interests ?? ""} ${(pr.experience ?? []).map((e) => e.title).join(" ")}`))]
      .filter((w) => !STOP.has(w) && !skills.some((x) => x.toLowerCase() === w)).slice(0, 4).map(title);
    if (add.length) s.push({ id: "t3", section: "skills", current: skills.slice(0, 5).join(", ") || "(none)",
      suggested: `Add: ${add.join(", ")}`, why: "You named these yourself. Listed skills are what search and recruiters filter on.", points: weight.skills });
  }
  if (!checks.photo) s.push({ id: "t4", section: "photo", current: "(no photo)", suggested: "Add a clear, friendly face photo",
    why: "People at the event need to recognise you.", points: weight.photo });
  if (goal === "seeking") s.push({ id: "t5", section: "open_to_work", current: "(unknown)",
    suggested: `Turn on "Open to work" for recruiters only, with the role: ${target || "the role you want"}`,
    why: "Recruiters filter on it. 'Recruiters only' keeps it private from your current employer.", points: 0 });

  const after = Math.min(100, before + s.reduce((n, x) => n + x.points, 0));
  return {
    score_before: before, score_after: after, suggestions: s.slice(0, 5),
    skills_to_build: targetWords.filter((w) => !mine.has(w)).slice(0, 4).map(title),
    pitch: `Hi, I'm ${(p.display_name ?? "").split(" ")[0] || "…"}${headline ? `, ${headline}` : ""}. ${goalLine}${top.length ? `, especially around ${top.slice(0, 2).join(" and ")}` : ""}.`,
    event_tips: events.slice(0, 3).map((e) => ({ event_id: e.id,
      tip: goal === "hiring" ? "Bring the job link as a QR code and say the role in your first sentence."
        : goal === "seeking" ? `Ask the hosts who is hiring. Lead with: ${goalLine}.`
        : "Pick two people from the guest list and ask what they are building." })),
  };
}
