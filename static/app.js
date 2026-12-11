// TalentRoom frontend. No framework, no build step: GET /api/me decides which screen shows.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app'), nav = $('#nav'), card = $('#card'), toastEl = $('#toast');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const INTENTS = {
  recruiter: { label: 'Recruiter', join: "I'm hiring" },
  job_seeker: { label: 'Job seeker', join: "I'm looking for a job" },
  partner_seeker: { label: 'Partner seeker', join: "I'm looking for a business partner" },
  networker: { label: 'Networker', join: 'Just networking' },
};
const BACKGROUNDS = { b2b: 'Small business (B2B)', b2c: 'Small business (B2C)', new_in_germany: 'New in Germany', student: 'Student' };
const SHORT = { b2b: 'B2B', b2c: 'B2C', new_in_germany: 'New in Germany', student: 'Student' }; // on the map

const state = { me: null, event: null, map: null, timers: [], view: localStorage.getItem('lc_map_view') || 'you', only: null };

// ---------- helpers ----------

// html`...` escapes every ${value}; names, Notes and job ads come from other people.
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = s => new Raw(s);
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fmt = v => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(fmt).join('') : v == null || v === false ? '' : esc(v);
const html = (parts, ...vals) => raw(parts.reduce((out, part, i) => out + fmt(vals[i - 1]) + part));
const icon = name => html`<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const wave = n => raw(`<span class="wave" aria-hidden="true">${'<i></i>'.repeat(n)}</span>`);
const MAX_TALK = 120; // seconds; a recording stops by itself after this

// The record deck above "Tap to talk": a vinyl that spins while they talk.
const deck = () => raw(`<div class="deck" aria-hidden="true"><span class="rec-light">Rec <b>0:00</b></span>
  <span class="vinyl"></span><span class="arm"></span></div>`);
const chars = s => Math.max(4, ...s.split(/\s+/).map(w => w.length)); // the longest word sets a headline's size
const time = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const exitLinks = () => html`<p class="exit">
  <button class="link" data-exit="restart" data-confirm="Tap again to start over">Start over</button>
  <button class="link" data-exit="leave" data-confirm="Tap again to delete your data">Leave event</button></p>`;

async function api(path, { json, body, method } = {}) {
  const res = await fetch(path, {
    method: method || (json || body ? 'POST' : 'GET'),
    headers: json ? { 'Content-Type': 'application/json' } : undefined,
    body: json ? JSON.stringify(json) : body,
  });
  if (res.ok) return res.status === 204 ? null : res.json();
  let detail = res.statusText;
  try {
    const d = (await res.json()).detail; // FastAPI: a string, or a list of validation errors
    detail = typeof d === 'string' ? d : d[0].msg.replace(/^Value error, /, '');
  } catch {}
  throw Object.assign(new Error(detail), { status: res.status });
}

function toast(msg) {
  (card.open ? card : document.body).append(toastEl); // an open card sits above the page, so show it in there
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.hidden = true, 4000);
}

// Type the text out behind a tail of random letters, like the reference's loader.
function scramble(el, text) {
  text = text.toUpperCase();
  el.setAttribute('aria-label', text);
  if (reduced) return void (el.textContent = text);
  const t0 = performance.now(), ms = 35 * text.length;
  (function frame(now) {
    const k = Math.min(1, (now - t0) / ms), n = Math.floor(k * text.length);
    const tail = [...text.slice(n, n + 6)].map(c => c === ' ' ? c : String.fromCharCode(65 + Math.random() * 26 | 0));
    el.textContent = text.slice(0, n) + tail.join('');
    if (k < 1 && el.isConnected) requestAnimationFrame(frame);
  })(t0);
}

// Roll a number from what the element shows to `to`.
function count(el, to) {
  const from = +el.textContent || 0;
  if (reduced || from === to) return void (el.textContent = to);
  const t0 = performance.now();
  (function frame(now) {
    const k = Math.min(1, (now - t0) / 900);
    el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(frame);
  })(t0);
}

async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch { // no clipboard API over plain http
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  btn.textContent = 'Copied';
  setTimeout(() => btn.textContent = 'Copy', 1500);
}

// One <audio> for the Coach's voice. Playing silence inside the Join tap lets phones
// play the first question later without another tap.
const audio = new Audio();
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let stream = null; // the microphone, kept open between the two questions
let rtc = null; // the live-transcription connection, while on the Coach screen

function screen(name, content) {
  state.timers.forEach(clearInterval);
  state.timers = [];
  audio.pause();
  audio.onplaying = audio.onpause = audio.onended = audio.onerror = null;
  if (name !== 'coach' && stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  if (name !== 'coach' && rtc) { rtc.close(); rtc = null; }
  document.body.dataset.screen = name;
  nav.hidden = name !== 'home';
  app.innerHTML = content;
  app.classList.remove('enter');
  void app.offsetWidth; // restart the entrance animation
  app.classList.add('enter');
  scrollTo(0, 0);
}
const every = (ms, fn) => state.timers.push(setInterval(fn, ms));

function showMessage(text, action, fn) {
  screen('message', html`<section class="message"><p class="status" id="status"></p>
    ${action && html`<button class="btn" id="act"><span>${action}</span></button>`}</section>`);
  scramble($('#status'), text);
  if (action) $('#act').onclick = fn;
}

// ---------- start ----------

async function boot() {
  try {
    state.me = await api('/api/me');
  } catch (e) {
    state.me = null;
    return e.status === 401 ? showJoin() : showMessage('Cannot reach the server', 'Try again', boot);
  }
  go();
}
const go = () => ({ scraping: showWait, thinking: showWait, asking: showCoach }[state.me.status] || showHome)();

// ---------- 1. Join form ----------

function showJoin(notice = '') {
  const title = 'TalentRoom';
  screen('join', html`<section class="join">
    <div class="join-head">
      <p class="label sq">Before the event</p>
      <h1 class="display" style="--chars:${chars(title)}">${title}</h1>
      ${notice && html`<p class="label sq" role="status">${notice}</p>`}
    </div>
    <form class="form">
      <fieldset class="field"><legend class="label">What brings you here</legend>
        <div class="intents">${Object.entries(INTENTS).map(([k, v]) => html`
          <label class="intent"><input type="radio" name="intent" value="${k}" required>
            <span class="btn"><span class="chip" style="--c:var(--${k})">${icon(k)}</span>${v.join}</span></label>`)}</div></fieldset>
      <label class="field" id="jobad" hidden><span class="label">Your job ad</span>
        <textarea class="input" name="job_ad" rows="6" maxlength="5000" placeholder="Paste the text of your job ad"></textarea></label>
      <label class="field"><span class="label">LinkedIn link <span>(optional)</span></span>
        <input class="input" name="linkedin_url" inputmode="url" autocapitalize="none" autocomplete="off" spellcheck="false"
          maxlength="290" placeholder="linkedin.com/in/your-name"></label>
      <div class="field">
        <label class="check"><input type="checkbox" name="consent" required>
          <span>Read my LinkedIn profile, and share my card with people at the event I pick.</span></label>
        <p class="label">Everything is deleted 24 hours after your event ends. You can leave at any time.</p>
      </div>
      <p class="label sq error" role="alert" hidden></p>
      <button class="btn primary"><span>Join</span></button>
    </form></section>`);

  const form = $('.form'), jobAd = $('#jobad'), error = $('.error'), submit = $('.form > .btn');
  form.onchange = () => {
    const recruiter = form.intent.value === 'recruiter';
    jobAd.hidden = !recruiter;
    form.job_ad.required = recruiter;
  };
  form.onsubmit = async e => {
    e.preventDefault();
    audio.src = SILENCE;
    audio.play().catch(() => {});
    const f = new FormData(form), link = f.get('linkedin_url').trim();
    const body = {
      intent: f.get('intent'),
      job_ad: f.get('job_ad') || null,
      linkedin_url: link ? (/^https?:\/\//i.test(link) ? link : 'https://' + link) : null,
      consent: f.has('consent'),
    };
    submit.disabled = true;
    try {
      await api('/api/join', { json: body });
      sessionStorage.setItem('link', link ? '1' : '');
      boot();
    } catch (err) {
      submit.disabled = false;
      error.hidden = false;
      error.textContent = err.message;
    }
  };
}

// ---------- 2. Waiting for the scrape, or for the Coach ----------

function showWait() {
  const from = state.me.status, link = sessionStorage.getItem('link');
  const [text, about, ghosts] = from === 'thinking'
    ? ['The Coach is writing your profile', 20, ['Summary', 'Suggestions', 'Score']]
    : link ? ['Reading your LinkedIn', 18, ['Headline', 'Experience', 'Skills']]
    : ['Preparing your questions', 5, []];
  screen('wait', html`<section class="wait">
    ${ghosts.map((g, i) => html`<div class="ghost g${i}" aria-hidden="true"><b>${g}</b></div>`)}
    <div class="wait-mid"><p class="status" id="status" role="status"></p>
      <p class="label">This usually takes about ${about} seconds</p></div>
    <div class="blocks" aria-hidden="true">${raw('<i></i>'.repeat(12))}</div></section>`);
  scramble($('#status'), text);

  const t0 = Date.now();
  every(1000, async () => {
    const filled = Math.min(11, (Date.now() - t0) / 1000 / about * 12); // the last block waits for the real answer
    $$('.blocks i').forEach((b, i) => b.classList.toggle('on', i < filled));
    try {
      const me = await api('/api/me');
      if (me.status !== from && document.body.dataset.screen === 'wait') { state.me = me; go(); }
    } catch (e) {
      if (e.status === 401) boot();
    }
  });
}

// ---------- 3. Coach: questions aloud, answers by voice ----------

// The Coach's questions as one spoken conversation (Task 21). One tap on Start: hello, each question
// with a live transcript, goodbye. The words come from OpenAI while the person speaks. When the live
// connection fails, each question falls back to tap-to-talk or typing.
function showCoach() {
  const questions = state.me.questions, answers = [], clips = {};
  let i = 0, rec = null, holding = false, tick = 0, live = null, lines = null;
  const zone = () => $('#answer');
  // Each clip is fetched once, ahead of time, so the Coach never pauses between lines.
  const clip = url => clips[url] ??= fetch(url).then(r => r.ok ? r.blob() : Promise.reject())
    .then(b => URL.createObjectURL(b), () => url);
  const prefetch = () => ['intro', ...questions.map((_, n) => `questions/${n}`), 'outro'].forEach(p => clip(`/api/me/${p}/audio`));

  // One line from the Coach: big words that light up at the pace of the voice. Resolves when the voice ends.
  const stage = (label, text, src) => new Promise(async done => {
    screen('coach', html`<section class="coach">
      <div class="coach-top">
        <p class="label sq">${label}</p>
        <button class="listen" id="listen" aria-pressed="false">${wave(7)}<span>Listen</span></button>
      </div>
      <div class="coach-q">
        <h1 class="display question">${text.split(/\s+/).map(w => html`<span class="w">${w}</span> `)}</h1>
        <p class="label by">The Coach</p>
      </div>
      <div class="answer" id="answer"></div>
      ${exitLinks()}</section>`);
    const words = $$('.w'), listen = $('#listen');
    const reveal = step => words.forEach((w, n) => setTimeout(() => w.classList.add('on'), n * step));
    const playing = on => {
      listen.setAttribute('aria-pressed', on);
      listen.lastChild.textContent = on ? 'Playing' : 'Listen';
      if (live) live.track.enabled = !on && live.listening; // the microphone must not hear the Coach
    };
    audio.onplaying = () => playing(true);
    audio.onpause = () => playing(false);
    audio.onended = () => { playing(false); done(); };
    audio.onerror = () => { reveal(60); done(); };
    listen.onclick = () => {
      if (!audio.paused) return audio.pause();
      audio.currentTime = 0;
      audio.play().catch(() => toast('The voice is not available right now'));
    };
    audio.src = await src;
    if (!listen.isConnected) return; // they left meanwhile
    audio.play().then(
      () => reveal(isFinite(audio.duration) ? audio.duration * 900 / words.length : 300),
      () => { reveal(60); done(); }, // autoplay blocked or no voice: show the text and go on
    );
  });

  const begin = () => {
    screen('coach', html`<section class="coach">
      <div class="coach-top"><p class="label sq">The Coach</p></div>
      <div class="coach-q"><h1 class="display question">${'Two short questions, out loud.'.split(' ').map(w => html`<span class="w on">${w}</span> `)}</h1></div>
      <div class="answer" id="answer">${deck()}<button class="btn primary big" id="start">${icon('mic')}<span>Start</span></button></div>
      ${exitLinks()}</section>`);
    $('.vinyl').onclick = () => $('#start').click();
    $('#start').onclick = async e => {
      audio.src = SILENCE;
      audio.play().catch(() => {}); // inside the tap, so phones let the Coach speak later
      e.currentTarget.disabled = true;
      prefetch();
      const mic = navigator.mediaDevices?.getUserMedia({ audio: true }).catch(() => null);
      lines = await api('/api/voice/session', { method: 'POST' }).catch(() => null);
      stream = await mic;
      const connecting = stream && lines ? connect(lines.token, stream).catch(err => (console.warn(err), null)) : null;
      if (lines) await stage('Hello', lines.intro, clip('/api/me/intro/audio'));
      live = await connecting;
      ask();
    };
  };

  const ask = async () => {
    const spoken = stage(`Question ${i + 1} of ${questions.length}`, questions[i], clip(`/api/me/questions/${i}/audio`));
    if (!live) return idle(); // without the live connection they may answer while the question plays
    await spoken;
    if (zone()) listen();
  };

  // Hands-free: the words appear as they speak; when no new words come for 2 s, the answer is done.
  const listen = () => {
    zone().innerHTML = html`${deck()}
      <p class="label heard">${wave(24)}<span>Listening</span></p>
      <p class="said" id="said" aria-live="polite"></p>
      <p class="row"><button class="btn primary" id="done"><span>Done</span></button>
        <button class="link" id="type">Type instead</button></p>`;
    const said = $('#said'), t0 = Date.now(), clock = $('.rec-light b'), deckEl = $('.deck');
    let text = '', quiet = null, over = false;
    zone().dataset.rec = 'on'; // the record spins, the arm swings on, REC blinks
    const tock = setInterval(() => {
      const sec = (Date.now() - t0) / 1000 | 0;
      clock.textContent = `${sec / 60 | 0}:${String(sec % 60).padStart(2, '0')}`;
    }, 250);
    state.timers.push(tock);
    const stop = () => {
      over = true;
      clearTimeout(quiet);
      clearTimeout(cap);
      clearInterval(tock);
      if (zone()) zone().dataset.rec = 'busy'; // the arm lifts and the record coasts to a stop
      spinDown($('.vinyl'));
      live.listening = live.track.enabled = false;
      live.ondelta = null;
    };
    const end = async () => {
      if (over || !said.isConnected) return;
      stop();
      $('#done').disabled = true;
      const answer = ((await live.commit()) || text).trim();
      if (!said.isConnected) return;
      answer ? next(answer) : review('', "I didn't catch that. Type your answer, or try again.");
    };
    const cap = setTimeout(end, 60000); // ponytail: a fixed 60 s per answer, in case the room never goes quiet
    live.ondelta = d => {
      said.textContent = text += d;
      clearTimeout(quiet);
      quiet = setTimeout(end, 2000);
    };
    live.send({ type: 'input_audio_buffer.clear' }); // drop what came in while the Coach spoke
    live.listening = true;
    live.track.enabled = audio.paused;
    meter(stream, $('.wave', zone()), level => deckEl.style.setProperty('--lvl', level));
    $('#done').onclick = end;
    $('.vinyl').onclick = end; // tap the record to finish, as in tap-to-talk
    $('#type').onclick = () => { stop(); review(text); };
  };

  const next = text => {
    answers[i] = text;
    if (++i < questions.length) return ask();
    finish();
  };

  const finish = async () => {
    const saving = api('/api/me/answers', { json: { answers } }).then(() => null, err => err);
    if (lines) await stage('Goodbye', lines.outro, clip('/api/me/outro/audio'));
    const err = await saving;
    if (!err) {
      state.me.status = 'thinking';
      return showWait();
    }
    if (err.status === 409) return boot(); // already answered in another tab
    i = questions.length - 1;
    if (!zone()) await stage(`Question ${i + 1} of ${questions.length}`, questions[i], clip(`/api/me/questions/${i}/audio`));
    review(answers[i], err.message);
  };

  // ---------- fallback: tap to talk (Heval's record deck), or type ----------
  const idle = (hint = '') => {
    delete zone().dataset.rec;
    zone().innerHTML = html`${deck()}
      <button class="btn primary big hold" id="hold" aria-pressed="false">${icon('mic')}${wave(24)}<span>Tap to talk</span></button>
      <p class="row"><button class="link" id="type">Type instead</button><span class="label" role="status">${hint}</span></p>`;
    // One tap starts, the next tap stops: on the button or on the record itself.
    const toggle = () => holding ? release() : press();
    $('#hold').onclick = toggle;
    $('.vinyl').onclick = toggle;
    $('#type').onclick = () => review('');
  };

  const press = async () => {
    if (holding) return;
    holding = true;
    audio.pause();
    try {
      stream ??= await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch { // blocked, or no HTTPS
      holding = false;
      return review('', 'The microphone is not available. Type your answer.');
    }
    const hold = $('#hold');
    if (!holding || !hold) return; // released while the browser asked for permission
    const r = new MediaRecorder(stream), chunks = [], t0 = Date.now();
    r.ondataavailable = e => chunks.push(e.data);
    r.onstop = () => transcribe(new Blob(chunks, { type: r.mimeType }), Date.now() - t0);
    r.start();
    rec = r;
    hold.classList.add('on');
    hold.setAttribute('aria-pressed', 'true');
    hold.lastChild.textContent = 'Listening. Tap to stop';
    zone().dataset.rec = 'on';
    const clock = $('.rec-light b'), deckEl = $('.deck');
    state.timers.push(tick = setInterval(() => {
      const sec = (Date.now() - t0) / 1000 | 0;
      clock.textContent = `${sec / 60 | 0}:${String(sec % 60).padStart(2, '0')}`;
      if (sec >= MAX_TALK) release(); // nobody has to remember to stop
    }, 250));
    meter(stream, $('.wave', hold), level => deckEl.style.setProperty('--lvl', level));
  };

  const release = () => {
    if (!holding) return;
    holding = false;
    clearInterval(tick);
    if (rec) { rec.stop(); rec = null; } else if ($('#hold')) idle();
  };

  const transcribe = async (blob, ms) => {
    if (ms < 600) return idle('Tap once, talk, then tap again to stop');
    zone().dataset.rec = 'busy';
    $$('.answer > :not(.deck)').forEach(el => el.remove());
    zone().insertAdjacentHTML('beforeend', '<p class="status" id="status" role="status"></p>');
    spinDown($('.vinyl'));
    scramble($('#status'), 'Transcribing');
    const form = new FormData(); // the real extension matters: iPhones record mp4, Chrome webm
    form.append('audio', blob, `answer.${blob.type.match(/audio\/(\w+)/)?.[1] || 'webm'}`);
    try {
      review((await api('/api/voice/transcribe', { body: form })).text);
    } catch {
      review('', 'That did not come through. Type your answer, or record again.');
    }
  };

  const review = (text, hint = '') => {
    zone().innerHTML = html`
      <label class="field"><span class="label">Your answer</span>
        <textarea class="input" id="text" rows="4" maxlength="1000">${text}</textarea></label>
      <p class="row"><button class="btn primary" id="send"><span>Send</span></button>
        <button class="link" id="again">${text ? 'Speak again' : 'Use voice'}</button>
        <span class="label" role="status">${hint}</span></p>`;
    const box = $('#text'), send = $('#send');
    const sync = () => send.disabled = !box.value.trim();
    box.oninput = sync;
    sync();
    if (!text) box.focus();
    $('#again').onclick = () => live ? listen() : idle();
    send.onclick = () => { send.disabled = true; next(box.value.trim()); };
  };

  begin();
}

// Streams the microphone to OpenAI's live transcription over WebRTC. The token is short-lived and
// made by our server, so the real key never reaches the phone. Events come back on a data channel.
async function connect(token, mic) {
  const pc = new RTCPeerConnection(), track = mic.getAudioTracks()[0];
  rtc = pc;
  track.enabled = false; // only on while the person answers
  pc.addTrack(track, mic);
  const dc = pc.createDataChannel('oai-events');
  const live = {
    track, listening: false, ondelta: null, item: null, onfinal: null,
    send: ev => dc.readyState === 'open' && dc.send(JSON.stringify(ev)),
    // End the answer; resolves with OpenAI's final transcript, or '' after 4 s.
    commit() {
      return new Promise(done => {
        live.item = null;
        live.onfinal = done;
        setTimeout(() => { live.onfinal = null; done(''); }, 4000);
        live.send({ type: 'input_audio_buffer.commit' });
      });
    },
  };
  dc.onmessage = e => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'conversation.item.input_audio_transcription.delta') live.ondelta?.(ev.delta);
    else if (ev.type === 'input_audio_buffer.committed' && live.onfinal) live.item = ev.item_id;
    else if (ev.type === 'conversation.item.input_audio_transcription.completed' && ev.item_id === live.item) {
      live.onfinal?.(ev.transcript);
      live.onfinal = null;
    } else if (ev.type === 'error' || ev.type.endsWith('.failed')) console.warn('Live transcription', ev);
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    const r = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST', body: pc.localDescription.sdp,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/sdp' },
    });
    if (!r.ok) throw new Error(`Live transcription: ${r.status} ${await r.text()}`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
    await new Promise((ok, fail) => { dc.onopen = ok; setTimeout(fail, 10000, new Error('Live transcription: no connection')); });
    return live;
  } catch (err) {
    pc.close();
    rtc = null;
    throw err;
  }
}

// Live microphone level, so they can see the Coach hears them.
function meter(stream, el, onLevel = () => {}) {
  const ctx = new AudioContext(), node = ctx.createAnalyser(), bars = [...el.children];
  const buf = new Uint8Array(node.fftSize = 256), levels = bars.map(() => 0);
  ctx.createMediaStreamSource(stream).connect(node);
  ctx.resume(); // iOS starts it suspended
  let n = 0;
  (function draw() {
    if (!el.isConnected) return void ctx.close();
    if (n++ % 3 === 0) {
      node.getByteTimeDomainData(buf);
      levels.push(Math.max(...buf.map(v => Math.abs(v - 128))) / 128);
      levels.shift();
      bars.forEach((b, k) => b.style.height = `${Math.min(100, 14 + levels[k] * 220)}%`);
      onLevel(Math.min(1, levels.at(-1) * 2.5).toFixed(2));
    }
    requestAnimationFrame(draw);
  })();
}

// After release the record coasts to a stop where it is, like a turntable switched off.
function spinDown(el) {
  const a = el?.getAnimations()[0];
  if (!a) return;
  const t0 = performance.now();
  (function slow(now) {
    const k = Math.max(0, 1 - (now - t0) / 1600);
    a.playbackRate = k * k;
    if (k > 0 && el.isConnected) requestAnimationFrame(slow); else a.pause();
  })(t0);
}

// ---------- 4. Home: Profile, Events, then the People map of the picked event ----------

function showHome() {
  state.event = state.me.event;
  showTab();
}

function showTab() {
  const picked = !!state.me.event_id;
  let tab = location.hash.slice(1);
  if (tab === 'people' && !picked) tab = 'events';
  else if (tab === 'events' && picked) tab = 'people';
  else if (tab !== 'people' && tab !== 'events') tab = 'profile';
  if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab); // so the next hash change always fires
  $('a[href="#events"]', nav).hidden = picked;
  $('a[href="#people"]', nav).hidden = !picked;
  $$('a', nav).forEach(a => a.hash === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (card.open) card.close();
  ({ profile: showProfile, events: showEvents, people: showPeople })[tab]();
  if (!picked) return; // no map before there is an event
  every(3000, tick); // SPEC: ask the server for changes every 3 seconds
  tick();
}
addEventListener('hashchange', () => state.me?.status === 'ready' && showTab());

let ticking = false;
async function tick() {
  if (ticking || document.hidden) return;
  ticking = true;
  try {
    const d = state.map = await api(`/api/events/${state.me.event_id}/map`);
    $('#count').textContent = d.unread_notes || '';
    if ($('#map')) { drawMap(d); drawBadge(d); }
  } catch (e) {
    if (e.status === 401 || e.status === 404) boot(); // my data is gone (left, reset, or the event was deleted)
  } finally {
    ticking = false;
  }
}

async function showProfile() {
  const me = state.me;
  screen('home', html`<section class="profile" id="profile"></section>`);
  let p;
  try { p = await api('/api/me/profile'); } catch (e) { return toast(e.message); }
  const root = $('#profile');
  if (!root) return; // they switched tab meanwhile
  const sc = p.score;

  root.innerHTML = html`
    <div class="side">
      <header class="who">
        ${p.photo || p.linkedin ? face(p.photo, me.name, me.intent, true) : ''}
        <h1 class="display" style="--chars:${chars(me.name)}">${me.name}</h1>
        <p class="label sq">${[INTENTS[me.intent].label, ...me.background.map(b => BACKGROUNDS[b])].join(' · ')}</p>
        <p class="headline" id="headline">${p.summary?.headline}</p>
      </header>
      ${sc ? html`<ul class="fit"><li ${sc.after === sc.before ? 'data-same' : ''}>
          <span class="label">Your <b>LinkedIn score</b></span>
          <span class="score display"><span class="before">${sc.before}</span><span class="arrow" aria-hidden="true">→</span><span class="after">${sc.after}</span></span>
        </li></ul>` : ''}
      ${p.linkedin ? html`<section class="from-li">
        <h2 class="label sq">From your LinkedIn</h2>${liTags(p.linkedin)}
        ${liRows(p.linkedin).length ? html`<dl class="rows">${liRows(p.linkedin).map(([k, v]) => html`<div><dt>${k}:</dt><dd>${v}</dd></div>`)}</dl>` : ''}
        ${p.linkedin.url ? html`<a class="link" href="${p.linkedin.url}" target="_blank" rel="noopener noreferrer">Open my LinkedIn ↗</a>` : ''}
      </section>` : ''}
      ${exitLinks()}
    </div>
    <div class="main">
      <h2 class="label sq">Suggestions for your LinkedIn profile</h2>
      ${p.suggestions.length ? html`<ul class="sugs">${p.suggestions.map(s => html`
        <li class="sug" data-id="${s.id}" data-state="${s.state}">
          <p class="sug-head"><span class="tabel">${s.field}</span>
            ${s.points > 0 && html`<span class="label"><b>+${s.points}</b></span>`}</p>
          <p class="sug-text">${s.text}</p>
          <p class="row"><button class="btn" data-do="deny"><span>Deny</span></button>
            <span class="label sq state">Denied</span>
            <button class="link" data-do="copy">Copy</button></p>
        </li>`)}</ul>` : html`<p class="empty">The Coach has no Suggestions for you.</p>`}
      ${!me.event_id && html`<p class="next"><button class="btn primary" id="next"><span>Next: pick your event</span></button></p>`}
    </div>`;

  if (sc && !state.climbed) {
    state.climbed = true;
    const el = $('.fit .after');
    el.textContent = sc.before;
    count(el, sc.after);
  }
  if ($('#next')) $('#next').onclick = () => location.hash = '#events';

  root.onclick = async e => {
    const btn = e.target.closest('[data-do]');
    if (!btn) return;
    const row = btn.closest('.sug'), s = p.suggestions.find(x => x.id === +row.dataset.id);
    if (btn.dataset.do === 'copy') return copy(s.text, btn);
    btn.disabled = true;
    try {
      const { score, summary } = await api(`/api/me/suggestions/${s.id}/deny`, { method: 'POST' });
      row.dataset.state = s.state = 'denied';
      $('#headline').textContent = summary?.headline ?? ''; // what others see again
      const li = $('.fit li');
      if (score && li) { // the points go at once, no second AI call
        li.toggleAttribute('data-same', score.after === score.before);
        count($('.after', li), score.after);
      }
    } catch (err) {
      if (err.status === 409) return showProfile(); // denied in another tab
      btn.disabled = false;
      toast(err.message);
    }
  };
}

// ---------- Events: Luma events in a city, the Coach's picks first; or paste a Luma link ----------

const CITIES = ['Munich', 'Berlin', 'Hamburg', 'Cologne', 'Frankfurt', 'Vienna', 'Zurich', 'London'];
const LUMA = /^(https?:\/\/)?(www\.)?(lu\.ma|luma\.com)\/[\w-]+/i;
// "Now" while it runs (Luma leaves out some ends: count those as 4 hours), else "Thu 10 Dec · 18:00".
const when = e => {
  const start = Date.parse(e.starts_at), end = e.ends_at ? Date.parse(e.ends_at) : start + 4 * 3600e3;
  if (start <= Date.now() && Date.now() < end) return 'Now';
  return `${new Date(start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · ${time(e.starts_at)}`;
};

// The date block on an event card: "Fri 25 Dec", "19:00" and a tag: Now / Today / Tomorrow / In 3 days.
function evDate(e) {
  const start = new Date(e.starts_at), opts = { timeZone: 'Europe/Berlin' };
  const days = Math.round((new Date(start.toDateString()) - new Date(new Date().toDateString())) / 864e5);
  const tag = when(e) === 'Now' ? 'Now' : days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? `In ${days} days` : '';
  return {
    day: start.toLocaleDateString('en-GB', { ...opts, weekday: 'short', day: 'numeric', month: 'short' }),
    at: start.toLocaleTimeString('en-GB', { ...opts, hour: '2-digit', minute: '2-digit' }), tag,
  };
}

/** One tap "add to my calendar": an .ics file, made in the browser. */
function downloadIcs(e) {
  const t = s => new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc_ = s => String(s).replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const end = e.ends_at || new Date(Date.parse(e.starts_at) + 4 * 36e5).toISOString();
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TalentRoom//Events//EN', 'BEGIN:VEVENT',
    `UID:${e.key}@talentroom`, `DTSTAMP:${t(new Date())}`, `DTSTART:${t(e.starts_at)}`, `DTEND:${t(end)}`,
    `SUMMARY:${esc_(e.title)}`, `LOCATION:${esc_([e.venue, e.city].filter(Boolean).join(', '))}`,
    e.url ? `URL:${e.url}` : '', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })),
    download: `${e.title.replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'event'}.ics`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function showEvents() {
  const n = showEvents.n = (showEvents.n || 0) + 1; // a newer visit or city wins over a slow older answer
  const city = CITIES.includes(localStorage.getItem('lc_city')) ? localStorage.getItem('lc_city') : 'Munich';
  screen('home', html`<section class="events">
    <header class="join-head">
      <h1 class="display" style="--chars:${chars('Pick your event')}">Pick your event</h1>
      <div class="row find">
        <input class="input" type="search" id="q" placeholder="Search, or paste a Luma link" aria-label="Search events, or paste a Luma link"
          autocapitalize="none" autocomplete="off" spellcheck="false">
        <select class="input" id="city" aria-label="City">${CITIES.map(c => html`<option ${c === city ? 'selected' : ''}>${c}</option>`)}</select>
      </div>
      ${exitLinks()}
    </header>
    <div class="main">
      <ul class="evs" id="paste" hidden><li class="ev"><p class="ev-title">Join this Luma event</p><p class="label" id="url"></p>
        <p class="row"><button class="btn primary" data-url><span>Join</span></button></p></li></ul>
      <div class="field" id="list"><p class="status" id="status" role="status"></p>
        <p class="label">The first search in a city takes up to a minute</p></div>
    </div></section>`);
  scramble($('#status'), `Finding events in ${city}`);
  const list = $('#list'), paste = $('#paste'), q = $('#q');
  let d = null;

  const draw = () => {
    const words = q.value.trim().toLowerCase(), shown = d.events.filter(e => e.title.toLowerCase().includes(words));
    list.innerHTML = html`
      ${d.source === 'example' && html`<p class="label sq">Example events: the server has no Luma access</p>`}
      ${d.error && html`<p class="label sq error" role="alert">${d.error}</p>`}
      ${shown.length ? html`<ul class="evs">${shown.map(e => { const w = evDate(e); return html`<li class="ev${e.reason ? ' picked' : ''}">
        <p class="ev-date"><b>${w.day}</b><span>${w.at}</span>${w.tag && html`<i>${w.tag}</i>`}</p>
        <div class="ev-main">
          <p class="ev-title">${e.title}</p>
          <p class="label">${e.venue || e.city}</p>
          ${e.reason && html`<p class="ev-why"><span class="label">For you</span>${e.reason}</p>`}
          <p class="row">${e.people > 0 && html`<span class="label sq here"><b>${e.people} ${e.people === 1 ? 'person' : 'people'} here</b></span>`}
            ${/^https:\/\//.test(e.url || '') && !e.key.startsWith('example-') ? html`<a class="link" href="${e.url}" target="_blank" rel="noopener noreferrer">Open on Luma ↗</a>` : ''}
            <button class="link" data-ics="${e.key}">Add to calendar</button>
            <button class="btn primary" data-key="${e.key}"><span>Join</span></button></p>
        </div></li>`; })}</ul>`
      : html`<p class="empty">No event found. Try another word or city, or paste the event's Luma link.</p>`}`;
  };

  q.oninput = () => {
    const link = q.value.trim(), luma = LUMA.test(link);
    paste.hidden = !luma;
    list.hidden = luma;
    $('#url').textContent = link;
    if (!luma && d) draw();
  };
  $('#city').onchange = e => { localStorage.setItem('lc_city', e.target.value); showEvents(); };

  $('.main').onclick = async e => {
    const ics = e.target.closest('[data-ics]');
    if (ics) return downloadIcs(d.events.find(x => x.key === ics.dataset.ics));
    const btn = e.target.closest('[data-key], [data-url]');
    if (!btn) return;
    const ev = btn.dataset.key && d.events.find(x => x.key === btn.dataset.key), link = q.value.trim();
    const body = ev ? (ev.event_id ? { event_id: ev.event_id } : { url: ev.url })
      : { url: /^https?:\/\//i.test(link) ? link : 'https://' + link };
    $$('[data-key], [data-url]').forEach(b => b.disabled = true);
    btn.classList.add('on');
    btn.lastChild.textContent = 'Joining';
    try {
      await api('/api/me/event', { json: body });
      state.me = await api('/api/me');
      state.event = state.me.event;
      location.hash = '#people';
    } catch (err) {
      toast(err.message);
      if (err.status === 409) return boot(); // already in an event, or it has ended
      btn.classList.remove('on');
      btn.lastChild.textContent = 'Join';
      $$('[data-key], [data-url]').forEach(b => b.disabled = false);
    }
  };

  try {
    d = await api(`/api/me/events?city=${encodeURIComponent(city)}`);
  } catch (err) {
    if (n !== showEvents.n || !list.isConnected) return;
    list.innerHTML = html`<p class="label sq error" role="alert">${err.message}</p>
      <p><button class="link" id="retry">Try again</button></p>`;
    return void ($('#retry').onclick = showEvents);
  }
  if (n === showEvents.n && list.isConnected) draw();
}

function showPeople() {
  screen('home', html`<section class="people" data-view="${state.view}">
    <h1 class="display" aria-label="People map">People</h1>
    <div class="map" id="map"><svg class="rings" aria-hidden="true"></svg><svg class="terrain" aria-hidden="true"></svg>
      <span class="axis x0">← Business</span><span class="axis x1">Tech →</span>
      <span class="axis y1">↑ Experienced</span><span class="axis y0">↓ New</span></div>
    <div class="views" role="group" aria-label="Map view">
      <button class="view" data-view="you" aria-pressed="${state.view === 'you'}">Around you</button>
      <button class="view" data-view="event" aria-pressed="${state.view === 'event'}">Whole event</button></div>
    <p class="map-hint label" id="hint"></p>
    <details class="howto" id="howto"><summary aria-label="How to read this map"><span>How to read this map</span></summary>
      <ul>
        <li><b class="k dot-k"></b>Each circle is one person here. The ring colour shows what they are looking for</li>
        <li><b class="k">← →</b>Left: business &amp; creative people. Right: tech people</li>
        <li><b class="k">↑ ↓</b>Top: experienced. Bottom: new to the field</li>
        <li><b class="k heat-k"></b>Orange areas are crowds with a lot in common. Tap a hotspot name to see who is in it</li>
      </ul></details>
    <div class="badge" id="badge" hidden></div>
    <footer class="hud">
      <ul class="legend">${Object.entries(INTENTS).map(([k, v]) => html`
        <li><button class="filter" data-intent="${k}" aria-pressed="${state.only === k}"><span class="chip" style="--c:var(--${k})">${icon(k)}</span>${v.label}</button></li>`)}</ul>
      <p class="label" id="event"></p>
      ${exitLinks()}
    </footer></section>`);
  const open = e => {
    const spot = e.target.closest('[data-peak]');
    if (spot) {
      const key = spot.dataset.peak;
      state.focus = state.focus?.key === key ? null : { key, name: spot.dataset.name, ids: new Set(spot.dataset.ids.split(',').map(Number)) };
      return state.map && drawMap(state.map);
    }
    const el = e.target.closest('[data-id]');
    if (el) openCard(+el.dataset.id);
  };
  $('#map').onclick = $('#badge').onclick = open;
  $('#map').onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-peak]')) { e.preventDefault(); open(e); } };
  $('.views').onclick = e => {
    const b = e.target.closest('[data-view]');
    if (!b || b.dataset.view === state.view) return;
    state.view = b.dataset.view;
    state.focus = null;
    localStorage.setItem('lc_map_view', state.view);
    $('.people').dataset.view = state.view;
    $$('.view').forEach(v => v.setAttribute('aria-pressed', v === b));
    if (state.map) drawMap(state.map);
  };
  // Tap an Intent in the legend to see only those people (and, on the terrain, only their hills).
  $('.legend').onclick = e => {
    const b = e.target.closest('[data-intent]');
    if (!b) return;
    state.only = state.only === b.dataset.intent ? null : b.dataset.intent;
    state.focus = null;
    $$('.filter').forEach(f => f.setAttribute('aria-pressed', f.dataset.intent === state.only));
    if (state.map) drawMap(state.map);
  };
  if (state.map) { drawMap(state.map); drawBadge(state.map); }
}
addEventListener('resize', () => state.map && $('#map') && drawMap(state.map));

/** A round face: the LinkedIn photo, else initials; the Intent colour only as a thin ring. */
function face(photo, name, intent, big = false) {
  const initials = name.split(/\s+/).map(w => w[0]).join('').slice(0, 2);
  return html`<span class="avatar${big ? ' big' : ''}" style="--c:var(--${intent})" aria-hidden="true">${photo
    ? html`<img src="${photo}" alt="" onerror="this.replaceWith(this.dataset.i)" data-i="${initials}">` : initials}</span>`;
}
// LinkedIn's own flags, as small tags; and the facts the scraper read, as card rows
const liTags = li => li && (li.open_to_work || li.hiring) ? html`<p class="li-tags">${li.open_to_work ? html`<span class="li-tag">Open to work</span>` : ''}${li.hiring ? html`<span class="li-tag">Hiring</span>` : ''}</p>` : '';
const liRows = li => li ? [['Skills', li.skills.join(' · ')], ['Languages', li.languages.join(' · ')],
  ['Industry', li.industry], ['Certificates', li.certifications.join(' · ')]].filter(r => r[1]) : [];

const initialsOf = (p, mine) => mine ? 'You' : p.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2);

// Me in the middle, my Matches on the inner ring, everyone else further out.
function drawMap(d) {
  const box = $('#map'), W = box.clientWidth, H = box.clientHeight, cx = W / 2, cy = H / 2;
  const R = Math.min(W, H) / 2 - (W < 900 ? 40 : 64); // room for the labels under the outer dots
  const others = d.people.filter(p => p.id !== d.me_id);
  const matches = others.filter(p => p.match_rank).sort((a, b) => a.match_rank - b.match_rank);
  const rest = others.filter(p => !p.match_rank);
  const mid = rest.length > 8 ? R * .72 : R; // a second outer ring once one gets crowded
  const at = (r, deg) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180)];
  let pos = new Map([[d.me_id, [cx, cy]]]);
  matches.forEach((p, i) => pos.set(p.id, at(R * .4, -90 + i * 120)));
  rest.forEach((p, i) => pos.set(p.id, at(i % 2 ? mid : R, -90 + (i + .5) * 360 / rest.length)));
  if (state.view === 'event') pos = drawTerrain(d, W, H);
  else $('#hint').textContent = matches.length ? 'Your Matches are on the inner circle' : '';

  $('.rings', box).innerHTML = [...new Set([R * .4, mid, R])].map(r => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`).join('')
    + `<circle class="ticks" cx="${cx}" cy="${cy}" r="${R + 14}"/><path d="M0 ${cy}H${W}M${cx} 0V${H}"/>`;

  for (const p of d.people) {
    const mine = p.id === d.me_id, [x, y] = pos.get(p.id);
    let el = $(`.dot[data-id="${p.id}"]`, box);
    if (!el) {
      el = Object.assign(document.createElement('button'), { className: 'dot' });
      el.dataset.id = p.id;
      box.append(el);
    }
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const focusOut = state.view === 'event' && state.focus && !state.focus.ids.has(p.id);
    el.classList.toggle('dim', !mine && ((!!state.only && p.intent !== state.only) || !!focusOut));
    const sig = JSON.stringify(p);
    if (el.dataset.sig === sig) continue; // unchanged: leave it alone so nothing re-animates
    el.dataset.sig = sig;
    el.classList.toggle('me', mine);
    el.toggleAttribute('data-rank', !!p.match_rank);
    el.toggleAttribute('data-sample', p.is_sample);
    el.style.setProperty('--c', mine ? 'var(--ink)' : `var(--${p.intent})`);
    el.setAttribute('aria-label', [p.name, mine ? 'you' : INTENTS[p.intent].label,
      p.match_rank && `Match ${p.match_rank}`, p.is_sample && 'Sample'].filter(Boolean).join(', '));
    // a face: the LinkedIn photo if there is one, else initials; the colour is only the thin ring around it
    el.toggleAttribute('data-photo', !!p.photo);
    el.innerHTML = html`<span class="face">${p.photo ? html`<img src="${p.photo}" alt="" loading="lazy" decoding="async">` : initialsOf(p, mine)}</span>
      <span class="dot-label"><b>${p.match_rank ? `0${p.match_rank} ` : ''}${p.name}</b>${p.is_sample ? raw('<i>Sample</i>') : ''}
        ${p.background.length ? html`<i class="bg">${p.background.map(b => SHORT[b]).join(' · ')}</i>` : ''}</span>`;
  }
  // a photo that fails to load falls back to initials
  $$('.dot img', box).forEach(img => img.onerror = () => {
    const dot = img.closest('.dot'), p = d.people.find(x => String(x.id) === dot.dataset.id);
    dot.toggleAttribute('data-photo', false);
    img.parentNode.textContent = p ? initialsOf(p, p.id === d.me_id) : '';
  });
  const ids = new Set(d.people.map(p => String(p.id)));
  $$('.dot', box).forEach(el => ids.has(el.dataset.id) || el.remove());
  $('#event').textContent = [state.event?.name, state.event?.city, `${d.people.length} people`].filter(Boolean).join(' · ');
}

// ---------- Whole event: a terrain map ----------
// Across: business ↔ technical, read from each headline and interests.
// Up: starting out ↔ established, from the Intent, the Background and the headline.
// Where many people stand close together the land rises; contour lines show the hills.

const TECH = /\b(engineer\w*|developer|software|data|ai|ml|machine learning|python|sql|computer science|it|security|cloud|saas|web|open source|hackathons?|devops|backend|frontend|code|coding|programm\w*|robot\w*|hardware|embedded|analytics|dashboards?|tech\w*|digital)\b/g;
const HALF_TECH = /\b(ux|design\w*|product|e-commerce|finance software|route-planning|research\w*)\b/g;
const BUSINESS = /\b(marketing|sales|account manager|accountant|accounting|branding|social media|photography|cafe|coffee|food|crafts|ceramics|markets|events|pitching|business|hiring manager|workshop\w*|cycling|bikes?|e-bikes|hr|recruit\w*|finance|shop|owner|retail|hospitality|teach\w*|law|legal|consult\w*)\b/g;
const hits = (re, text) => (text.match(re) || []).length;

function terrainSpot(p) {
  const text = [p.headline, ...(p.interests || []), ...(p.skills || [])].join(' · ').toLowerCase();
  const tech = hits(TECH, text) + hits(HALF_TECH, text) / 2, biz = hits(BUSINESS, text);
  const x = .5 + .45 * Math.tanh((tech - biz) / 2);
  let y = { recruiter: .76, partner_seeker: .66, networker: .5, job_seeker: .32 }[p.intent] ?? .5;
  for (const b of p.background) y += { student: -.2, new_in_germany: -.06, b2b: .12, b2c: .1 }[b] || 0;
  if (/\b(founder|co-founder|owner|head|lead|runs|manager|director|ceo|cto)\b/i.test(p.headline || '')) y += .1;
  if (/\byears\b/i.test(p.headline || '')) y += .06;
  const j = n => ((p.id * n) % 17) / 17 - .5; // a steady nudge so equal people don't stack
  return [Math.min(.97, Math.max(.03, x + j(7) * .06)), Math.min(.95, Math.max(.05, y + j(11) * .06))];
}

function drawTerrain(d, W, H) {
  const narrow = W < 600;
  const pad = { l: narrow ? 34 : 56, r: narrow ? 34 : 56, t: narrow ? 136 : 122, b: narrow ? 72 : 68 };
  const w = W - pad.l - pad.r, h = H - pad.t - pad.b;
  const pts = d.people.map(p => { const [x, y] = terrainSpot(p); return { p, x: pad.l + x * w, y: pad.t + (1 - y) * h }; });

  // push apart dots that land on top of each other, so every name stays readable
  const gap = narrow ? 42 : 54;
  for (let k = 0; k < 80; k++) {
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i], b = pts[j], dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy) || .01;
      if (dist >= gap) continue;
      const push = (gap - dist) / 2, ux = dx / dist, uy = dy / dist;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
    }
    for (const q of pts) { q.x = Math.min(W - pad.r, Math.max(pad.l, q.x)); q.y = Math.min(H - pad.b, Math.max(pad.t, q.y)); }
  }

  // the land: who is counted depends on the legend filter
  const land = pts.filter(q => !state.only || q.p.intent === state.only);
  const sig = [W, H, state.only, state.focus?.key, ...land.map(q => `${q.p.id}:${q.x | 0},${q.y | 0}`)].join('|');
  const svg = $('.terrain');
  if (svg.dataset.sig !== sig) {
    svg.dataset.sig = sig;
    svg.innerHTML = contours(land, W, H, Math.min(w, h) * (narrow ? .17 : .13), pad, pts);
  }
  const names = state.focus && d.people.filter(p => state.focus.ids.has(p.id)).map(p => p.id === d.me_id ? 'you' : p.name);
  $('#hint').textContent = state.focus
    ? `${state.focus.name}: ${names.join(', ')} · tap the name again to see everyone`
    : state.only
      ? `Only ${INTENTS[state.only].label.toLowerCase()}s · tap again to see everyone`
      : 'Tap a name on the map to see that crowd';
  return new Map(pts.map(q => [q.p.id, [q.x, q.y]]));
}

// Density on a grid, then marching squares for the contour lines, then the summits.
function contours(land, W, H, sigma, pad, all = land) {
  const cell = 8, nx = Math.ceil(W / cell) + 1, ny = Math.ceil(H / cell) + 1, f = new Float32Array(nx * ny);
  const s2 = 2 * sigma * sigma;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = 0;
    for (const q of land) { const dx = i * cell - q.x, dy = j * cell - q.y; v += Math.exp(-(dx * dx + dy * dy) / s2); }
    f[j * nx + i] = v;
  }
  const max = Math.max(...f);
  if (!land.length || max < .05) return '';
  const levels = [.32, .44, .56, .68, .8, .9].map(k => k * Math.max(max, 1.2));
  const lerp = (a, b, t) => a + (b - a) * t;
  // the heat layer: one pixel per grid cell, smoothed by the browser when it is scaled up
  const cv = Object.assign(document.createElement('canvas'), { width: nx, height: ny }), cx = cv.getContext('2d');
  const img = cx.createImageData(nx, ny), top = Math.max(max, 1.2);
  for (let k = 0; k < f.length; k++) {
    const t = Math.min(1, f[k] / top), a = t < .3 ? 0 : Math.pow((t - .3) / .7, .8);
    img.data.set([255, 95 + (1 - a) * 90, a * 40, a * 150], k * 4); // pale peach → signal orange
  }
  cx.putImageData(img, 0, 0);
  let out = `<image class="heat" href="${cv.toDataURL()}" x="0" y="0" width="${(nx - 1) * cell}" height="${(ny - 1) * cell}" preserveAspectRatio="none"/>`
    + `<path class="cross" d="M${pad.l} ${H / 2}H${W - pad.r}M${W / 2} ${pad.t}V${H - pad.b}"/>`;
  levels.forEach((lv, n) => {
    let dpath = '';
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = f[j * nx + i], b = f[j * nx + i + 1], c = f[(j + 1) * nx + i + 1], e = f[(j + 1) * nx + i];
      const code = (a > lv) << 3 | (b > lv) << 2 | (c > lv) << 1 | (e > lv);
      if (code === 0 || code === 15) continue;
      const x = i * cell, y = j * cell;
      const T = [lerp(x, x + cell, (lv - a) / (b - a)), y], R = [x + cell, lerp(y, y + cell, (lv - b) / (c - b))];
      const B = [lerp(x, x + cell, (lv - e) / (c - e)), y + cell], L = [x, lerp(y, y + cell, (lv - a) / (e - a))];
      const seg = {
        1: [L, B], 2: [B, R], 3: [L, R], 4: [T, R], 5: [L, T, B, R], 6: [T, B], 7: [L, T],
        8: [L, T], 9: [T, B], 10: [L, B, T, R], 11: [T, R], 12: [L, R], 13: [B, R], 14: [L, B],
      }[code];
      for (let k = 0; k < seg.length; k += 2) dpath += `M${seg[k][0].toFixed(1)} ${seg[k][1].toFixed(1)}L${seg[k + 1][0].toFixed(1)} ${seg[k + 1][1].toFixed(1)}`;
    }
    out += `<path class="lv${n >= 4 ? ' high' : ''}" style="--n:${n}" d="${dpath}"/>`;
  });

  // summits: local highs, each named after its corner of the map and how many people stand on it
  const peaks = [];
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v = f[j * nx + i];
    if (v < max * .5 || v < 1.15) continue;
    if ([-1, 0, 1].some(dj => [-1, 0, 1].some(di => (di || dj) && f[(j + dj) * nx + i + di] > v))) continue;
    peaks.push({ x: i * cell, y: j * cell, v });
  }
  peaks.sort((a, b) => b.v - a.v);
  const kept = [], flags = []; // flags: label boxes already placed, so two never overlap
  for (const pk of peaks) if (kept.length < 3 && kept.every(k => Math.hypot(k.x - pk.x, k.y - pk.y) > sigma * 1.6)) kept.push(pk);
  for (const pk of kept) {
    const on = land.filter(q => Math.hypot(q.x - pk.x, q.y - pk.y) < sigma * 1.25);
    if (on.length < 2) continue;
    const tx = (pk.x - pad.l) / (W - pad.l - pad.r), ty = 1 - (pk.y - pad.t) / (H - pad.t - pad.b);
    const side = tx > .62 ? 'tech' : tx < .38 ? 'biz' : 'mix', age = ty > .6 ? 'up' : ty < .4 ? 'new' : 'mid';
    const name = {
      'tech up': 'Senior tech', 'tech mid': 'Tech crowd', 'tech new': 'Tech starters',
      'biz up': 'Business leaders', 'biz mid': 'Business crowd', 'biz new': 'Business starters',
      'mix up': 'Experienced all-rounders', 'mix mid': 'Mixed crowd', 'mix new': 'Newcomers',
    }[`${side} ${age}`];
    // the flag stands just above the highest dot on the hill, and its text stays on screen
    const fy0 = Math.max(pad.t - 2, Math.min(...on.map(q => q.y)) - 34);
    const right = pk.x > W * .6, text = `${name} · ${on.length}`, tw = text.length * 6.6 + 26;
    const span = ax => right ? [ax - tw, ax + 6] : [ax - 6, ax + tw];
    // keep the pill off every dot (and its name) and off the other pills: try above and below the hill,
    // then the same a little to the side (towards the middle) when that column is crowded
    const dotsHit = (ax, y) => { const [x0, x1] = span(ax); return all.filter(q => q.x > x0 - 28 && q.x < x1 + 28 && y > q.y - 30 && y < q.y + 40).length; };
    const hitsFlag = (ax, y) => { const [x0, x1] = span(ax); return flags.some(f => x0 < f.x1 && x1 > f.x0 && Math.abs(y - f.y) < 24); };
    const below = Math.max(...on.map(q => q.y)) + 50; // under the lowest name on the hill
    const ys = [0, -12, -24, -36, -48, -60, 12, 24, 36, 48, 60, 72, 84].map(o => fy0 + o).concat([0, 16, 32].map(o => below + o))
      .filter(y => y > pad.t - 6 && y < H - pad.b);
    const xs = [0, 1, -1, 2, -2, 3].map(k => pk.x + (right ? -1 : 1) * k * 60).filter(ax => span(ax)[0] > 4 && span(ax)[1] < W - 4);
    const spots = xs.flatMap(ax => ys.map(y => [ax, y]));
    // a crowded map (a phone) may have no free spot: then the one that covers the fewest names
    const free = spots.filter(([x, y]) => !hitsFlag(x, y));
    const [ax, fy] = free.length ? free.reduce((best, s_) => dotsHit(...s_) < dotsHit(...best) ? s_ : best) : [pk.x, fy0];
    const [x0, x1] = span(ax);
    flags.push({ x0, x1, y: fy });
    const key = `${side}-${age}`, on_ = state.focus?.key === key;
    out += `<g class="peak${on_ ? ' on' : ''}" data-peak="${key}" data-name="${esc(name)}" data-ids="${on.map(q => q.p.id).join(',')}"`
      + ` transform="translate(${ax.toFixed(0)} ${fy.toFixed(0)})" role="button" tabindex="0">`
      + `<rect x="${right ? -tw + 6 : -6}" y="-9" width="${tw}" height="18" rx="9"/>`
      + `<circle cx="${right ? -tw + 16 : 4}" cy="0" r="3"/>`
      + `<text x="${right ? -tw + 24 : 12}" y="3.5">${esc(text)}</text></g>`;
  }
  return out;
}

function drawBadge(d) {
  const el = $('#badge'), sig = d.unread_from.map(s => s.id).join();
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.hidden = !d.unread_from.length;
  el.innerHTML = html`<ul>${d.unread_from.map(s => html`
    <li><span class="label sq">New note from ${s.name}</span>
      <button class="btn primary" data-id="${s.id}"><span>Open</span></button></li>`)}</ul>`;
}

// ---------- Person card ----------

async function openCard(id) {
  let c;
  try { c = await api(`/api/people/${id}`); } catch (e) { return toast(e.message); }
  const a = c.about, mine = id === state.me.id;
  const rank = state.map?.people.find(p => p.id === id)?.match_rank;
  const sent = c.notes.some(n => n.from_id === state.me.id);
  const li = a.linkedin;
  const rows = [['Company', a.company], ['Background', a.background.map(b => BACKGROUNDS[b]).join(' · ')],
    ['Interests', a.interests.join(' · ')], ['Looking for', a.looking_for], ...liRows(li)].filter(r => r[1]);

  card.innerHTML = html`<article class="card-in">
    <p class="card-top"><span class="tabel" style="--c:var(--${a.intent})">${icon(a.intent)}${INTENTS[a.intent].label}</span>
      ${rank ? html`<span class="label">Match 0${rank}</span>` : ''}
      ${a.is_sample ? html`<span class="label">Sample</span>` : ''}
      <button class="link" data-close>Close</button></p>
    <div class="card-who">${face(a.photo, a.name, a.intent)}
      <div><h2 class="display">${a.name}</h2>${liTags(li)}</div></div>
    ${a.headline && html`<p class="headline">${a.headline}</p>`}
    ${!mine && li?.url ? html`<p class="row"><button class="btn" data-connect><span>Connect on LinkedIn ↗</span></button>
      <span class="label">Copies your note, then opens their profile</span></p>` : ''}
    ${rows.length ? html`<dl class="rows">${rows.map(([k, v]) => html`<div><dt>${k}:</dt><dd>${v}</dd></div>`)}</dl>` : ''}
    ${a.job_ad && html`<details class="jobad"><summary><span class="label">Job ad:</span> ${a.job_ad.trim().split('\n')[0]}</summary>
      <p>${a.job_ad.trim()}</p></details>`}
    ${c.icebreaker && html`<section class="ice"><h3 class="label sq">Icebreaker</h3>
      ${c.reason && html`<p>${c.reason}</p>`}
      <dl class="rows"><div><dt>In common:</dt><dd>${c.icebreaker.common}</dd></div></dl>
      <ol class="starters">${c.icebreaker.starters.map(s => html`<li>${s}</li>`)}</ol></section>`}
    ${!mine && html`<section class="notes"><h3 class="label sq">Notes</h3>
      <ul>${c.notes.map(n => html`<li class="${n.from_id === state.me.id ? 'mine' : ''}">
        <span class="label">${n.from_id === state.me.id ? 'You' : a.name} · ${time(n.sent_at)}</span><p>${n.text}</p></li>`)}</ul>
      <form><textarea class="input" name="text" rows="3" maxlength="500" required aria-label="Write a Note to ${a.name}"
          placeholder="Write a Note to ${a.name}">${!sent && c.icebreaker ? c.icebreaker.note_draft : ''}</textarea>
        <p class="row"><button class="btn primary"><span>Send Note</span></button>
          <span class="label sq error" role="alert" hidden></span></p></form></section>`}
  </article>`;

  const form = $('form', card), connect = $('[data-connect]', card);
  // Connect on LinkedIn (from Hans's app): copy the note to paste into the invite, then open their profile
  if (connect) connect.onclick = async () => {
    const text = (form?.text.value || c.icebreaker?.note_draft || '').trim();
    const tab = window.open(li.url, '_blank', 'noopener');
    if (text) {
      try { await navigator.clipboard.writeText(text); toast('Note copied: paste it into your LinkedIn invite'); }
      catch { toast('Could not copy the note; copy it from the box below'); }
    }
    if (!tab) location.href = li.url; // pop-up blocked: go there in this tab
  };
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const btn = $('.btn', form), error = $('.error', form);
    btn.disabled = true;
    try {
      await api(`/api/people/${id}/notes`, { json: { text: form.text.value } });
      openCard(id); // show the sent Note in the list
    } catch (err) {
      btn.disabled = false;
      error.hidden = false;
      error.textContent = err.message;
    }
  };
  if (!card.open) card.showModal();
  card.scrollTop = 0;
  tick(); // opening the card marked their Notes as read
}

function closeCard() {
  if (!card.open || card.classList.contains('closing')) return;
  card.classList.add('closing');
  setTimeout(() => { card.close(); card.classList.remove('closing'); }, reduced ? 0 : 280);
}
card.onclick = e => { if (e.target === card || e.target.closest('[data-close]')) closeCard(); }; // the backdrop is the dialog itself
card.oncancel = e => { e.preventDefault(); closeCard(); }; // Esc

// ---------- Start over, Leave event: both delete my data; the second tap confirms ----------

document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-exit]');
  if (!btn) return;
  if (!btn.dataset.armed) {
    const label = btn.textContent;
    btn.dataset.armed = '1';
    btn.textContent = btn.dataset.confirm;
    return setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 3000);
  }
  try {
    await api('/api/me', { method: 'DELETE' });
  } catch (err) {
    return toast(err.message);
  }
  state.me = state.map = null;
  state.climbed = false; // a new person sees their score climb again
  sessionStorage.clear();
  history.replaceState(null, '', location.pathname);
  showJoin(btn.dataset.exit === 'leave' ? 'You left. Your data is deleted.' : '');
});

boot();
