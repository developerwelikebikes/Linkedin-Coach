// API layer. Every screen talks to the backend only through `api`.
//
// Mock mode (default until the backend is ready) runs a fake backend in the
// browser (mock.js). Switch with ?mock=0 (real backend) or ?mock=1 (mock).
// The choice is remembered in localStorage.
//
// Response shapes are documented in static/README.md. They follow the API
// table in tasks/plan.md.

(function () {
  const params = new URLSearchParams(location.search);
  if (params.has("mock")) localStorage.setItem("lc_mock", params.get("mock") === "0" ? "0" : "1");
  const MOCK = localStorage.getItem("lc_mock") !== "0";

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
    map: () => http("GET", `/api/events/${EVENT_ID}/map`),
    person: (id) => http("GET", `/api/people/${id}`),
    sendNote: (id, text) => http("POST", `/api/people/${id}/notes`, { text }),
    leave: () => http("DELETE", "/api/me"),
  };

  window.ApiError = ApiError;
  window.api = MOCK ? window.createMockApi(EVENT_ID, ApiError) : real;
  window.api.isMock = MOCK;
  window.api.eventId = EVENT_ID;
})();
