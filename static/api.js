// API layer. Every screen talks to the backend only through `api`.
//
// The real backend is the default now. Mock mode runs a fake backend in the
// browser (mock.js) for offline design work: ?mock=1 turns it on, ?mock=0 off.
// The choice is remembered in localStorage.
//
// Response shapes are documented in static/README.md. They follow the API
// table in tasks/plan.md.

(function () {
  const params = new URLSearchParams(location.search);
  if (params.has("mock")) localStorage.setItem("lc_mock", params.get("mock") === "0" ? "0" : "1");
  const MOCK = localStorage.getItem("lc_mock") === "1";

  const EVENT_ID = Number(params.get("event") || localStorage.getItem("lc_event") || 1);
  localStorage.setItem("lc_event", String(EVENT_ID));

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  async function http(method, path, body) {
    const opts = { method, credentials: "same-origin", headers: {} };
    if (body instanceof FormData) {
      opts.body = body;
    } else if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const j = await res.json();
        msg = j.detail || msg;
      } catch (_) {}
      throw new ApiError(res.status, typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    if (res.status === 204) return null;
    const type = res.headers.get("content-type") || "";
    return type.includes("application/json") ? res.json() : res.blob();
  }

  let lastMap = null;
  const real = {
    join: (form) => http("POST", `/api/events/${EVENT_ID}/join`, form),
    me: () => http("GET", "/api/me"),
    answers: (answers) => http("POST", "/api/me/answers", { answers }),
    // Claude has no text-to-speech, so questions are read by the browser's voice.
    // Return `/api/me/questions/${i}/audio` here if the backend ever serves mp3s.
    questionAudioUrl: () => null,
    // What someone said on the Join page → form fields. The backend asks Claude.
    // Until that endpoint exists (404/405/501) the browser's keyword rules fill in.
    parseIntro: async (text) => {
      try {
        return await http("POST", "/api/intro/parse", { text });
      } catch (e) {
        if ([404, 405, 501].includes(e.status)) return window.Voice.parseIntroLocal(text);
        throw e;
      }
    },
    transcribe: (blob, filename) => {
      const fd = new FormData();
      fd.append("file", blob, filename);
      return http("POST", "/api/voice/transcribe", fd);
    },
    profile: () => http("GET", "/api/me/profile"),
    accept: (id) => http("POST", `/api/me/suggestions/${id}/accept`),
    ignore: (id) => http("POST", `/api/me/suggestions/${id}/ignore`),
    // The backend puts match_rank on each person and sends unread_from as {id, name};
    // the map screen reads a matches list and {person_id, count, name}.
    map: async () => {
      const m = await http("GET", `/api/events/${EVENT_ID}/map`);
      m.matches = m.matches || m.people.filter((p) => p.match_rank).map((p) => ({ person_id: p.id, rank: p.match_rank, reason: p.reason || "" }));
      m.unread_from = (m.unread_from || []).map((u) => ({ person_id: u.person_id ?? u.id, name: u.name, count: u.count ?? 1 }));
      return (lastMap = m);
    },
    // The backend sends { about, icebreaker, notes }; the person card reads a flat shape.
    person: async (id) => {
      const c = await http("GET", `/api/people/${id}`);
      const a = c.about || {};
      const onMap = ((lastMap && lastMap.people) || []).find((p) => p.id === id) || {};
      return {
        id, name: a.name, intent: a.intent, background: a.background || [], is_sample: a.is_sample,
        job_ad: a.job_ad,
        summary: { headline: a.headline, company: a.company, interests: a.interests || [], looking_for: a.looking_for },
        match: c.icebreaker ? { rank: onMap.match_rank, reason: onMap.reason || "", icebreaker: c.icebreaker } : null,
        notes: c.notes || [],
      };
    },
    sendNote: (id, text) => http("POST", `/api/people/${id}/notes`, { text }),
    leave: () => http("DELETE", "/api/me"),
  };

  // Demo: /?login=<token> signs this phone in as a seeded person (needs DEV_LOGIN=1),
  // then reloads without the token, so the link from seed.py opens the app directly.
  if (!MOCK && params.has("login")) {
    const token = params.get("login");
    params.delete("login");
    const clean = location.pathname + (params.toString() ? `?${params}` : "");
    fetch(`/api/dev/login/${encodeURIComponent(token)}`, { credentials: "same-origin" })
      .finally(() => location.replace(clean));
    window.__lcLoggingIn = true;
  }

  window.ApiError = ApiError;
  window.api = MOCK ? window.createMockApi(EVENT_ID, ApiError) : real;
  window.api.isMock = MOCK;
  window.api.eventId = EVENT_ID;
})();
