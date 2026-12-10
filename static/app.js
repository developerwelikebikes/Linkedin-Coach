// LinkedIn Coach frontend. No framework, no build step: GET /api/me decides which screen shows.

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

const state = { me: null, event: null, map: null, timers: [] };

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

function screen(name, content) {
  state.timers.forEach(clearInterval);
  state.timers = [];
  audio.pause();
  audio.onplaying = audio.onpause = audio.onended = null;
  if (name !== 'coach' && stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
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
  localStorage.setItem('event', state.me.event_id);
  go();
}
const go = () => ({ scraping: showWait, thinking: showWait, asking: showCoach }[state.me.status] || showHome)();

// ---------- 1. Join form ----------

async function showJoin(notice = '') {
  const id = new URLSearchParams(location.search).get('event') || localStorage.getItem('event');
  if (!id) return showMessage("Scan the event's QR code to join");
  let ev;
  try {
    ev = state.event = await api(`/api/events/${encodeURIComponent(id)}`);
  } catch (e) {
    return e.status === 404 ? showMessage('This event does not exist') : showMessage('Cannot reach the server', 'Try again', () => showJoin());
  }
  if (ev.ended) return showMessage('This event has ended');

  screen('join', html`<section class="join">
    <div class="join-head">
      <p class="label sq">${ev.city}</p>
      <h1 class="display" style="--chars:${chars(ev.name)}">${ev.name}</h1>
      ${notice && html`<p class="label sq" role="status">${notice}</p>`}
    </div>
    <form class="form">
      <label class="field"><span class="label">Name</span>
        <input class="input" name="name" required maxlength="80" autocomplete="given-name"></label>
      <fieldset class="field"><legend class="label">Background <span>(optional)</span></legend>
        <div class="checks">${Object.entries(BACKGROUNDS).map(([k, v]) => html`
          <label class="check"><input type="checkbox" name="background" value="${k}"><span>${v}</span></label>`)}</div></fieldset>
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
          <span>Share my card with people at this event, and read my LinkedIn profile.</span></label>
        <p class="label">Everything is deleted 24 hours after the event ends. You can leave at any time.</p>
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
      name: f.get('name').trim(),
      background: f.getAll('background'),
      intent: f.get('intent'),
      job_ad: f.get('job_ad') || null,
      linkedin_url: link ? (/^https?:\/\//i.test(link) ? link : 'https://' + link) : null,
      consent: f.has('consent'),
    };
    submit.disabled = true;
    try {
      await api(`/api/events/${ev.id}/join`, { json: body });
      sessionStorage.setItem('link', link ? '1' : '');
      history.replaceState(null, '', location.pathname); // a later reload must not re-read ?event=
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
    ? ['The Coach is writing your profile', 20, ['Summary', 'Suggestions', 'Matches']]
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

function showCoach() {
  const questions = state.me.questions, answers = [];
  let i = 0, rec = null, holding = false, tick = 0;
  const zone = () => $('#answer');

  const ask = () => {
    screen('coach', html`<section class="coach">
      <div class="coach-top">
        <p class="label sq">Question ${i + 1} of ${questions.length}</p>
        <button class="listen" id="listen" aria-pressed="false">${wave(7)}<span>Listen</span></button>
      </div>
      <div class="coach-q">
        <h1 class="display question">${questions[i].split(/\s+/).map(w => html`<span class="w">${w}</span> `)}</h1>
        <p class="label by">The Coach</p>
      </div>
      <div class="answer" id="answer"></div>
      ${exitLinks()}</section>`);

    // The words light up at the pace of the voice.
    const words = $$('.w'), listen = $('#listen');
    const reveal = step => words.forEach((w, n) => setTimeout(() => w.classList.add('on'), n * step));
    const playing = on => { listen.setAttribute('aria-pressed', on); listen.lastChild.textContent = on ? 'Playing' : 'Listen'; };
    audio.onplaying = () => playing(true);
    audio.onpause = audio.onended = () => playing(false);
    audio.src = `/api/me/questions/${i}/audio`;
    audio.play().then(
      () => reveal(isFinite(audio.duration) ? audio.duration * 900 / words.length : 300),
      () => reveal(60), // autoplay blocked or no voice: show the text, keep Listen
    );
    listen.onclick = () => {
      if (!audio.paused) return audio.pause();
      audio.currentTime = 0;
      audio.play().catch(() => toast('The voice is not available right now'));
    };
    idle();
  };

  const idle = (hint = '') => {
    delete zone().dataset.rec;
    zone().innerHTML = html`${deck()}
      <button class="btn primary hold" id="hold" aria-pressed="false">${icon('mic')}${wave(24)}<span>Tap to talk</span></button>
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

  // They always see the text before it is sent.
  const review = (text, hint = '') => {
    zone().innerHTML = html`
      <label class="field"><span class="label">Your answer</span>
        <textarea class="input" id="text" rows="4" maxlength="1000">${text}</textarea></label>
      <p class="row"><button class="btn primary" id="send"><span>Send</span></button>
        <button class="link" id="again">${text ? 'Record again' : 'Use voice'}</button>
        <span class="label" role="status">${hint}</span></p>`;
    const box = $('#text'), send = $('#send');
    const sync = () => send.disabled = !box.value.trim();
    box.oninput = sync;
    sync();
    if (!text) box.focus();
    $('#again').onclick = () => idle();
    send.onclick = async () => {
      answers[i] = box.value.trim();
      if (++i < questions.length) return ask();
      send.disabled = true;
      try {
        await api('/api/me/answers', { json: { answers } });
        state.me.status = 'thinking';
        showWait();
      } catch (e) {
        if (e.status === 409) return boot(); // already answered in another tab
        i--;
        send.disabled = false;
        toast(e.message);
      }
    };
  };

  ask();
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

// ---------- 4. Home: Profile and People map ----------

async function showHome() {
  if (!state.event) state.event = await api(`/api/events/${state.me.event_id}`).catch(() => null);
  showTab();
}

function showTab() {
  const tab = location.hash === '#people' ? 'people' : 'profile';
  $$('a', nav).forEach(a => a.hash === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (card.open) card.close();
  (tab === 'people' ? showPeople : showProfile)();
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
  const titles = Object.fromEntries(p.scores.map(s => [s.job_ad_id, s.title || 'this job ad']));

  root.innerHTML = html`
    <div class="side">
      <header class="who">
        <h1 class="display" style="--chars:${chars(me.name)}">${me.name}</h1>
        <p class="label sq">${[INTENTS[me.intent].label, ...me.background.map(b => BACKGROUNDS[b])].join(' · ')}</p>
        <p class="headline" id="headline">${p.summary?.headline}</p>
      </header>
      ${p.scores.length ? html`<ul class="fit">${p.scores.map(s => html`
        <li data-ad="${s.job_ad_id}" ${s.after === s.before ? 'data-same' : ''}>
          <span class="label">Your fit for <b>${titles[s.job_ad_id]}</b></span>
          <span class="score display"><span class="before">${s.before}</span><span class="arrow" aria-hidden="true">→</span><span class="after">${s.after}</span></span>
        </li>`)}</ul>` : ''}
      ${p.no_job_ads ? html`<p class="label sq">No job ads at this event yet</p>` : ''}
      ${exitLinks()}
    </div>
    <div class="main">
      <h2 class="label sq">Suggestions for your LinkedIn profile</h2>
      ${p.suggestions.length ? html`<ul class="sugs">${p.suggestions.map(s => html`
        <li class="sug" data-id="${s.id}" data-state="${s.state}">
          <p class="sug-head"><span class="tabel">${s.field}</span>
            ${s.points.filter(x => x.points > 0 && titles[x.job_ad_id]).map(x => html`<span class="label"><b>+${x.points}</b> for ${titles[x.job_ad_id]}</span>`)}</p>
          <p class="sug-text">${s.text}</p>
          <p class="row"><button class="btn" data-do="deny"><span>Deny</span></button>
            <span class="label sq state">Denied</span>
            <button class="link" data-do="copy">Copy</button></p>
        </li>`)}</ul>` : html`<p class="empty">The Coach has no Suggestions for you.</p>`}
    </div>`;

  if (!state.climbed) {
    state.climbed = true;
    for (const s of p.scores) {
      const el = $(`.fit [data-ad="${s.job_ad_id}"] .after`);
      el.textContent = s.before;
      count(el, s.after);
    }
  }

  root.onclick = async e => {
    const btn = e.target.closest('[data-do]');
    if (!btn) return;
    const row = btn.closest('.sug'), s = p.suggestions.find(x => x.id === +row.dataset.id);
    if (btn.dataset.do === 'copy') return copy(s.text, btn);
    btn.disabled = true;
    try {
      const { scores, summary } = await api(`/api/me/suggestions/${s.id}/deny`, { method: 'POST' });
      row.dataset.state = s.state = 'denied';
      $('#headline').textContent = summary?.headline ?? ''; // what others see again
      for (const sc of scores) { // the points go at once, no second AI call
        const li = $(`.fit [data-ad="${sc.job_ad_id}"]`);
        if (!li) continue;
        li.toggleAttribute('data-same', sc.after === sc.before);
        count($('.after', li), sc.after);
      }
    } catch (err) {
      if (err.status === 409) return showProfile(); // denied in another tab
      btn.disabled = false;
      toast(err.message);
    }
  };
}

function showPeople() {
  screen('home', html`<section class="people">
    <h1 class="display" aria-label="People map">People</h1>
    <div class="map" id="map"><svg class="rings" aria-hidden="true"></svg></div>
    <div class="badge" id="badge" hidden></div>
    <footer class="hud">
      <ul class="legend">${Object.entries(INTENTS).map(([k, v]) => html`
        <li><span class="chip" style="--c:var(--${k})">${icon(k)}</span>${v.label}</li>`)}</ul>
      <p class="label" id="event"></p>
      ${exitLinks()}
    </footer></section>`);
  const open = e => { const el = e.target.closest('[data-id]'); if (el) openCard(+el.dataset.id); };
  $('#map').onclick = $('#badge').onclick = open;
  if (state.map) { drawMap(state.map); drawBadge(state.map); }
}
addEventListener('resize', () => state.map && $('#map') && drawMap(state.map));

// Me in the middle, my Matches on the inner ring, everyone else further out.
function drawMap(d) {
  const box = $('#map'), W = box.clientWidth, H = box.clientHeight, cx = W / 2, cy = H / 2;
  const R = Math.min(W, H) / 2 - (W < 900 ? 40 : 64); // room for the labels under the outer dots
  const others = d.people.filter(p => p.id !== d.me_id);
  const matches = others.filter(p => p.match_rank).sort((a, b) => a.match_rank - b.match_rank);
  const rest = others.filter(p => !p.match_rank);
  const mid = rest.length > 8 ? R * .72 : R; // a second outer ring once one gets crowded
  const at = (r, deg) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180)];
  const pos = new Map([[d.me_id, [cx, cy]]]);
  matches.forEach((p, i) => pos.set(p.id, at(R * .4, -90 + i * 120)));
  rest.forEach((p, i) => pos.set(p.id, at(i % 2 ? mid : R, -90 + (i + .5) * 360 / rest.length)));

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
    const sig = JSON.stringify(p);
    if (el.dataset.sig === sig) continue; // unchanged: leave it alone so nothing re-animates
    el.dataset.sig = sig;
    el.classList.toggle('me', mine);
    el.toggleAttribute('data-rank', !!p.match_rank);
    el.toggleAttribute('data-sample', p.is_sample);
    el.style.setProperty('--c', mine ? 'var(--ink)' : `var(--${p.intent})`);
    el.setAttribute('aria-label', [p.name, mine ? 'you' : INTENTS[p.intent].label,
      p.match_rank && `Match ${p.match_rank}`, p.is_sample && 'Sample'].filter(Boolean).join(', '));
    el.innerHTML = html`${mine ? 'You' : icon(p.intent)}
      <span class="dot-label"><b>${p.match_rank ? `0${p.match_rank} ` : ''}${p.name}</b>${p.is_sample ? raw('<i>Sample</i>') : ''}
        ${p.background.length ? html`<i class="bg">${p.background.map(b => SHORT[b]).join(' · ')}</i>` : ''}</span>`;
  }
  const ids = new Set(d.people.map(p => String(p.id)));
  $$('.dot', box).forEach(el => ids.has(el.dataset.id) || el.remove());
  $('#event').textContent = [state.event?.name, state.event?.city, `${d.people.length} people`].filter(Boolean).join(' · ');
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
  const rows = [['Company', a.company], ['Background', a.background.map(b => BACKGROUNDS[b]).join(' · ')],
    ['Interests', a.interests.join(' · ')], ['Looking for', a.looking_for]].filter(r => r[1]);

  card.innerHTML = html`<article class="card-in">
    <p class="card-top"><span class="tabel" style="--c:var(--${a.intent})">${icon(a.intent)}${INTENTS[a.intent].label}</span>
      ${rank ? html`<span class="label">Match 0${rank}</span>` : ''}
      ${a.is_sample ? html`<span class="label">Sample</span>` : ''}
      <button class="link" data-close>Close</button></p>
    <h2 class="display">${a.name}</h2>
    ${a.headline && html`<p class="headline">${a.headline}</p>`}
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

  const form = $('form', card);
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
  sessionStorage.clear();
  history.replaceState(null, '', location.pathname);
  showJoin(btn.dataset.exit === 'leave' ? 'You left. Your data is deleted.' : '');
});

boot();
