# Frontend (static/)

Plain HTML, CSS and JavaScript. No build step. FastAPI serves this folder (plan.md, Task 1).

| File | What it is |
|---|---|
| `index.html` | the single page |
| `app.js` | all screens: Join form → Coach (voice) → Home (Profile + People map) → Person card |
| `api.js` | the only place that calls the backend; switches between real and mock |
| `voice.js` | listening and speaking with the browser's own speech (no AI audio API), plus a keyword fallback for the Join page |
| `mock.js` | a fake backend in the browser, same responses as the real API |
| `styles.css` | base styles, phone first, two columns from 960px |

## Run it without the backend

```bash
python3 -m http.server 5173 --directory static
```

Open `http://localhost:5173/?reset=1`.

- **Mock is on by default.** `?mock=0` uses the real backend, `?mock=1` goes back to mock. The choice is remembered.
- `?reset=1` resets the mock data.
- `?as=anna` acts as Anna in that tab (like `/api/dev/login/{token}`). Join as Hans in one tab, open `?as=anna` in another, send a note and watch "New note from Hans" appear.

## Voice (we use the Anthropic API)

Claude has no speech-to-text or text-to-speech, so voice runs **in the browser**:

- **Listening:** the browser's speech recognition (Chrome, Edge, Safari). Words appear live while the person talks. EN/DE toggle on the Join page; the choice is remembered. Note: Chrome sends the audio to Google's speech service, so mention it in the privacy text.
- **Speaking:** the browser's built-in voice reads the coach's questions. No `/api/me/questions/{i}/audio` needed.
- **Fallback:** in a browser without speech recognition (Firefox), it records audio and sends it to `POST /api/voice/transcribe`, **only if the backend offers it**. Otherwise people type.

### Join page: say it, and the form fills in
The person taps the mic and says something like *"I'm Hans. I work in the bike business and I'm looking for a new job."* The frontend sends the text to Claude through the backend, then fills in name, intent, background and (for recruiters) the job ad. **It never ticks the consent box and never joins by itself**: the person checks the form and taps "Join the event".

**New endpoint for the backend: `POST /api/intro/parse`** (no cookie needed)
Body: `{ "text": "I'm Hans. I work in the bike business and I'm looking for a new job." }`
Returns:
```json
{ "name": "Hans", "intent": "job_seeker", "background": [], "job_ad": null }
```
- `intent`: one of `recruiter | job_seeker | partner_seeker | networker`, or `null` if unclear.
- `background`: any of `b2b | b2c | new_in_germany | student`.
- `job_ad`: only for recruiters, the job as they described it, else `null`.
- One Claude call with structured output (tool use / JSON schema). Use a fast model; it should answer in about a second.
- Until this endpoint exists (404), the frontend uses simple keyword rules in `voice.js`, which work for the demo sentences.

## Response shapes the frontend expects

These follow plan.md's API table. **Backend: please return these fields** (extra fields are fine).

### `POST /api/events/{event_id}/join`
Body: `{ name, background: ["b2b"|"b2c"|"new_in_germany"|"student"], intent: "recruiter"|"job_seeker"|"partner_seeker"|"networker", job_ad: string|null, linkedin_url: string|null, consent: true }`
Returns: `{ id, event_id, status }` and sets the cookie.

### `GET /api/me` (401 if no cookie / person deleted)
```json
{ "id": 12, "event_id": 1, "name": "Hans Luna", "intent": "job_seeker", "background": [],
  "status": "scraping | asking | thinking | ready", "questions": ["…", "…"] }
```
The frontend polls this every 1.2 s until `status` is `asking` or `ready`.

### `POST /api/me/answers`
Body: `{ "answers": ["…", "…"] }` → `{ "status": "thinking" }`

### `POST /api/voice/transcribe` (optional fallback, see Voice)
Multipart field **`file`** (`answer.webm`, or `answer.m4a` on iPhone) → `{ "text": "…" }`

### `GET /api/me/profile`
```json
{
  "suggestions": [{ "id": 101, "field": "headline|about|skills|experience", "text": "…",
                    "points": [{ "job_ad_id": 1, "points": 12 }], "state": "open|accepted|ignored" }],
  "scores": [{ "job_ad_id": 1, "before": 48, "after": 81 }],
  "job_ads": [{ "id": 1, "text": "Bike mechanic at BikeCo. …", "recruiter": "Anna Weber", "company": "BikeCo" }]
}
```
- `scores` is empty unless the person is a Job seeker. If `after` is missing the screen shows `before`.
- **`job_ads` is new, not in plan.md yet.** The screen needs it to show the job title and recruiter next to each score. The title is the first sentence of `text`.

### `POST /api/me/suggestions/{id}/accept` and `/ignore`
Returns `{ "scores": [ …same shape as above… ] }`

### `GET /api/events/{event_id}/map` (polled every 3 s)
```json
{
  "me_id": 12,
  "event": { "id": 1, "name": "Claude Impact Lab Munich" },
  "people": [{ "id": 1, "name": "Anna Weber", "intent": "recruiter", "background": ["b2c"], "is_sample": false }],
  "matches": [{ "person_id": 1, "rank": 1 }],
  "unread_notes": 1,
  "unread_from": [{ "person_id": 12, "name": "Hans Luna", "count": 1 }]
}
```
- `people` includes me. Only people with status `ready`.
- **`event` and `unread_from` are new.** `unread_from` gives the "New note from Hans" banner.

### `GET /api/people/{person_id}` (marks Notes to me as read)
```json
{
  "id": 1, "name": "Anna Weber", "intent": "recruiter", "background": ["b2c"], "is_sample": false,
  "summary": { "headline": "…", "company": "BikeCo", "about": "…", "interests": ["…"], "looking_for": "…" },
  "job_ad": "…",
  "match": { "rank": 1, "reason": "…", "icebreaker": { "common": "…", "starters": ["…","…","…"], "note_draft": "…" } },
  "notes": [{ "id": 5, "from_id": 12, "to_id": 1, "text": "…", "sent_at": "2026-12-10T13:44:00Z" }]
}
```
`match` is `null` when this person isn't one of my top 3.

### `POST /api/people/{person_id}/notes`
Body: `{ "text": "…" }` (1–500 characters) → 201 with the note.

### `DELETE /api/me`
Used by "Start over" and "Leave event". Then the Join form shows again.

## Not done yet
- Voice was only tested with "Type it instead" / "Type instead". The 🎤 needs a real microphone and a real browser, on HTTPS or localhost. Test it on a phone once the app is deployed.
