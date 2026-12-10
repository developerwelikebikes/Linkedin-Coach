// LinkedIn Coach frontend: plain JavaScript, no build step.
// Screens: Join form → Coach (voice questions) → Home (Profile + People map) → Person card.

(function () {
  const INTENTS = {
    recruiter: { label: "I'm hiring", short: "Hiring", icon: "💼" },
    job_seeker: { label: "I'm looking for a job", short: "Looking for a job", icon: "🔍" },
    partner_seeker: { label: "I'm looking for a business partner", short: "Looking for a partner", icon: "🤝" },
    networker: { label: "Just networking", short: "Networking", icon: "💬" },
  };
  const BACKGROUNDS = {
    b2b: "Small business (B2B)",
    b2c: "Small business (B2C)",
    new_in_germany: "New in Germany",
    student: "Student",
  };
  const FIELD_LABELS = { headline: "Headline", about: "About", skills: "Skills", experience: "Experience" };
  const MAP_POLL_MS = 3000;
  const STATUS_POLL_MS = 1200;

  const app = document.getElementById("app");
  const sheetRoot = document.getElementById("sheet-root");
  const toastEl = document.getElementById("toast");

  const state = {
    me: null,
    tab: null,
    map: null,
    mapKey: "",
    seenIds: new Set(),
    profile: null,
    shownScores: {},
    openPersonId: null,
    timers: [],
    coach: null,
  };

  // ---------- helpers ----------

  const esc = (v) =>
    String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const initials = (name) => esc((name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase());
  const firstName = (name) => (name || "").split(" ")[0];
  const color = (intent) => `var(--${intent})`;

  function toast(msg, ms = 2600) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (toastEl.hidden = true), ms);
  }

  function clearTimers() {
    state.timers.forEach(clearInterval);
    state.timers = [];
  }
  function every(ms, fn) {
    state.timers.push(setInterval(fn, ms));
  }

  function brand(eventName) {
    return `<div class="brand"><div class="logo">in</div>LinkedIn Coach${eventName ? `<span class="event">${esc(eventName)}</span>` : ""}</div>`;
  }

  function errorText(e) {
    return e && e.message ? e.message : "Something went wrong. Please try again.";
  }

  // ---------- boot ----------

  async function boot() {
    if (window.__lcLoggingIn) return; // api.js is signing in and will reload
    if (api.isMock) {
      const flag = document.createElement("div");
      flag.className = "mock-flag";
      flag.textContent = "MOCK DATA";
      flag.title = "Using the fake backend. Add ?mock=0 to the URL to use the real one.";
      document.body.appendChild(flag);
    }
    try {
      state.me = await api.me();
      route();
    } catch (e) {
      if (e.status === 401 || e.status === 404) renderJoin();
      else renderFatal(e);
    }
  }

  function route() {
    clearTimers();
    closeSheet();
    const s = state.me.status;
    if (s === "ready") renderHome();
    else renderCoach();
  }

  function renderFatal(e) {
    app.innerHTML = `<div class="page">${brand()}<div class="card"><h2>Can't reach the coach</h2><p class="lead">${esc(errorText(e))}</p><button class="btn" id="retry">Try again</button></div></div>`;
    $("#retry").onclick = boot;
  }

  // ---------- 1. Join form ----------

  function renderJoin() {
    clearTimers();
    const lang = Voice.getLang();
    app.innerHTML = `
      <div class="page">
        ${brand()}
        <h1>Meet the right people here.</h1>
        <p class="lead">Tell the coach who you are and what you want. It sharpens your profile and shows you who to talk to at this event.</p>

        <section class="card voice-intro" id="voice-intro" aria-labelledby="vi-title">
          <div class="vi-head">
            <h2 id="vi-title">Just say it</h2>
            <div class="lang-toggle" role="group" aria-label="Language you speak">
              ${Object.entries(Voice.LANGS).map(([k, v]) => `<button type="button" data-lang="${k}" aria-pressed="${k === lang}">${v}</button>`).join("")}
            </div>
          </div>
          <p class="vi-sub">Tap the mic and tell the coach your name, who you are and what you want today. It fills in the form for you.</p>

          <div class="mic-wrap">
            <button class="mic" id="intro-mic" type="button" aria-label="Tap to talk to the coach">🎤</button>
            <div class="mic-label" id="intro-label">Tap to talk</div>
          </div>

          <div class="vi-transcript" id="intro-transcript" aria-live="polite">
            <span class="vi-example" id="intro-example">${lang === "de-DE"
              ? "Zum Beispiel: „Ich bin Hans. Ich arbeite in der Fahrradbranche und suche einen neuen Job.“"
              : "For example: “I'm Hans. I work in the bike business and I'm looking for a new job.”"}</span>
          </div>

          <div class="vi-type" id="intro-type-box" hidden>
            <label class="sr-only" for="intro-text">Tell the coach who you are</label>
            <textarea class="input" id="intro-text" maxlength="1500" placeholder="I'm Hans. I work in the bike business and I'm looking for a new job."></textarea>
            <button class="btn small" id="intro-fill" type="button">Fill in the form</button>
          </div>

          <div class="vi-foot">
            <button class="link" id="intro-type" type="button">Type it instead</button>
            <button class="link" id="intro-again" type="button" hidden>Try again</button>
          </div>
          <div class="vi-result" id="intro-result" role="status" hidden></div>
        </section>

        <div class="divider"><span id="divider-text">or fill it in yourself</span></div>

        <form id="join" class="card" novalidate>
          <label class="field" data-f="name">
            <span class="label">Your name</span>
            <input class="input" name="name" autocomplete="name" required maxlength="80" placeholder="e.g. Hans Luna">
          </label>

          <fieldset class="field" data-f="background" style="border:0;padding:0;margin:0 0 18px">
            <legend class="label">Who you are <span class="hint">(tick any, or none)</span></legend>
            <div class="chips">
              ${Object.entries(BACKGROUNDS).map(([k, v]) => `
                <label class="chip-toggle"><input type="checkbox" name="background" value="${k}"><span>${esc(v)}</span></label>`).join("")}
            </div>
          </fieldset>

          <fieldset class="field" data-f="intent" style="border:0;padding:0;margin:0 0 18px">
            <legend class="label">What you want</legend>
            <div class="intents">
              ${Object.entries(INTENTS).map(([k, v]) => `
                <label class="intent-option" style="--c:${color(k)}">
                  <input type="radio" name="intent" value="${k}" required>
                  <span class="box"><span class="icon" aria-hidden="true">${v.icon}</span><span class="t">${esc(v.label)}</span></span>
                </label>`).join("")}
            </div>
          </fieldset>

          <label class="field" id="jobad-field" data-f="job_ad" hidden>
            <span class="label">Your job ad <span class="hint">(paste the full text if you have it)</span></span>
            <textarea class="input" name="job_ad" maxlength="4000" placeholder="Bike mechanic at BikeCo. You repair and service e-bikes…"></textarea>
          </label>

          <label class="field">
            <span class="label">Your LinkedIn link <span class="hint">(optional)</span></span>
            <input class="input" name="linkedin_url" type="url" inputmode="url" autocomplete="url" placeholder="https://www.linkedin.com/in/your-name">
          </label>

          <label class="consent field">
            <input type="checkbox" name="consent" required>
            <span>Share my card with people at this event, and read my LinkedIn profile. You can leave at any time and your data is deleted right away.</span>
          </label>

          <button class="btn block" type="submit" id="join-btn">Join the event</button>
          <div class="error" id="join-error" role="alert"></div>
        </form>
      </div>`;

    const form = $("#join");
    const jobField = $("#jobad-field");
    const syncJobField = () => {
      const intent = (form.querySelector("input[name=intent]:checked") || {}).value;
      jobField.hidden = intent !== "recruiter";
    };
    form.addEventListener("change", syncJobField);

    setupIntroVoice(form, syncJobField);

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const err = $("#join-error");
      err.textContent = "";
      const fd = new FormData(form);
      const name = (fd.get("name") || "").trim();
      const intent = fd.get("intent");
      const job_ad = (fd.get("job_ad") || "").trim();
      const linkedin_url = (fd.get("linkedin_url") || "").trim();
      if (!name) return (err.textContent = "Please add your name.");
      if (!intent) return (err.textContent = "Please pick what you want.");
      if (intent === "recruiter" && !job_ad) return (err.textContent = "Please add your job ad.");
      if (linkedin_url && !/^https?:\/\/([a-z]+\.)?linkedin\.com\/in\//i.test(linkedin_url))
        return (err.textContent = "That doesn't look like a LinkedIn profile link (linkedin.com/in/…).");
      if (!fd.get("consent")) return (err.textContent = "Please tick the box to join.");

      const btn = $("#join-btn");
      btn.disabled = true;
      btn.textContent = "Joining…";
      try {
        await api.join({
          name,
          background: fd.getAll("background"),
          intent,
          job_ad: intent === "recruiter" ? job_ad : null,
          linkedin_url: linkedin_url || null,
          consent: true,
        });
        sessionStorage.setItem("lc_has_linkedin", linkedin_url ? "1" : "0");
        state.me = await api.me();
        route();
      } catch (e) {
        err.textContent = errorText(e);
        btn.disabled = false;
        btn.textContent = "Join the event";
      }
    });
  }

  // The voice card on the Join page: talk (or type) → Claude reads it → the form fills in.
  // It never ticks the consent box and never joins by itself: the person checks and confirms.
  function setupIntroVoice(form, syncJobField) {
    const mic = $("#intro-mic");
    const label = $("#intro-label");
    const box = $("#intro-transcript");
    const result = $("#intro-result");
    const typeBox = $("#intro-type-box");
    const again = $("#intro-again");
    let ctl = null;
    let listening = false;
    let pressedAt = 0;
    let heard = "";

    $$(".lang-toggle button").forEach((b) => {
      b.onclick = () => {
        Voice.setLang(b.dataset.lang);
        $$(".lang-toggle button").forEach((x) => x.setAttribute("aria-pressed", x === b));
        const ex = $("#intro-example");
        if (ex) ex.textContent = b.dataset.lang === "de-DE"
          ? "Zum Beispiel: „Ich bin Hans. Ich arbeite in der Fahrradbranche und suche einen neuen Job.“"
          : "For example: “I'm Hans. I work in the bike business and I'm looking for a new job.”";
      };
    });

    const setIdle = (text = "Tap to talk") => {
      listening = false;
      mic.classList.remove("rec");
      mic.disabled = false;
      mic.setAttribute("aria-label", "Tap to talk to the coach");
      label.textContent = text;
    };

    async function start() {
      result.hidden = true;
      heard = "";
      box.innerHTML = `<span class="vi-live">Listening…</span>`;
      listening = true;
      mic.classList.add("rec");
      mic.setAttribute("aria-label", "Listening. Tap to stop");
      label.textContent = "Listening… tap to stop";
      ctl = await Voice.listen({
        transcribe: api.transcribe,
        onText: (t) => {
          heard = t;
          box.innerHTML = `<span class="vi-live">${esc(t)}</span>`;
        },
        onEnd: (t) => {
          setIdle();
          heard = (t || heard).trim();
          if (!heard) return showResult("I didn't hear anything. Tap the mic and try again.", true);
          box.innerHTML = `<span class="vi-said">“${esc(heard)}”</span>`;
          understand(heard);
        },
        onError: (code) => {
          setIdle();
          box.innerHTML = "";
          showResult(Voice.errorMessage(code), true);
          if (code === "unsupported" || code === "not-allowed" || code === "service-not-allowed") openTyping();
        },
      });
    }

    function stop() {
      if (ctl) ctl.stop();
      label.textContent = "One moment…";
    }

    mic.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (listening) return stop();
      pressedAt = Date.now();
      start();
    });
    const release = () => listening && Date.now() - pressedAt > 600 && stop(); // hold-to-talk also works
    mic.addEventListener("pointerup", release);
    mic.addEventListener("pointerleave", release);
    mic.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        listening ? stop() : start();
      }
    });

    function openTyping() {
      typeBox.hidden = false;
      $("#intro-type").hidden = true;
      $("#intro-text").focus();
    }
    $("#intro-type").onclick = openTyping;
    $("#intro-fill").onclick = () => {
      const t = $("#intro-text").value.trim();
      if (!t) return showResult("Write a sentence about yourself first.", true);
      understand(t);
    };
    again.onclick = () => start();

    function showResult(html, isError) {
      result.hidden = false;
      result.className = "vi-result" + (isError ? " bad" : "");
      result.innerHTML = html;
    }

    async function understand(text) {
      mic.disabled = true;
      label.textContent = "The coach is reading what you said…";
      result.hidden = true;
      let f;
      try {
        f = await api.parseIntro(text);
      } catch (e) {
        f = Voice.parseIntroLocal(text);
      }
      setIdle("Tap to talk again");
      again.hidden = false;
      const filled = fillForm(form, f || {});
      syncJobField();
      if (!filled.length) {
        return showResult("I couldn't catch your name or what you want. Try again, or fill in the form below.", true);
      }
      const missing = [];
      if (!filled.includes("your name")) missing.push("your name");
      if (!filled.includes("what you want")) missing.push("what you want");
      $("#divider-text").textContent = "check and finish";
      showResult(
        `<b>✓ Filled in ${esc(filled.join(", "))}.</b> ` +
          (missing.length ? `Please add ${esc(missing.join(" and "))} below. ` : "") +
          `Check the form, add your LinkedIn link if you like, and tick the box to join.`
      );
      setTimeout(() => form.scrollIntoView({ behavior: "smooth", block: "start" }), 400);
    }
  }

  // Put Claude's answer into the form. Returns what was filled, in plain words.
  function fillForm(form, f) {
    const filled = [];
    const flash = (key) => {
      const el = form.querySelector(`[data-f="${key}"]`);
      if (!el) return;
      el.classList.remove("filled");
      void el.offsetWidth; // restart the animation
      el.classList.add("filled");
    };
    if (f.name && typeof f.name === "string") {
      form.elements.name.value = f.name.slice(0, 80);
      flash("name");
      filled.push("your name");
    }
    if (f.intent && INTENTS[f.intent]) {
      const r = form.querySelector(`input[name=intent][value="${f.intent}"]`);
      if (r) r.checked = true;
      flash("intent");
      filled.push("what you want");
    }
    const bg = Array.isArray(f.background) ? f.background.filter((b) => BACKGROUNDS[b]) : [];
    if (bg.length) {
      $$("input[name=background]", form).forEach((c) => (c.checked = bg.includes(c.value)));
      flash("background");
      filled.push("who you are");
    }
    if (f.intent === "recruiter" && f.job_ad && !form.elements.job_ad.value.trim()) {
      form.elements.job_ad.value = String(f.job_ad).slice(0, 4000);
      flash("job_ad");
      filled.push("your job ad");
    }
    return filled;
  }

  // ---------- 2. Coach (status + voice questions) ----------

  function renderCoach() {
    const me = state.me;
    if (me.status === "asking") return renderQuestion();

    const hasLinkedIn = sessionStorage.getItem("lc_has_linkedin") === "1";
    const text = me.status === "scraping"
      ? hasLinkedIn
        ? ["Reading your LinkedIn…", "This takes about 15 seconds."]
        : ["Getting to know you…", "Your coach is getting ready."]
      : ["Building your profile…", "Your coach is writing suggestions and finding your best people here."];
    app.innerHTML = `
      <div class="page">
        ${brand()}
        <div class="card coach-wait">
          <div class="spinner" aria-hidden="true"></div>
          <h2>${esc(text[0])}</h2>
          <p class="lead" style="margin:0">${esc(text[1])}</p>
        </div>
      </div>`;
    pollStatus();
  }

  function pollStatus() {
    clearTimers();
    let failures = 0;
    every(STATUS_POLL_MS, async () => {
      try {
        const me = await api.me();
        failures = 0;
        if (me.status !== state.me.status) {
          state.me = me;
          route();
        }
      } catch (e) {
        if (e.status === 401) {
          clearTimers();
          return renderJoin();
        }
        if (++failures >= 5) {
          clearTimers();
          renderFatal(e);
        }
      }
    });
  }

  function renderQuestion() {
    clearTimers();
    const qs = state.me.questions || [];
    if (!state.coach || state.coach.total !== qs.length) state.coach = { i: 0, answers: [], total: qs.length, typing: false };
    const c = state.coach;
    if (!qs.length) return submitAnswers();
    const q = qs[c.i];

    app.innerHTML = `
      <div class="page">
        ${brand()}
        <div class="steps" aria-hidden="true">${qs.map((_, k) => `<i class="${k <= c.i ? "on" : ""}"></i>`).join("")}</div>
        <div class="card">
          <div class="mic-label">Question ${c.i + 1} of ${qs.length}</div>
          <p class="question">${esc(q)}</p>
          <button class="btn quiet small speak-btn" id="speak" type="button">🔊 Play question</button>

          <div id="voice-area" ${c.typing ? "hidden" : ""}>
            <div class="mic-wrap">
              <button class="mic" id="mic" type="button" aria-label="Hold to answer by voice">🎤</button>
              <div class="mic-label" id="mic-label">Tap to talk</div>
            </div>
            <p class="vi-transcript" id="live-answer" aria-live="polite" hidden></p>
          </div>

          <label class="field" id="answer-field" ${c.typing ? "" : "hidden"}>
            <span class="label">Your answer</span>
            <textarea class="input" id="answer" maxlength="1000" placeholder="Type or check your answer"></textarea>
          </label>

          <div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap">
            <button class="link" id="toggle-type" type="button">${c.typing ? "Answer by voice instead" : "Type instead"}</button>
            <button class="btn" id="send-answer" type="button" ${c.typing ? "" : "hidden"}>${c.i + 1 < qs.length ? "Next question" : "Send my answers"}</button>
          </div>
          <div class="error" id="q-error" role="alert"></div>
        </div>
      </div>`;

    $("#speak").onclick = () => speak(q, c.i);
    if (!c.spoken) c.spoken = {};
    if (!c.spoken[c.i]) {
      c.spoken[c.i] = true;
      setTimeout(() => speak(q, c.i), 300);
    }

    $("#toggle-type").onclick = () => {
      c.typing = !c.typing;
      renderQuestion();
    };
    $("#send-answer").onclick = nextAnswer;
    if (!c.typing) setupMic();
    else $("#answer").focus();
  }

  function speak(text, i) {
    const url = api.questionAudioUrl(i);
    if (url) {
      new Audio(url).play().catch(() => Voice.speak(text));
      return;
    }
    Voice.speak(text);
  }

  // Coach questions: tap (or hold) the mic, words appear live, then check and send.
  function setupMic() {
    const mic = $("#mic");
    const label = $("#mic-label");
    const err = $("#q-error");
    const live = $("#live-answer");
    let ctl = null;
    let listening = false;
    let pressedAt = 0;
    let heard = "";

    const idle = () => {
      listening = false;
      mic.classList.remove("rec");
      mic.setAttribute("aria-label", "Tap to answer by voice");
    };

    async function start() {
      err.textContent = "";
      heard = "";
      listening = true;
      mic.classList.add("rec");
      mic.setAttribute("aria-label", "Listening. Tap to stop");
      label.textContent = "Listening… tap to stop";
      live.hidden = false;
      live.textContent = "…";
      ctl = await Voice.listen({
        transcribe: api.transcribe,
        onText: (t) => {
          heard = t;
          live.textContent = t;
        },
        onEnd: (t) => {
          idle();
          const text = (t || heard).trim();
          if (!text) {
            live.hidden = true;
            label.textContent = "Tap to talk";
            err.textContent = Voice.errorMessage("no-speech");
            return;
          }
          state.coach.typing = true;
          renderQuestion();
          $("#answer").value = text;
          $("#answer").focus();
        },
        onError: (code) => {
          idle();
          live.hidden = true;
          label.textContent = "Tap to talk";
          err.textContent = Voice.errorMessage(code);
          if (code === "unsupported") {
            state.coach.typing = true;
            renderQuestion();
          }
        },
      });
    }

    function stop() {
      if (ctl) ctl.stop();
      label.textContent = "One moment…";
    }

    mic.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (listening) return stop();
      pressedAt = Date.now();
      start();
    });
    const release = () => listening && Date.now() - pressedAt > 600 && stop();
    mic.addEventListener("pointerup", release);
    mic.addEventListener("pointerleave", release);
    mic.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        listening ? stop() : start();
      }
    });
  }

  async function nextAnswer() {
    const c = state.coach;
    const val = ($("#answer").value || "").trim();
    if (!val) {
      $("#q-error").textContent = "Please answer, even one sentence is fine.";
      return;
    }
    c.answers[c.i] = val;
    if (c.i + 1 < c.total) {
      c.i += 1;
      c.typing = false;
      return renderQuestion();
    }
    submitAnswers();
  }

  async function submitAnswers() {
    const btn = $("#send-answer");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sending…";
    }
    try {
      await api.answers(state.coach ? state.coach.answers : []);
      state.coach = null;
      state.me = await api.me();
      route();
    } catch (e) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Send my answers";
      }
      const err = $("#q-error");
      if (err) err.textContent = errorText(e);
    }
  }

  // ---------- 3. Home: Profile + People map ----------

  function renderHome() {
    const me = state.me;
    if (!state.tab) state.tab = me.intent === "job_seeker" ? "profile" : "map";
    state.mapKey = "";
    app.innerHTML = `
      <header class="topbar">
        <div class="topbar-inner">
          <div class="brand" style="margin:0"><div class="logo">in</div><span id="event-name">LinkedIn Coach</span></div>
          <span class="spacer"></span>
          <span class="who">${esc(firstName(me.name))} · <span style="color:${color(me.intent)}">${INTENTS[me.intent].icon} ${esc(INTENTS[me.intent].short)}</span></span>
          <button class="menu-btn" id="menu-btn" aria-haspopup="true" aria-expanded="false" aria-label="Menu">⋮</button>
        </div>
      </header>
      <div class="tabs" role="tablist">
        <button class="tab" role="tab" id="tab-profile" aria-selected="${state.tab === "profile"}" aria-controls="pane-profile">Profile</button>
        <button class="tab" role="tab" id="tab-map" aria-selected="${state.tab === "map"}" aria-controls="pane-map">People map <span id="tab-badge"></span></button>
      </div>
      <main class="home">
        <section class="pane map-pane" id="pane-map" role="tabpanel" ${state.tab === "map" ? "" : "hidden"}>
          <div id="note-banner-slot"></div>
          <div class="card map-card">
            <div class="map-head"><h2 style="margin:0">People here</h2><small id="map-count"></small></div>
            <div id="map-slot"><div class="coach-wait"><div class="spinner"></div></div></div>
            <div class="legend">${Object.entries(INTENTS).map(([k, v]) => `<span><i style="background:${color(k)}"></i>${v.icon} ${esc(v.short)}</span>`).join("")}</div>
          </div>
          <div class="matches-list" id="matches-slot"></div>
        </section>
        <section class="pane" id="pane-profile" role="tabpanel" ${state.tab === "profile" ? "" : "hidden"}>
          <div id="profile-slot"><div class="card coach-wait"><div class="spinner"></div></div></div>
        </section>
      </main>`;

    $("#tab-profile").onclick = () => switchTab("profile");
    $("#tab-map").onclick = () => switchTab("map");
    setupMenu();
    loadProfile();
    refreshMap();
    every(MAP_POLL_MS, refreshMap);
  }

  function switchTab(tab) {
    state.tab = tab;
    $("#tab-profile").setAttribute("aria-selected", tab === "profile");
    $("#tab-map").setAttribute("aria-selected", tab === "map");
    $("#pane-profile").hidden = tab !== "profile";
    $("#pane-map").hidden = tab !== "map";
  }

  function setupMenu() {
    const btn = $("#menu-btn");
    btn.onclick = (e) => {
      e.stopPropagation();
      const open = $(".menu");
      if (open) return open.remove();
      const m = document.createElement("div");
      m.className = "menu";
      m.innerHTML = `
        <button id="m-restart">↺ Start over</button>
        <button id="m-leave" class="danger">Leave event and delete my data</button>`;
      document.body.appendChild(m);
      btn.setAttribute("aria-expanded", "true");
      const close = () => {
        m.remove();
        btn.setAttribute("aria-expanded", "false");
        document.removeEventListener("click", close);
      };
      document.addEventListener("click", close);
      $("#m-restart").onclick = () => leave("Start over? Your answers and suggestions will be deleted.");
      $("#m-leave").onclick = () => leave("Leave the event? Your card, answers and notes are deleted right away.");
    };
  }

  async function leave(question) {
    if (!confirm(question)) return;
    try {
      await api.leave();
    } catch (_) {}
    clearTimers();
    closeSheet();
    Object.assign(state, { me: null, tab: null, map: null, mapKey: "", profile: null, shownScores: {}, coach: null });
    state.seenIds = new Set();
    renderJoin();
    toast("Your data has been deleted.");
  }

  // ----- Profile pane -----

  function jobTitle(ad) {
    const first = (ad.text || "").split(/[.\n]/)[0].trim();
    return first.length > 60 ? first.slice(0, 57) + "…" : first || `Job at ${ad.company || ad.recruiter || "this event"}`;
  }

  async function loadProfile() {
    try {
      state.profile = await api.profile();
      renderProfile();
    } catch (e) {
      $("#profile-slot").innerHTML = `<div class="card"><p class="error">${esc(errorText(e))}</p></div>`;
    }
  }

  function renderProfile() {
    const p = state.profile;
    const me = state.me;
    const slot = $("#profile-slot");
    if (!slot) return;
    const ads = p.job_ads || [];
    const adById = Object.fromEntries(ads.map((a) => [a.id, a]));
    const isSeeker = me.intent === "job_seeker";
    const scores = (p.scores || []).slice().sort((a, b) => (b.after ?? b.before) - (a.after ?? a.before));

    let scoreHtml = "";
    if (isSeeker) {
      scoreHtml = scores.length
        ? `<div class="card stack">
            <div><h2 style="margin-bottom:2px">Your profile score</h2><p class="empty" style="margin:0">For each job ad at this event. Accept suggestions to raise it.</p></div>
            <div class="scores">
              ${scores.map((s, k) => {
                const ad = adById[s.job_ad_id] || { text: "Job ad" };
                const after = s.after ?? s.before;
                return `
                <div class="score ${k === 0 ? "best" : ""}" data-ad="${s.job_ad_id}">
                  <div class="num"><span class="val" data-to="${after}">${state.shownScores[s.job_ad_id] ?? s.before}</span><small>/100</small></div>
                  <div style="flex:1;min-width:0">
                    <div class="job">${esc(jobTitle(ad))}</div>
                    <div class="from">${esc(ad.recruiter || "")}${ad.recruiter ? " · " : ""}from ${s.before}${after > s.before ? ` <span class="up">+${after - s.before}</span>` : ""}</div>
                    <div class="bar"><i style="width:${after}%"></i></div>
                  </div>
                </div>`;
              }).join("")}
            </div>
          </div>`
        : `<div class="card"><h2>Your profile score</h2><p class="empty">No job ads at this event yet.</p></div>`;
    }

    const sugg = p.suggestions || [];
    const suggHtml = `
      <div class="card stack">
        <div><h2 style="margin-bottom:2px">Suggestions for your LinkedIn</h2><p class="empty" style="margin:0">Accept the ones you like, then copy them into LinkedIn.</p></div>
        ${sugg.length ? sugg.map((s) => `
          <div class="sugg ${s.state}" data-id="${s.id}">
            <span class="field-tag">${esc(FIELD_LABELS[s.field] || s.field)}</span>
            <p>${esc(s.text)}</p>
            ${isSeeker && s.points && s.points.some((x) => x.points > 0) ? `<div class="pts">${s.points.filter((x) => x.points > 0).sort((a, b) => b.points - a.points).slice(0, 2).map((x) => `<span>+${x.points} for ${esc(jobTitle(adById[x.job_ad_id] || {}))}</span>`).join("")}</div>` : ""}
            <div class="actions">
              ${s.state === "open" ? `
                <button class="btn small" data-act="accept">Accept</button>
                <button class="btn small quiet" data-act="ignore">Ignore</button>` : `<span class="state">${s.state === "accepted" ? "✓ Accepted" : "Ignored"}</span>`}
              <button class="btn small ghost" data-act="copy">Copy</button>
            </div>
          </div>`).join("") : `<p class="empty">No suggestions yet.</p>`}
      </div>`;

    slot.innerHTML = `<div class="stack">${scoreHtml}${suggHtml}</div>`;
    animateScores();

    $$(".sugg", slot).forEach((el) => {
      const id = Number(el.dataset.id);
      const s = sugg.find((x) => x.id === id);
      el.addEventListener("click", async (ev) => {
        const act = ev.target.dataset && ev.target.dataset.act;
        if (!act) return;
        if (act === "copy") {
          try {
            await navigator.clipboard.writeText(s.text);
            toast("Copied. Paste it into your LinkedIn profile.");
          } catch (_) {
            toast("Couldn't copy. Select the text instead.");
          }
          return;
        }
        ev.target.disabled = true;
        try {
          const res = await (act === "accept" ? api.accept(id) : api.ignore(id));
          s.state = act === "accept" ? "accepted" : "ignored";
          if (res && res.scores) state.profile.scores = res.scores;
          renderProfile();
        } catch (e) {
          ev.target.disabled = false;
          toast(errorText(e));
        }
      });
    });
  }

  function animateScores() {
    $$(".score .val").forEach((el) => {
      const ad = el.closest(".score").dataset.ad;
      const from = Number(el.textContent);
      const to = Number(el.dataset.to);
      state.shownScores[ad] = to;
      if (from === to) return;
      const start = performance.now();
      const dur = 700;
      const stepFn = (t) => {
        const k = Math.min(1, (t - start) / dur);
        const eased = 1 - Math.pow(1 - k, 3);
        el.textContent = Math.round(from + (to - from) * eased);
        if (k < 1) requestAnimationFrame(stepFn);
      };
      requestAnimationFrame(stepFn);
    });
  }

  // ----- People map pane -----

  async function refreshMap() {
    let m;
    try {
      m = await api.map();
    } catch (e) {
      if (e.status === 401) {
        clearTimers();
        return renderJoin();
      }
      return;
    }
    state.map = m;
    if (m.event && m.event.name && $("#event-name")) $("#event-name").textContent = m.event.name;

    const key = JSON.stringify([m.people.map((p) => [p.id, p.intent, p.is_sample]), m.matches]);
    if (key !== state.mapKey) {
      state.mapKey = key;
      drawMap(m);
      drawMatches(m);
    }
    drawNotes(m);
  }

  function layout(m) {
    const C = 200;
    const rank = Object.fromEntries((m.matches || []).map((x) => [x.person_id, x.rank]));
    const others = m.people.filter((p) => p.id !== m.me_id);
    const matched = others.filter((p) => rank[p.id]).sort((a, b) => rank[a.id] - rank[b.id]);
    const rest = others.filter((p) => !rank[p.id]).sort((a, b) => a.id - b.id);
    const pos = [];
    const inner = [-90, 30, 150];
    matched.forEach((p, i) => {
      const a = ((inner[i] ?? i * 120) * Math.PI) / 180;
      pos.push({ p, x: C + 92 * Math.cos(a), y: C + 92 * Math.sin(a), r: 21, rank: rank[p.id] });
    });
    const n = rest.length;
    rest.forEach((p, i) => {
      const a = ((-60 + (360 / Math.max(n, 1)) * i) * Math.PI) / 180;
      const R = n > 10 && i % 2 ? 148 : 168;
      pos.push({ p, x: C + R * Math.cos(a), y: C + R * Math.sin(a), r: 15 });
    });
    return pos;
  }

  function drawMap(m) {
    const slot = $("#map-slot");
    if (!slot) return;
    const me = m.people.find((p) => p.id === m.me_id) || state.me;
    const pos = layout(m);
    $("#map-count").textContent = `${m.people.length} people`;
    const dot = ({ p, x, y, r, rank }) => {
      const isNew = state.seenIds.size && !state.seenIds.has(p.id);
      const label = `${p.name}, ${INTENTS[p.intent].short}${rank ? `, your number ${rank} match` : ""}${p.is_sample ? ", sample person" : ""}`;
      return `
        <g class="dot ${p.is_sample ? "sample" : ""} ${isNew ? "new" : ""}" data-id="${p.id}" tabindex="0" role="button" aria-label="${esc(label)}">
          <circle class="bg" cx="${x}" cy="${y}" r="${r}" fill="${color(p.intent)}"></circle>
          <text class="icon" x="${x}" y="${y + 5}" text-anchor="middle">${INTENTS[p.intent].icon}</text>
          ${rank ? `<circle cx="${x + r * 0.75}" cy="${y - r * 0.75}" r="8" fill="#1d2226"></circle><text class="rank" x="${x + r * 0.75}" y="${y - r * 0.75 + 3.5}" text-anchor="middle">${rank}</text>` : ""}
          <text class="name" x="${x}" y="${y + r + 13}" text-anchor="middle">${esc(firstName(p.name))}</text>
        </g>`;
    };
    slot.innerHTML = `
      <svg class="map-svg" viewBox="0 0 400 400" role="group" aria-label="People map. You are in the middle, your best matches are closest.">
        <circle class="ring" cx="200" cy="200" r="92"></circle>
        <circle class="ring" cx="200" cy="200" r="160"></circle>
        ${pos.map(dot).join("")}
        <g class="me">
          <circle cx="200" cy="200" r="30" fill="${color(me.intent)}" stroke="#fff" stroke-width="4"></circle>
          <text x="200" y="207" text-anchor="middle" fill="#fff" style="font-size:18px;font-weight:800">${initials(me.name)}</text>
          <text class="name" x="200" y="246" text-anchor="middle">You</text>
        </g>
      </svg>`;
    m.people.forEach((p) => state.seenIds.add(p.id));
    $$(".dot", slot).forEach((g) => {
      const open = () => openPerson(Number(g.dataset.id));
      g.addEventListener("click", open);
      g.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open()));
    });
  }

  function drawMatches(m) {
    const slot = $("#matches-slot");
    if (!slot) return;
    const byId = Object.fromEntries(m.people.map((p) => [p.id, p]));
    const list = (m.matches || []).slice().sort((a, b) => a.rank - b.rank).map((x) => byId[x.person_id] && { ...byId[x.person_id], rank: x.rank }).filter(Boolean);
    slot.innerHTML = list.length
      ? `<h2 style="margin:6px 4px 0">Your best people</h2>` + list.map((p) => `
          <button class="match-row" data-id="${p.id}">
            <span class="rank">#${p.rank}</span>
            <span class="avatar" style="--c:${color(p.intent)}">${initials(p.name)}</span>
            <span><b>${esc(p.name)}</b><span class="why">${INTENTS[p.intent].icon} ${esc(INTENTS[p.intent].short)} · tap to see how to start the talk</span></span>
            <span class="go" aria-hidden="true">›</span>
          </button>`).join("")
      : `<p class="empty" style="padding:0 4px">Your best people appear here as soon as the coach has matched you.</p>`;
    $$(".match-row", slot).forEach((b) => (b.onclick = () => openPerson(Number(b.dataset.id))));
  }

  function drawNotes(m) {
    const n = m.unread_notes || 0;
    const tb = $("#tab-badge");
    if (tb) tb.textContent = n ? `· ${n} new` : "";
    const slot = $("#note-banner-slot");
    if (!slot) return;
    const from = (m.unread_from || []).filter((u) => u.person_id !== state.openPersonId);
    if (!from.length) {
      slot.innerHTML = "";
      return;
    }
    const u = from[0];
    const key = `${u.person_id}:${u.count}`;
    if (slot.dataset.key === key) return;
    slot.dataset.key = key;
    slot.innerHTML = `
      <button class="note-banner" id="note-banner">
        <span aria-hidden="true">✉️</span>
        <span>New note from <b>${esc(firstName(u.name))}</b>${u.count > 1 ? ` (${u.count})` : ""}</span>
        <span class="go">Open ›</span>
      </button>`;
    $("#note-banner").onclick = () => {
      slot.innerHTML = "";
      slot.dataset.key = "";
      openPerson(u.person_id);
    };
    if (state.tab !== "map" && window.innerWidth < 960) toast(`New note from ${firstName(u.name)}`);
  }

  // ---------- 4. Person card ----------

  function closeSheet() {
    state.openPersonId = null;
    sheetRoot.innerHTML = "";
    document.removeEventListener("keydown", onSheetKey);
  }
  function onSheetKey(e) {
    if (e.key === "Escape") closeSheet();
  }

  async function openPerson(id) {
    if (state.map && id === state.map.me_id) return;
    state.openPersonId = id;
    sheetRoot.innerHTML = `
      <div class="backdrop"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Person card">
        <div class="grab"></div>
        <button class="close" aria-label="Close">✕</button>
        <div class="coach-wait"><div class="spinner"></div></div>
      </div>`;
    $(".backdrop", sheetRoot).onclick = closeSheet;
    $(".close", sheetRoot).onclick = closeSheet;
    document.addEventListener("keydown", onSheetKey);
    try {
      const p = await api.person(id);
      if (state.openPersonId !== id) return;
      renderPerson(p);
      refreshMap(); // the card marks notes as read
    } catch (e) {
      const sheet = $(".sheet", sheetRoot);
      if (sheet) sheet.querySelector(".coach-wait").innerHTML = `<p class="error">${esc(errorText(e))}</p>`;
    }
  }

  function renderPerson(p) {
    const sheet = $(".sheet", sheetRoot);
    if (!sheet) return;
    const s = p.summary || {};
    const myId = state.map ? state.map.me_id : state.me.id;
    const ib = p.match && p.match.icebreaker;
    const time = (iso) => {
      try {
        return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      } catch (_) {
        return "";
      }
    };
    const draftKey = `lc_draft_${p.id}`;
    const draft = sessionStorage.getItem(draftKey) ?? (ib && !(p.notes || []).some((n) => n.from_id === myId) ? ib.note_draft : "");

    sheet.innerHTML = `
      <div class="grab"></div>
      <button class="close" aria-label="Close">✕</button>
      <div class="person-head">
        <span class="avatar lg" style="--c:${color(p.intent)}">${initials(p.name)}</span>
        <div>
          <div class="name">${esc(p.name)}</div>
          <div class="sub">${esc(s.headline || "")}${s.company && !(s.headline || "").includes(s.company) ? ` · ${esc(s.company)}` : ""}</div>
        </div>
      </div>
      <div class="badges">
        <span class="badge intent" style="--c:${color(p.intent)}">${INTENTS[p.intent].icon} ${esc(INTENTS[p.intent].short)}</span>
        ${(p.background || []).map((b) => `<span class="badge">${esc(BACKGROUNDS[b] || b)}</span>`).join("")}
        ${p.is_sample ? `<span class="badge sample">Sample</span>` : ""}
      </div>

      ${p.match ? `
        <div class="section" style="border:0;padding-top:4px">
          <div class="match-box">
            <div class="top">⭐ Your #${p.match.rank} match</div>
            <div>${esc(p.match.reason)}</div>
          </div>
        </div>` : ""}

      ${ib ? `
        <div class="section">
          <h3>What you have in common</h3>
          <p style="margin:0">${esc(ib.common)}</p>
        </div>
        <div class="section">
          <h3>3 ways to start the talk</h3>
          <ol class="starters">${(ib.starters || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
        </div>` : ""}

      <div class="section">
        <h3>About ${esc(firstName(p.name))}</h3>
        ${s.about ? `<p style="margin:0 0 10px">${esc(s.about)}</p>` : ""}
        ${(s.interests || []).length ? `<div class="interests" style="margin-bottom:10px">${s.interests.slice(0, 3).map((i) => `<span>${esc(i)}</span>`).join("")}</div>` : ""}
        ${s.looking_for ? `<p style="margin:0"><b>Looking for:</b> ${esc(s.looking_for)}</p>` : ""}
      </div>

      ${p.job_ad ? `<div class="section"><h3>Job ad</h3><div class="jobad">${esc(p.job_ad)}</div></div>` : ""}

      <div class="section">
        <h3>Notes</h3>
        <div class="thread">${(p.notes || []).map((n) => `
          <div class="bubble ${n.from_id === myId ? "mine" : "theirs"}">${esc(n.text)}<time>${esc(time(n.sent_at))}</time></div>`).join("") || `<p class="empty" style="margin:0">${p.is_sample ? "This is a sample person, but you can still try sending a note." : "No notes yet."}</p>`}</div>
        <form id="note-form">
          <label class="sr-only" for="note-text">Note to ${esc(firstName(p.name))}</label>
          <textarea class="input" id="note-text" maxlength="500" placeholder="Write a short note to ${esc(firstName(p.name))}">${esc(draft)}</textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
            <small class="empty" id="note-count"></small>
            <button class="btn" type="submit" id="note-send">Send note</button>
          </div>
          <div class="error" id="note-error" role="alert"></div>
        </form>
      </div>`;

    $(".close", sheet).onclick = closeSheet;
    const ta = $("#note-text");
    const count = () => ($("#note-count").textContent = `${ta.value.length}/500`);
    count();
    ta.addEventListener("input", () => {
      sessionStorage.setItem(draftKey, ta.value);
      count();
    });
    $("#note-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return ($("#note-error").textContent = "Write a few words first.");
      const btn = $("#note-send");
      btn.disabled = true;
      btn.textContent = "Sending…";
      try {
        await api.sendNote(p.id, text);
        sessionStorage.setItem(draftKey, "");
        toast(`Note sent to ${firstName(p.name)}`);
        const fresh = await api.person(p.id);
        if (state.openPersonId === p.id) renderPerson(fresh);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "Send note";
        $("#note-error").textContent = errorText(err);
      }
    });
  }

  boot();
})();
