# Implementation Plan: LinkedIn Coach backend

## Overview

The backend for the hackathon demo in [SPEC.md](../SPEC.md): a FastAPI server with a JSON-file database, the Coach's AI steps (OpenAI through LangChain), OpenAI voice, the People map, Person cards, Notes and data deletion. **The events scraper is mocked**: it returns data from a JSON file, behind the same function signature the real scraper will use, so swapping it in later touches one file. **The LinkedIn scraper calls Apify** when `APIFY_TOKEN` is set, and reads the same kind of mock JSON files when it's empty (Task 20). The frontend is not in this plan; the backend serves whatever lands in `static/`.

Detailed tasks with acceptance criteria: [todo.md](todo.md).

## Architecture decisions

- **One module per feature area, each with its own FastAPI router.** Parallel subagents then edit different files and never collide. `main.py` includes every router from day one, so no lane touches it.
- **Contracts first.** Task 2 writes every shared Pydantic model and every cross-module function signature as a stub. Lanes code against the stubs; tests use fakes from `conftest.py`. No lane edits `models.py`, `db.py`, `main.py` or `conftest.py`; a lane that needs a contract change stops and reports.
- **The database is one JSON file, no SQL.** The whole file is loaded into memory at startup. Every change goes through `with db.transaction() as data:`, which holds one global lock, lets you edit the lists, then writes the whole file safely: to a temp file first, then renamed over the old one, so a crash never leaves half a file. Deleting a person or an event goes through `db.delete_person` / `db.delete_event`, which also remove their suggestions, matches and notes. `ponytail:` global lock and whole-file rewrite are fine for a demo of about 20 people; move to SQLite if it ever grows to thousands.
- **Slow work runs in the background.** Join and answers return at once; the scrape and AI steps run as FastAPI background tasks and move `person.status` along: `scraping → asking → thinking → ready`. The frontend polls `GET /api/me`.
- **Nothing can leave a person stuck.** Scrape timeout (30 s) → continue without LinkedIn. Questions step fails → 2 fixed fallback questions. Profile step fails → Summary from the join form, no Suggestions, status still `ready`.
- **AI output is never trusted blindly.** Every structured result is validated: exactly 2 questions (topped up from fixed ones), at most 3 Matches, Match ids must exist in the event and not be the person themselves, scores clamped to 0–100.
- **No free-form dicts in AI schemas.** OpenAI's strict structured output rejects open-ended `dict` fields.
- **Profile first, event second (changed 2026-12-10).** Join form → Coach → Suggestions with one general Profile score → event picker (Luma events, the Coach's Event picks) → People map for that event. The score no longer depends on an event's job ads.
- **Tests never call OpenAI.** `conftest.py` replaces the Coach, voice and scraper functions with fast fakes. One manual script (`scripts/smoke_ai.py`) runs the real AI steps.
- **Login is a cookie.** Joining sets an `httponly` cookie with a random token; `db.current_person` reads it.

## File layout

```
app/
  main.py       app, lifespan, includes all routers, serves static/        (Task 1)
  models.py     all shared Pydantic models (the contracts)                (Task 2)
  db.py         JSON store: transaction(), delete helpers, current_person (Task 3)
  coach.py      AI steps: questions, profile, matches, event picks        (stubs T2 → T6, T7, T19)
  scrapers.py   LinkedIn scraper (Apify, or mock without APIFY_TOKEN)     (stub T2 → T4 mock → T20)
                + Luma events scraper (Apify, or example events)          (stub T2 → T19)
  voice.py      OpenAI speech-to-text and text-to-speech + their routes   (stub T2 → T8)
  join.py       join (no event yet), /api/me, answers                     (T5, T12)
  events.py     event picker: Luma events, Event picks, picking one       (T19)
  people.py     People map, Person card                                   (T10)
  profile.py    Profile part: Suggestions and the Profile score           (T13)
  notes.py      sending Notes                                             (T15)
  matching.py   recompute_matches(event_id)                               (stub T2 → T14)
  cleanup.py    Leave event, 24-hour deletion                             (stub T1 → T11)
mocks/linkedin/*.json                                                     (T4)
seed_data.json, scripts/seed.py, scripts/reset.py, scripts/smoke_ai.py    (T9, T17)
tests/conftest.py + one test file per task
tests/fixtures/apify_linkedin_profiles.json   trimmed real Apify output     (T20)
```

## Contracts (built in Phase 0, shared by every lane)

The source of truth is now the code: `app/models.py`, `app/db.py` and the stubs. Summary below.

```python
# models.py: enums
Background = Literal["b2b", "b2c", "new_in_germany", "student"]
Intent     = Literal["recruiter", "job_seeker", "partner_seeker", "networker"]

JoinForm(name, background: list[Background], intent: Intent, job_ad: str | None,
         linkedin_url: str | None, consent: Literal[True])
LinkedInProfile(full_name, headline, about, location, current_company,
                experience: list[Experience(title, company, years)], skills: list[str],
                education: list[str], photo_url: str | None)       # the seam for the real Apify scraper
Summary(headline, company, about, interests: list[str], looking_for)
SuggestionOut(field: Literal["headline","about","skills","experience"], text, points: int)
ProfileResult(summary: Summary, suggestions: list[SuggestionOut], score: int)   # one score, everyone
PersonBrief(id, name, intent, background, summary: Summary | None, job_ad, is_sample)
Icebreaker(common: str, starters: list[str], note_draft: str)      # starters cut to 3, note cut to 500 chars
MatchOut(person_id: int, reason: str, icebreaker: Icebreaker)
EventItem(id: str, title, url, starts_at, ends_at, city, venue, categories, cover_url, about)  # id = Luma's short id
EventPick(event_id: str, reason)
# Wrappers for structured output (a top-level schema must be an object):
Questions(questions)  Matches(matches)  EventPicks(picks)         # lists cut to 2 / 3 / 5
# AI output models have no defaults (OpenAI structured output wants every field required).
# Limits cut extras instead of rejecting, so one long AI answer never fails a step.

# coach.py
async def ask_questions(form, profile: LinkedInProfile | None) -> list[str]            # ≤ 2
async def build_profile(form, profile, answers: list[str]) -> ProfileResult
async def pick_matches(me: PersonBrief, others: list[PersonBrief]) -> list[MatchOut]  # ≤ 3
async def pick_events(me: PersonBrief, events: list[EventItem]) -> list[EventPick]   # ≤ 5

# scrapers.py (Apify with APIFY_TOKEN; LinkedIn mocks / example events without)
async def scrape_linkedin(url: str) -> LinkedInProfile | None
async def fetch_events(city: str, days: int = 30) -> list[EventItem]      # Luma, a city's next 30 days
async def fetch_luma_event(url: str) -> EventItem | None                   # one Luma event from its link

# voice.py
async def transcribe(audio: bytes, filename: str) -> str
async def speak(text: str) -> bytes        # mp3

# matching.py
async def recompute_matches(event_id: int) -> None        # no-op until Task 14

# db.py
with db.transaction() as data: ...    # change data; file written at the end; rolled back on error
with db.read() as data: ...           # look only; nothing written (use for polling endpoints)
db.add_person(data, event_id=, name=, intent=, ...) -> dict    # the one place a person record is shaped
db.person(data, id)  db.event(data, id)  db.next_id(data, kind)  db.now_iso()
db.delete_person(data, id)  db.delete_event(data, id)          # also remove what points at them
db.load_brief(data, id) -> PersonBrief   db.ready_briefs(data, event_id) -> list[PersonBrief]
Depends(db.current_person) -> dict                              # a copy of my record, or 401
```

**Two rules every lane must follow:**
- Call other modules through the module: `coach.ask_questions(...)`, `scrapers.scrape_linkedin(...)`, `voice.speak(...)`. Never `from app.coach import ask_questions`: the test fakes replace the module attribute, and a direct import would call the real OpenAI in tests.
- No `await` inside `db.transaction()` or `db.read()`.

## API

| Method | Path | Task | What it does |
|---|---|---|---|
| GET | `/api/health` | 1 | liveness check |
| POST | `/api/join` | 5 | Join form → person (no event yet) + cookie; starts scrape and questions |
| GET | `/api/me` | 5 | my status, my questions, my basics, my event (null until picked) |
| POST | `/api/me/answers` | 12 | answers → profile step → `ready` |
| GET | `/api/me/questions/{i}/audio` | 8 | question *i* as mp3 (cached) |
| POST | `/api/voice/transcribe` | 8 | recorded audio → text |
| GET | `/api/me/intro/audio` · `/api/me/outro/audio` | 21 | the Coach's spoken hello and goodbye (fixed text with my name, no AI call) |
| POST | `/api/voice/session` | 21 | while I'm `asking`: a 60-second OpenAI token for live transcription (the real key stays on the server), plus the hello and goodbye text |
| GET | `/api/me/profile` | 13 | my Suggestions and my Profile score before → after |
| POST | `/api/me/suggestions/{id}/deny` | 13 | every Suggestion starts accepted; denying one returns the new score and my Summary without it |
| GET | `/api/me/events?city=Munich` | 19 | when `ready`: the city's Luma events (6 h cache), events with people here first, then my Event picks, then by date |
| POST | `/api/me/event` | 19 | `{event_id}` or `{url}` of a Luma event: puts me in it (made on its first pick), then Matches recomputed |
| GET | `/api/events/{event_id}/map` | 10 | everyone on the map, my Match ranks, my unread Notes count |
| GET | `/api/people/{person_id}` | 10 | Person card: About them, the reason and Icebreaker if a Match, Notes between us (marks them read) |
| POST | `/api/people/{person_id}/notes` | 15 | send a Note |
| DELETE | `/api/me` | 11 | Leave event / Start over: delete my data, clear cookie |
| GET | `/api/dev/login/{token}` | 10 | demo only (`DEV_LOGIN=1`): act as a seeded person, e.g. Anna's phone |

## Data: one JSON file

`DB_PATH` (default `data/db.json`) holds one object with five lists. Records nest their own data (no `_json` columns):

```json
{
  "events":      [{"id": 1, "name": "", "city": "", "starts_at": "", "ends_at": "", "luma_id": null, "venue": ""}],
  "people":      [{"id": 1, "event_id": null, "token": "", "name": "", "background": [], "intent": "",
                   "job_ad": null, "linkedin_url": null, "linkedin": null, "questions": [], "answers": [],
                   "summary": null, "score": null, "event_picks": null, "status": "scraping", "is_sample": false,
                   "seeded": false, "created_at": ""}],
  "suggestions": [{"id": 1, "person_id": 1, "field": "headline", "text": "", "points": 0, "state": "accepted"}],
  "matches":     [{"person_id": 1, "other_id": 2, "rank": 1, "reason": "", "icebreaker": {}}],
  "notes":       [{"id": 1, "event_id": 1, "from_id": 1, "to_id": 2, "text": "", "sent_at": "", "read_at": null}]
}
```

## Task list

### Phase 0: Foundation (one agent, in order)
- [x] Task 1: Project skeleton; the app boots
- [x] Task 2: Contracts: shared models, stubs and test fakes
- [x] Task 3: JSON store and the current-person cookie

**Checkpoint 0:** app boots, `/api/health` is 200, `pytest` passes, contracts reviewed by you.

### Phase 1: five lanes in parallel
| Lane | Tasks (in order) | Files it owns |
|---|---|---|
| A | 4 Mock LinkedIn scraper → 5 Join flow | `scrapers.py`, `mocks/linkedin/`, `join.py` |
| B | 6 Coach questions + tailoring → 7 Coach profile + matches | `coach.py`, `scripts/smoke_ai.py` |
| C | 8 Voice | `voice.py` |
| D | 9 Seed and reset → 10 People map + Person card | `seed_data.json`, `scripts/seed.py`, `scripts/reset.py`, `people.py` |
| E | 11 Leave event + 24-hour deletion | `cleanup.py` |

**Checkpoint 1 (done, except the real-AI smoke run):** all lanes merged, all tests pass, a seeded map is visible, a fake-AI join reaches `asking`.

### Phase 2: four lanes in parallel
| Lane | Task | Files it owns |
|---|---|---|
| A | 12 Answers → Profile step | `join.py` |
| F | 13 Suggestions, Profile score, deny | `profile.py` |
| G | 14 Matches + Icebreakers | `matching.py` |
| H | 15 Notes | `notes.py` |

**Checkpoint 2 (done):** the whole demo works end to end with fake AI.

### Phase 3: integration (one agent)
- [x] Task 20: Real LinkedIn scraper (Apify), ported from Hans's PR #1 (live run: 10.8 s, $0.004)
- [x] Task 16: Demo-flow test with fakes
- [x] Task 17: Real-AI smoke run (gpt-5.4-mini, 6 runs on 2026-12-10: questions 1.7–3.1 s, profile 12.5–33.3 s, matches 7.7–12.5 s; Anna #1 in 6 of 6). Scoring tuned to judge the profile as written (headline and About weigh most): Hans now climbs 40–54 → 80 when he accepts every Suggestion, Anna still #1 in 3 of 3
- [x] Task 21: Hands-free voice conversation with live transcription (the user's design; built 2026-12-10, checked against real OpenAI with a recorded voice; a real microphone and a phone not yet tried)
- [ ] Task 18: Deploy setup and rehearsal checklist (README written; hosting provider still open)

**Checkpoint 3:** the demo works with real OpenAI on the deployed HTTPS URL.

### Phase 4: Later feature (mocked events)
- [x] Task 19: Event picker with real Luma events and the Coach's Event picks; the profile now comes before the event (built 2026-12-10)

**Checkpoint 4:** Event picks appear for Hans; everything else still passes.

## How to run it with subagents

1. Run Phase 0 yourself (or one agent). Review the contracts in `models.py` before going on: every lane depends on them.
2. For Phase 1, start one subagent per lane, each in its own git worktree, with this brief: the lane's tasks from `todo.md`, SPEC.md, CONTEXT.md, and these rules:
   - edit only the files your lane owns, plus your own test files;
   - never edit `models.py`, `db.py`, `main.py` or `tests/conftest.py`; if a contract is missing, stop and report;
   - finish with `pytest` green for your test files.
3. Merge the lanes one by one, run the full test suite, then do Checkpoint 1.
4. Repeat for Phase 2. Phases 3 and 4 run in a single agent.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| OpenAI structured output rejects a schema (open-ended dicts, optional fields) | High | Lists of objects instead of dicts; Task 17 runs every schema against the real API early |
| The AI returns ids that don't exist, or ranks Anna below #1 | High | Validate ids (Task 7); seed data with Anna as the only fitting Recruiter; Task 17 checks Anna is #1 in 5 of 5 runs |
| AI steps too slow on stage | Med | Questions step at low reasoning effort; one call per step; latency printed in Task 17 |
| iPhones record audio as mp4, not webm | Med | `transcribe` passes the real filename/extension; Task 8 tests both |
| Two people finish at once and both recompute Matches | Low | Last write wins; each run replaces the whole set for a person. `ponytail:` note in code |
| Apify's real output drifts from what the mapping expects | Med | `scrapers.to_profile` maps it onto `LinkedInProfile`, tolerates left-out sections and is tested on two trimmed real runs; a failed or slow scrape (past 30 s) means the Coach goes on without LinkedIn (Task 20) |
| Two background tasks write at once and one change is lost | Med | Every read-modify-write goes through `db.transaction()` with one global lock; never hold a copy of the data across an AI call |
| A crash mid-write corrupts the JSON file | Low | Write to a temp file, then rename it over the old one |

## Open questions

- ~~Who builds the frontend?~~ Built on 2026-12-10 in `static/` (plain HTML, CSS and JS), styled after continuance.ai. Not yet tried on a real phone, where the microphone needs HTTPS.
- **Which OpenAI chat model?** Lane B set `MODEL = "gpt-5.4-mini"` in `coach.py` (fast, takes `reasoning_effort`, not deprecated in the installed SDK). Confirm it before Task 17. Voice uses `gpt-transcribe` and `gpt-4o-mini-tts`; every text-to-speech model in the SDK is marked deprecated (shutdown 2027-01-06), so swap `SPEECH_MODEL` in `voice.py` when a successor ships.
- **Event picks (Task 19) were "Later" in the spec.** You asked for every feature, so it's in, as the last phase. Drop it if time runs short.
- **Hosting provider:** needs HTTPS, no sleeping and a persistent disk (Task 18).
