// Fake backend for building the frontend before the real API is ready.
// Same functions and response shapes as the real API (see README.md).
//
// The fake database lives in localStorage, so two tabs share it: open one tab
// as Hans and another with ?as=anna to see Notes arrive on "Anna's phone".
// Which person a tab is stays in sessionStorage (the real app uses a cookie).
// Reset everything with ?reset=1.

window.createMockApi = function (EVENT_ID, ApiError) {
  const DB_KEY = "lc_mock_db_v1";
  const ME_KEY = "lc_mock_me";
  const SCRAPE_MS = 3000;
  const THINK_MS = 3000;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const latency = () => wait(150 + Math.random() * 250);
  const now = () => new Date().toISOString();

  // ---------- seed ----------

  const ANNA_AD =
    "Bike mechanic at BikeCo (Munich). You repair and service city bikes and e-bikes, " +
    "diagnose e-bike systems (Bosch, Shimano Steps) and advise customers in the shop. " +
    "2+ years of hands-on bike experience. German or English.";

  function person(id, name, intent, background, summary, extra) {
    return Object.assign(
      {
        id, event_id: EVENT_ID, name, intent, background, summary,
        job_ad: null, is_sample: true, status: "ready", questions: [], answers: [],
        linkedin_url: null, created_at: now(),
      },
      extra || {}
    );
  }

  function seed() {
    const people = [
      person(1, "Anna Weber", "recruiter", ["b2c"], {
        headline: "Workshop lead at BikeCo",
        company: "BikeCo",
        about: "I run the workshop at BikeCo, a 30-person bike shop in Munich. We are growing our e-bike service.",
        interests: ["E-bikes", "Urban mobility", "Team building"],
        looking_for: "A bike mechanic who loves e-bikes and talking to customers.",
      }, { job_ad: ANNA_AD }),
      person(2, "Jonas Keller", "recruiter", ["b2b"], {
        headline: "Sales director at SolarTec",
        company: "SolarTec",
        about: "SolarTec installs solar panels for small companies in Bavaria.",
        interests: ["Solar energy", "B2B sales", "Climbing"],
        looking_for: "A junior sales person for our B2B team.",
      }, { job_ad: "Junior B2B sales at SolarTec. You call small companies, run demos and close deals. Sales experience is a plus." }),
      person(3, "Max Huber", "recruiter", ["b2b"], {
        headline: "CTO at AppWerk",
        company: "AppWerk",
        about: "We build apps for the Mittelstand.",
        interests: ["TypeScript", "Product design", "Cycling"],
        looking_for: "A frontend developer who can ship fast.",
      }, { job_ad: "Frontend developer at AppWerk. React and TypeScript, 3+ years." }),
      person(4, "Lukas Brandt", "partner_seeker", ["b2b"], {
        headline: "Founder of WerkstattOS",
        company: "WerkstattOS",
        about: "Booking and repair software for small workshops.",
        interests: ["SaaS", "Workshops", "Mittelstand"],
        looking_for: "Workshops and shops to pilot our software.",
      }),
      person(5, "Elena Popescu", "partner_seeker", ["b2c", "new_in_germany"], {
        headline: "Owner of Café Lumen",
        company: "Café Lumen",
        about: "A café and community space in Schwabing.",
        interests: ["Coffee", "Local events", "Community"],
        looking_for: "Local partners for events and catering.",
      }),
      person(6, "Mehmet Yılmaz", "job_seeker", ["new_in_germany"], {
        headline: "Data analyst, new in Munich",
        company: "",
        about: "Five years of data analysis in Istanbul, moved to Munich this year.",
        interests: ["Data", "Football", "Python"],
        looking_for: "A data analyst job in a small company.",
      }),
      person(7, "Sofia Rossi", "networker", ["student"], {
        headline: "Master's student, Management at TUM",
        company: "TUM",
        about: "Interested in sustainable business models.",
        interests: ["Sustainability", "Startups", "Bikes"],
        looking_for: "People working on sustainable mobility.",
      }),
      person(8, "Tom Fischer", "job_seeker", [], {
        headline: "Software developer",
        company: "",
        about: "Backend developer looking for a new team.",
        interests: ["Python", "APIs", "Running"],
        looking_for: "A developer role in a product team.",
      }),
      person(9, "Aylin Demir", "networker", ["b2b"], {
        headline: "Founder of a small marketing agency",
        company: "Demir Digital",
        about: "We help local shops get found online.",
        interests: ["Marketing", "Local business", "LinkedIn"],
        looking_for: "Small businesses that want more visibility.",
      }),
      person(10, "Clara Novak", "job_seeker", ["student"], {
        headline: "UX design student",
        company: "",
        about: "Finishing my bachelor's in interaction design.",
        interests: ["UX", "Accessibility", "Illustration"],
        looking_for: "A UX internship.",
      }),
    ];
    return {
      event: { id: EVENT_ID, name: "Claude Impact Lab Munich", city: "Munich" },
      people,
      suggestions: [],
      matches: [],
      notes: [],
      next_id: 100,
    };
  }

  const params = new URLSearchParams(location.search);
  if (params.has("reset")) {
    localStorage.removeItem(DB_KEY);
    sessionStorage.removeItem(ME_KEY);
  }

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(DB_KEY));
      if (d && d.people) return d;
    } catch (_) {}
    const d = seed();
    save(d);
    return d;
  }
  function save(d) {
    localStorage.setItem(DB_KEY, JSON.stringify(d));
  }

  function meOrThrow(d) {
    const id = Number(sessionStorage.getItem(ME_KEY));
    const me = d.people.find((p) => p.id === id);
    if (!me) throw new ApiError(401, "Not joined");
    return me;
  }

  const jobAds = (d) =>
    d.people.filter((p) => p.intent === "recruiter" && p.job_ad).map((p) => ({ id: p.id, text: p.job_ad, recruiter: p.name, company: (p.summary || {}).company || "" }));

  // ---------- fake "AI" ----------

  function questionsFor(me) {
    const q = {
      job_seeker: ["What kind of job are you looking for next?", "What are you best at, in one or two sentences?"],
      recruiter: ["Who would be your dream hire for this job?", "What makes your company a great place to work?"],
      partner_seeker: ["What kind of partner are you looking for?", "What can you offer a partner?"],
      networker: ["What do you want to get out of this event?", "Which topics could you talk about for hours?"],
    }[me.intent];
    return me.linkedin_url ? q : q; // the real Coach asks fewer if LinkedIn answers them
  }

  function buildProfile(d, me) {
    const ads = jobAds(d);
    const fit = (adId) => (d.people.find((p) => p.id === adId) || {}).name === "Anna Weber";
    const pts = (big, small) => ads.map((a) => ({ job_ad_id: a.id, points: fit(a.id) ? big : small }));
    const isSeeker = me.intent === "job_seeker";
    const sugg = {
      job_seeker: [
        ["headline", "Bike mechanic & e-bike specialist | 6 years in bike retail | Repairs, diagnostics, customer advice", pts(12, 3)],
        ["about", "Rewrite your About in 3 short lines: what you fix, which e-bike systems you know, and that you enjoy helping customers choose the right bike.", pts(10, 2)],
        ["skills", "Add these skills: E-bike diagnostics, Bosch eBike systems, Shimano Steps, Customer service.", pts(7, 1)],
        ["experience", "Add a number to your current job, for example \"Serviced 40+ bikes a week\".", pts(4, 1)],
      ],
      recruiter: [
        ["headline", `Hiring: ${me.job_ad ? me.job_ad.split(".")[0] : "new team members"} | ${(me.summary || {}).company || "our team"}`, []],
        ["about", "Start your About with one line on why people love working with you.", []],
      ],
      partner_seeker: [
        ["headline", "Add \"Open to partnerships\" and the kind of partner you want to your headline.", []],
        ["about", "Say in one line what a partner gets from working with you.", []],
      ],
      networker: [
        ["headline", "Put your main topic first in your headline, so people know what to talk to you about.", []],
        ["skills", "Add your top 3 interests as skills, so the right people find you.", []],
      ],
    }[me.intent];

    me.summary = {
      headline: me.linkedin_url ? "Bike mechanic, 6 years in bike retail" : `${me.name}`,
      company: me.linkedin_url ? "Radhaus München" : "",
      about: (me.answers || []).join(" ") || "Joined the event today.",
      interests: me.intent === "job_seeker" ? ["E-bikes", "Repairs", "Cycling"] : ["Networking", "Munich", "AI"],
      looking_for: (me.answers || [])[0] || "",
    };
    me.scores = isSeeker ? ads.map((a) => ({ job_ad_id: a.id, before: fit(a.id) ? 48 : 15 + (a.id % 3) * 4 })) : [];
    d.suggestions = d.suggestions.filter((s) => s.person_id !== me.id);
    for (const [field, text, points] of sugg) {
      d.suggestions.push({ id: d.next_id++, person_id: me.id, field, text, points: isSeeker ? points : [], state: "open" });
    }
  }

  const COMMON = {
    "Anna Weber": ["You both know bikes inside out.", ["Ask how BikeCo's e-bike service has grown this year.", "Tell her about the hardest e-bike repair you have done.", "Ask what a normal day in her workshop looks like."]],
  };

  function makeMatches(d, me) {
    const others = d.people.filter((p) => p.id !== me.id && p.status === "ready");
    const score = (o) => {
      let s = 0;
      if (me.intent === "job_seeker" && o.intent === "recruiter") s += o.name === "Anna Weber" ? 100 : 40;
      if (me.intent === "recruiter" && o.intent === "job_seeker") s += o.summary && /bike/i.test(o.summary.headline + " " + o.summary.about + " " + (o.answers || []).join(" ")) ? 100 : 40;
      if (me.intent === "partner_seeker" && (o.intent === "partner_seeker" || o.background.some((b) => b === "b2b" || b === "b2c"))) s += 50;
      if (me.intent === "networker" && o.intent === "networker") s += 50;
      s += o.background.filter((b) => me.background.includes(b)).length * 10;
      s += (o.id * 7) % 5; // stable tie-break
      return s;
    };
    const top = others.sort((a, b) => score(b) - score(a)).slice(0, 3);
    return top.map((o, i) => {
      const [common, starters] = COMMON[o.name] && me.intent === "job_seeker"
        ? COMMON[o.name]
        : [`You are both here for ${o.intent === me.intent ? "the same reason" : "people like each other"}.`, [
            `Ask ${o.name.split(" ")[0]} what brought them to the Impact Lab.`,
            `Ask about ${((o.summary || {}).interests || [])[0] || "their work"}.`,
            `Tell them in one line what you are looking for today.`,
          ]];
      const reason = o.intent === "recruiter" && me.intent === "job_seeker"
        ? `${o.summary.company} is hiring, and your profile fits their job ad.`
        : o.intent === "job_seeker" && me.intent === "recruiter"
          ? `${o.name.split(" ")[0]} is looking for a job that fits your ad.`
          : `${(o.summary || {}).looking_for || "You could help each other."}`;
      return {
        person_id: me.id, other_id: o.id, rank: i + 1, reason,
        icebreaker: {
          common,
          starters,
          note_draft: `Hi ${o.name.split(" ")[0]}, I'm ${me.name.split(" ")[0]}. The coach says we should talk. ${me.intent === "job_seeker" && o.intent === "recruiter" ? "I saw your job ad and I'd love to hear more about it." : "Do you have 5 minutes later?"} Where can I find you?`,
        },
      };
    });
  }

  function computeAllMatches(d) {
    const live = d.people.filter((p) => !p.is_sample && p.status === "ready");
    d.matches = d.matches.filter((m) => !live.some((p) => p.id === m.person_id));
    for (const p of live) d.matches.push(...makeMatches(d, p));
  }

  // Move a person along scraping → asking → thinking → ready, on a timer.
  function tick(d) {
    let changed = false;
    for (const p of d.people) {
      if (p.is_sample || !p._t) continue;
      const age = Date.now() - p._t;
      if (p.status === "scraping" && age > SCRAPE_MS) {
        p.status = "asking";
        p.questions = questionsFor(p);
        p._t = Date.now();
        changed = true;
      } else if (p.status === "thinking" && age > THINK_MS) {
        buildProfile(d, p);
        p.status = "ready";
        p._t = Date.now();
        computeAllMatches(d);
        changed = true;
      }
    }
    if (changed) save(d);
  }

  function scoresWithAfter(d, me) {
    const accepted = d.suggestions.filter((s) => s.person_id === me.id && s.state === "accepted");
    return (me.scores || []).map((sc) => {
      const add = accepted.reduce((sum, s) => sum + ((s.points.find((p) => p.job_ad_id === sc.job_ad_id) || {}).points || 0), 0);
      return { job_ad_id: sc.job_ad_id, before: sc.before, after: Math.min(100, sc.before + add) };
    });
  }

  const meView = (me) => ({
    id: me.id, event_id: me.event_id, name: me.name, intent: me.intent, background: me.background,
    status: me.status, questions: me.status === "asking" ? me.questions : me.questions,
  });

  // ?as=anna → act as a seeded person (like the real /api/dev/login/{token})
  if (params.has("as")) {
    const d = load();
    const who = params.get("as").toLowerCase();
    const p = d.people.find((x) => x.name.toLowerCase().startsWith(who));
    if (p) {
      p.is_sample = false; // a person with the app open is real
      sessionStorage.setItem(ME_KEY, String(p.id));
      computeAllMatches(d);
      save(d);
    }
  }

  // ---------- the API ----------

  return {
    async join(form) {
      await latency();
      if (!form.name || !form.intent || form.consent !== true) throw new ApiError(422, "Name, intent and consent are required");
      const d = load();
      const id = d.next_id++;
      d.people.push({
        id, event_id: EVENT_ID, name: form.name.trim(), intent: form.intent, background: form.background || [],
        job_ad: form.intent === "recruiter" ? form.job_ad || null : null,
        linkedin_url: form.linkedin_url || null, is_sample: false,
        status: "scraping", questions: [], answers: [], summary: null, scores: [],
        created_at: now(), _t: Date.now(),
      });
      save(d);
      sessionStorage.setItem(ME_KEY, String(id));
      return { id, event_id: EVENT_ID, status: "scraping" };
    },

    async me() {
      await latency();
      const d = load();
      tick(d);
      return meView(meOrThrow(load()));
    },

    async answers(answers) {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      me.answers = answers;
      me.status = "thinking";
      me._t = Date.now();
      save(d);
      return { status: "thinking" };
    },

    questionAudioUrl: () => null, // the browser's voice reads the questions

    async parseIntro(text) {
      await wait(600); // about as long as a quick Claude call
      return window.Voice.parseIntroLocal(text);
    },

    async transcribe() {
      await wait(900);
      const d = load();
      const me = meOrThrow(d);
      const canned = {
        job_seeker: ["I'm looking for a job as a bike mechanic, ideally with e-bikes.", "I'm good at finding what's wrong with a bike fast, and explaining it to customers."],
        recruiter: ["Someone who loves fixing things and talking to people.", "We're a small, friendly team and we train people well."],
        partner_seeker: ["A company that works with small shops.", "Our customers and our space."],
        networker: ["Meet people working on mobility.", "Startups and bikes."],
      }[me.intent];
      return { text: canned[(me.answers || []).length % 2] || canned[0] };
    },

    async profile() {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      return {
        suggestions: d.suggestions.filter((s) => s.person_id === me.id).map(({ person_id, ...s }) => s),
        scores: scoresWithAfter(d, me),
        job_ads: jobAds(d),
      };
    },

    async accept(id) {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      const s = d.suggestions.find((x) => x.id === id && x.person_id === me.id);
      if (!s) throw new ApiError(404, "No such suggestion");
      s.state = "accepted";
      if (s.field === "headline" && me.summary) me.summary.headline = s.text;
      save(d);
      return { scores: scoresWithAfter(d, me) };
    },

    async ignore(id) {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      const s = d.suggestions.find((x) => x.id === id && x.person_id === me.id);
      if (!s) throw new ApiError(404, "No such suggestion");
      s.state = "ignored";
      save(d);
      return { scores: scoresWithAfter(d, me) };
    },

    async map() {
      await latency();
      const d = load();
      tick(d);
      const d2 = load();
      const me = meOrThrow(d2);
      const unread = d2.notes.filter((n) => n.to_id === me.id && !n.read_at);
      const unreadFrom = [];
      for (const n of unread) {
        const u = unreadFrom.find((x) => x.person_id === n.from_id);
        if (u) u.count++;
        else unreadFrom.push({ person_id: n.from_id, name: (d2.people.find((p) => p.id === n.from_id) || {}).name || "Someone", count: 1 });
      }
      return {
        me_id: me.id,
        event: d2.event,
        people: d2.people.filter((p) => p.status === "ready").map((p) => ({ id: p.id, name: p.name, intent: p.intent, background: p.background, is_sample: p.is_sample })),
        matches: d2.matches.filter((m) => m.person_id === me.id).map((m) => ({ person_id: m.other_id, rank: m.rank })),
        unread_notes: unread.length,
        unread_from: unreadFrom,
      };
    },

    async person(id) {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      const p = d.people.find((x) => x.id === id && x.event_id === me.event_id);
      if (!p) throw new ApiError(404, "Not found");
      const m = d.matches.find((x) => x.person_id === me.id && x.other_id === id);
      const between = d.notes.filter((n) => (n.from_id === me.id && n.to_id === id) || (n.from_id === id && n.to_id === me.id));
      for (const n of between) if (n.to_id === me.id && !n.read_at) n.read_at = now();
      save(d);
      return {
        id: p.id, name: p.name, intent: p.intent, background: p.background, is_sample: p.is_sample,
        summary: p.summary, job_ad: p.job_ad,
        match: m ? { rank: m.rank, reason: m.reason, icebreaker: m.icebreaker } : null,
        notes: between.map(({ id, from_id, to_id, text, sent_at }) => ({ id, from_id, to_id, text, sent_at })),
      };
    },

    async sendNote(id, text) {
      await latency();
      const d = load();
      const me = meOrThrow(d);
      text = (text || "").trim();
      if (!text || text.length > 500) throw new ApiError(422, "A note is 1–500 characters");
      if (id === me.id) throw new ApiError(422, "You can't send a note to yourself");
      const n = { id: d.next_id++, event_id: EVENT_ID, from_id: me.id, to_id: id, text, sent_at: now(), read_at: null };
      d.notes.push(n);
      save(d);
      return { id: n.id, from_id: n.from_id, to_id: n.to_id, text: n.text, sent_at: n.sent_at };
    },

    async leave() {
      await latency();
      const d = load();
      const id = Number(sessionStorage.getItem(ME_KEY));
      const p = d.people.find((x) => x.id === id);
      if (p) {
        if (p.id > 10) d.people = d.people.filter((x) => x.id !== id);
        else p.is_sample = true; // a seeded person (?as=anna) goes back to being a sample
      }
      d.suggestions = d.suggestions.filter((s) => s.person_id !== id);
      d.notes = d.notes.filter((n) => n.from_id !== id && n.to_id !== id);
      computeAllMatches(d);
      d.matches = d.matches.filter((m) => m.person_id !== id);
      save(d);
      sessionStorage.removeItem(ME_KEY);
      return null;
    },
  };
};
