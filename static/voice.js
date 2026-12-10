// Voice for the whole app, without an AI audio API.
// The team uses the Anthropic API, and Claude has no speech-to-text or
// text-to-speech, so:
//   - listening uses the browser's speech recognition (Chrome, Edge, Safari),
//     with words appearing live while the person talks;
//   - if the browser has none, it records audio and sends it to
//     POST /api/voice/transcribe (optional: only if the backend offers it);
//   - speaking uses the browser's built-in voice (speechSynthesis).
// Also here: parseIntroLocal(), a simple keyword fallback that turns
// "I'm Hans, I'm looking for a job" into Join form fields. The real app asks
// Claude through POST /api/intro/parse; this runs when that isn't available.

(function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  const LANGS = { "en-US": "EN", "de-DE": "DE" };
  function getLang() {
    const l = localStorage.getItem("lc_lang");
    if (l && LANGS[l]) return l;
    return (navigator.language || "").toLowerCase().startsWith("de") ? "de-DE" : "en-US";
  }
  function setLang(l) {
    if (LANGS[l]) localStorage.setItem("lc_lang", l);
  }

  // Start listening. Returns a controller with stop(). Calls:
  //   onText(textSoFar)   while the person talks (live mode only)
  //   onEnd(finalText)    once, when listening ends
  //   onError(code)       "not-allowed" | "no-speech" | "unsupported" | "network" | "transcribe" | …
  async function listen({ onText = () => {}, onEnd = () => {}, onError = () => {}, transcribe } = {}) {
    if ("speechSynthesis" in window) speechSynthesis.cancel();

    if (SR) {
      const rec = new SR();
      rec.lang = getLang();
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      let finalText = "";
      let latest = "";
      let failed = false;
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript + " ";
          else interim += r[0].transcript;
        }
        latest = (finalText + interim).replace(/\s+/g, " ").trim();
        onText(latest);
      };
      rec.onerror = (e) => {
        if (e.error === "aborted") return;
        failed = true;
        onError(e.error || "unknown");
      };
      rec.onend = () => {
        if (!failed || latest) onEnd(latest);
      };
      try {
        rec.start();
      } catch (_) {
        onError("unknown");
        return { stop() {}, mode: "live" };
      }
      return { stop: () => rec.stop(), mode: "live" };
    }

    if (canRecord && transcribe) {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (_) {
        onError("not-allowed");
        return { stop() {}, mode: "record" };
      }
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(
        (m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)
      );
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        try {
          const { text } = await transcribe(new Blob(chunks, { type }), `answer.${ext}`);
          onEnd((text || "").trim());
        } catch (_) {
          onError("transcribe");
        }
      };
      rec.start();
      return { stop: () => rec.state === "recording" && rec.stop(), mode: "record" };
    }

    onError("unsupported");
    return { stop() {}, mode: "none" };
  }

  function speak(text) {
    if (!("speechSynthesis" in window) || !text) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = getLang();
    const voice = speechSynthesis.getVoices().find((v) => v.lang === u.lang);
    if (voice) u.voice = voice;
    speechSynthesis.speak(u);
  }

  function errorMessage(code) {
    return {
      "not-allowed": "No microphone access. Allow the microphone in your browser, or type instead.",
      "service-not-allowed": "No microphone access. Allow the microphone in your browser, or type instead.",
      "no-speech": "I didn't hear anything. Tap the mic and try again.",
      "audio-capture": "No microphone found. You can type instead.",
      network: "Voice needs an internet connection. Try again, or type instead.",
      unsupported: "Voice doesn't work in this browser. Please type instead.",
      transcribe: "Couldn't understand the recording. Try again, or type instead.",
    }[code] || "Voice didn't work this time. Try again, or type instead.";
  }

  // ---------- intro → Join form fields (fallback when Claude isn't reachable) ----------

  const NOT_NAMES = new Set([
    "a", "an", "the", "here", "new", "looking", "working", "from", "student", "studentin", "neu", "hier",
    "gründer", "gründerin", "founder", "recruiter", "recruiterin", "inhaber", "inhaberin", "hiring",
    "interested", "currently", "just", "also", "really", "very", "in", "at", "on", "not", "so",
  ]);

  function parseIntroLocal(text) {
    const raw = (text || "").trim();
    const t = raw.toLowerCase();
    const out = { name: null, background: [], intent: null, job_ad: null };
    if (!raw) return out;

    // name: "I'm Hans", "my name is Hans Luna", "ich heiße Hans", "ich bin Hans"
    const re = /(?:^|[^\p{L}])(?:[Ii]'?m|[Ii] am|[Mm]y name is|[Mm]y name's|[Tt]his is|[Cc]all me|[Ii]ch bin|[Ii]ch heiße|[Ii]ch heisse|[Mm]ein [Nn]ame ist)\s+([\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+)?)/gu;
    let m;
    while ((m = re.exec(raw))) {
      const words = m[1].split(/\s+/);
      if (NOT_NAMES.has(words[0].toLowerCase())) continue;
      // keep a second capitalised word only if it isn't a sentence start like "I"
      const name = words.filter((w, i) => i === 0 || !["I", "Ich", "And", "Und"].includes(w)).join(" ");
      out.name = name.replace(/[.,!?]+$/, "");
      break;
    }

    // what they want (first match wins, job seeker phrases before hiring)
    const has = (r) => r.test(t);
    if (has(/\b(looking for|searching for|search for|need|want|find|finding|suche|auf der suche nach)\s+(a |an |my |einen |eine |ein |a new |new |neue |neuen )?(job|work|position|role|internship|apprenticeship|stelle|arbeit|praktikum|ausbildung)\b/) ||
        has(/\b(career change|change (my )?career|changing careers|switch(ing)? (jobs|careers)|job ?seeker|jobwechsel|job wechseln|beruflich neu)/)) {
      out.intent = "job_seeker";
    } else if (has(/\b(hiring|looking to hire|want to hire|we hire|recruit|recruiting|open (position|role|job)s?|stellen ein|wir suchen|ich suche (einen|eine) (mitarbeiter|mitarbeiterin|kollegin|kollegen))/)) {
      out.intent = "recruiter";
      out.job_ad = raw;
    } else if (has(/\b(business partner|partner|partnership|co-?founder|cofounder|collaborat|kooperation|geschäftspartner|new clients|new customers|kunden finden)/)) {
      out.intent = "partner_seeker";
    } else if (has(/\b(network|networking|meet (new |some |interesting )?people|connect with|just here|kennenlernen|netzwerk|leute treffen)/)) {
      out.intent = "networker";
    }

    // who they are
    if (has(/\b(new in germany|new to germany|moved to (germany|munich|münchen)|just moved|recently moved|neu in deutschland|neu in münchen|nach deutschland gezogen)/)) out.background.push("new_in_germany");
    if (has(/\b(student|studentin|studying|i study|study at|university|uni\b|studiere|master'?s|bachelor'?s)/)) out.background.push("student");
    const owner = /\b(my|our|i own|i run|we run|i have|we have|meine?n?|unsere?n?)\s+(?:[\p{L}-]+\s+){0,3}?/u;
    if (new RegExp(owner.source + "(agency|software|consulting|consultancy|startup|agentur|beratung|b2b)", "u").test(t) || has(/\bb2b\b|\bfor (small )?(companies|businesses)\b|\bfür unternehmen\b/)) out.background.push("b2b");
    if (new RegExp(owner.source + "(shop|store|café|cafe|restaurant|salon|studio|bakery|bar|laden|geschäft|bäckerei|fahrradladen)", "u").test(t) || has(/\bb2c\b/)) out.background.push("b2c");

    return out;
  }

  window.Voice = { listen, speak, getLang, setLang, LANGS, errorMessage, hasLive: !!SR, canRecord, parseIntroLocal };
})();
