# LinkedIn Coach backend: tasks

Overview, contracts, API table and subagent lanes: [plan.md](plan.md). Product rules: [SPEC.md](../SPEC.md). Words: [CONTEXT.md](../CONTEXT.md).

**Mocked, not built:** the events scraper (Task 19), which reads a JSON file behind the real function signature. **The LinkedIn scraper is real (Task 20):** it calls Apify when `APIFY_TOKEN` is set, and falls back to Task 4's mock JSON files when it's empty, which is what the tests and offline dev use.

**Setup (PowerShell, once):**

```powershell
python -m venv .venv
```
```powershell
.venv\Scripts\pip install -r requirements.txt
```

**Run one task's tests:** `.venv\Scripts\python -m pytest tests\test_<name>.py -q`
**Run the server:** `.venv\Scripts\uvicorn app.main:app --reload`

---

## Phase 0: Foundation (one agent, in order)

## Task 1: Project skeleton; the app boots

**Description:** Create the Python project: `requirements.txt` (fastapi, uvicorn[standard], python-multipart, langchain-openai, openai, python-dotenv, pytest, httpx), `.env.example`, `.gitignore`, and `app/main.py` with the FastAPI app. `main.py` includes a router from every feature module, created here as empty `router = APIRouter()` stubs, so no later lane ever edits `main.py`. Its lifespan starts `cleanup.loop()` (a stub here). It serves `static/` if that folder exists, plus `GET /api/health`.

**Acceptance criteria:**
- [x] `uvicorn app.main:app` starts and `GET /api/health` returns `{"ok": true}`
- [x] `join`, `people`, `profile`, `notes`, `voice` and `cleanup` each exist with an empty router that `main.py` includes
- [x] `.env` is git-ignored; `.env.example` lists `OPENAI_API_KEY`, `DB_PATH`, `MOCK_SCRAPE_SECONDS`, `DEV_LOGIN`

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_health.py -q`
- [x] Manual check: start the server, then `Invoke-RestMethod http://127.0.0.1:8000/api/health`

**Dependencies:** None

**Files likely touched:**
- `requirements.txt`, `.env.example`, `.gitignore`
- `app/__init__.py`, `app/main.py`
- `app/join.py`, `app/people.py`, `app/profile.py`, `app/notes.py`, `app/voice.py`, `app/cleanup.py` (one-line stubs)
- `tests/test_health.py`

**Estimated scope:** Medium (many files, all tiny)

## Task 2: Contracts: shared models, stubs and test fakes

**Description:** Write every shared Pydantic model from plan.md "Contracts" into `app/models.py`, and every cross-module function as a stub that raises `NotImplementedError`: `coach.py` (4 functions), `scrapers.py` (2), `voice.py` (2), `matching.py` (1). Put list limits on the models (questions ≤ 2, matches ≤ 3, starters = 3). Write `tests/conftest.py` with a `client` fixture (FastAPI `TestClient` on a temporary `DB_PATH`) and a `fake_ai` fixture that replaces all 9 functions with fast, deterministic fakes. The fake `pick_matches` must rank Recruiters first for a Job seeker, so Task 16 can check the demo. **Every lane builds on this file set, so get it reviewed before Phase 1.**

**Acceptance criteria:**
- [x] Every model and signature in plan.md "Contracts" exists, and all modules import without errors
- [x] `client` and `fake_ai` fixtures work in a sample test
- [x] Model limits cut extras (a 3rd question, a 4th match) instead of failing the whole AI step

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_models.py -q`
- [ ] Manual check: you read `models.py` and agree with the contracts

**Dependencies:** Task 1

**Files likely touched:**
- `app/models.py`, `app/coach.py`, `app/scrapers.py`, `app/voice.py`, `app/matching.py`
- `tests/conftest.py`, `tests/test_models.py`

**Estimated scope:** Medium

## Task 3: JSON store and the current-person cookie

**Description:** `app/db.py` is a JSON-file database at `DB_PATH` (default `data/db.json`), shaped as in plan.md "Data". It provides:
- `init_db()`, called from the lifespan in `main.py`: creates the file with 5 empty lists if it's missing, then loads it into memory.
- `read()`, a context manager for looking only (nothing is written, so the 3-second map polls are cheap).
- `transaction()`, a context manager: takes one global lock (`threading.RLock`), gives you the in-memory data to change, and on exit writes the whole file to a temp file and renames it over the old one (`os.replace`). If the block raises, it reloads from disk instead, so memory and file never disagree.
- `next_id(data, kind)`, plus `delete_person(data, person_id)` and `delete_event(data, event_id)`, which also remove the related suggestions, matches and notes.
- The `current_person` dependency, which reads the `token` cookie.
- The shared read helpers lanes need, so nobody edits `db.py` later: `load_brief(data, person_id) -> PersonBrief` and `ready_briefs(data, event_id) -> list[PersonBrief]`.

Also wire `init_db()` on a temporary `DB_PATH` into the `client` fixture.

**Acceptance criteria:**
- [x] `init_db()` creates the file with 5 empty lists, and data written in one run is there after a restart
- [x] `delete_person` removes their suggestions, matches and notes in both directions; `delete_event` removes everything in the event
- [x] An exception inside `transaction()` leaves both file and memory unchanged, and `current_person` returns 401 without a valid cookie

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_db.py -q`

**Dependencies:** Task 2

**Files likely touched:**
- `app/db.py`, `app/main.py` (lifespan only)
- `tests/conftest.py` (the `client` fixture), `tests/test_db.py`

**Estimated scope:** Small

## Checkpoint 0: Foundation
- [x] `.venv\Scripts\python -m pytest -q` passes
- [x] The app boots and `/api/health` is 200
- [ ] **You have reviewed `models.py` and the stubs:** every lane depends on them
- [ ] Commit, then start the Phase 1 lanes

---

## Phase 1: five lanes in parallel

Lane A: Tasks 4 → 5 · Lane B: Tasks 6 → 7 · Lane C: Task 8 · Lane D: Tasks 9 → 10 · Lane E: Task 11.
Rules for every lane:
- Edit only your own files and tests. Never edit `models.py`, `db.py`, `main.py` or `conftest.py`; if a contract is missing, stop and report.
- **Never call the AI, voice or scraper inside `db.transaction()` or `db.read()`.** Read what you need, leave the block, make the slow call, then write the result in a new `transaction()`. Otherwise one slow call blocks every other request.
- **Call other modules through the module:** `coach.ask_questions(...)`, `scrapers.scrape_linkedin(...)`, `voice.speak(...)`, `matching.recompute_matches(...)`. Never `from app.coach import ask_questions`: the test fakes replace the module attribute, so a direct import would call the real OpenAI in your tests.
- Create people only with `db.add_person(...)`, and delete them only with `db.delete_person(...)` / `db.delete_event(...)`.
- In tests, use the `client` fixture (temporary database + fake AI) and set cookies on the client (`client.cookies.set("token", ...)`), not per request.

## Task 4: Mock LinkedIn scraper (Lane A)

**Description:** MOCK of the Apify scraper. `scrape_linkedin(url)` takes the slug from `linkedin.com/in/<slug>`, loads `mocks/linkedin/<slug>.json`, falls back to `mocks/linkedin/default.json`, waits `MOCK_SCRAPE_SECONDS` (default 15, like the real scraper; tests set 0), and returns a `LinkedInProfile`. A URL that isn't a LinkedIn profile returns `None`. Write `hans.json`: a bike mechanic with 8 years on e-bikes in Munich, with a deliberately weak headline so the Coach has something to fix. Mark the function `# MOCK: replace with the Apify actor; keep this signature`.

**Acceptance criteria:**
- [x] A known slug returns its file; an unknown slug returns `default.json`; a non-LinkedIn URL returns `None`
- [x] The wait comes from `MOCK_SCRAPE_SECONDS`

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_scrapers.py -q`

**Dependencies:** Task 2

**Files likely touched:**
- `app/scrapers.py`
- `mocks/linkedin/hans.json`, `mocks/linkedin/default.json`
- `tests/test_scrapers.py`

**Estimated scope:** Small

## Task 5: Join flow (Lane A)

**Description:** `POST /api/events/{event_id}/join` validates the `JoinForm`: a job ad is required for Recruiters only, consent must be true, and the event must exist and not have ended. It creates the person with status `scraping`, sets the `token` cookie, and starts a background task: scrape (cut off after 30 s, then continue without) → store the profile → `coach.ask_questions` (on any error, use 2 fixed fallback questions; if it returns none, ask "What are you currently building?") → store the questions → status `asking`. `GET /api/me` returns my id, name, Intent, status, and my questions once there are any.

**Acceptance criteria:**
- [x] With `fake_ai`, joining sets the cookie, and `GET /api/me` shows `asking` with at most 2 questions
- [x] A Recruiter without a job ad, or consent false → 422; unknown event → 404
- [x] A slow scrape (past the timeout) or a failing `ask_questions` still ends in `asking`

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_join.py -q`

**Dependencies:** Tasks 3, 4

**Files likely touched:**
- `app/join.py`
- `tests/test_join.py`

**Estimated scope:** Medium

## Task 6: Coach questions and tailoring (Lane B)

**Description:** In `coach.py`: one `MODEL` constant and a helper that builds LangChain's `ChatOpenAI`, passing a reasoning effort only if the chosen model supports one. Add the 8 tailoring paragraphs (4 Backgrounds + 4 Intents, content from SPEC.md section 6) and a pure function `tailoring_for(background, intent)` that returns only the ones that apply. Then `ask_questions` uses `.with_structured_output(...)` at low effort: the prompt holds the form, the LinkedIn profile (or "no LinkedIn"), and the tailoring, and returns at most 2 questions (any extra are cut). **Changed on 2026-12-10 (the user's call):** the Coach always asks exactly 2; `join.py` tops up a shorter list from `FALLBACK_QUESTIONS`. Start `scripts/smoke_ai.py`, which runs `ask_questions` for Hans with the real key and prints the questions and the time taken.

**Acceptance criteria:**
- [x] `tailoring_for` returns exactly the paragraphs for the given Backgrounds and Intent
- [x] `ask_questions` never returns more than 2 questions, and never an empty one
- [ ] The smoke script prints 1–2 sensible questions for Hans

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_coach.py -q`
- [ ] Manual check: `.venv\Scripts\python scripts\smoke_ai.py` (needs `OPENAI_API_KEY`)

**Dependencies:** Task 2

**Files likely touched:**
- `app/coach.py`, `scripts/smoke_ai.py`
- `tests/test_coach.py`

**Estimated scope:** Medium

## Task 7: Coach profile and matches (Lane B)

**Description:** `build_profile` returns a `ProfileResult`. The prompt holds the form, profile, answers, the event's job ads and the tailoring, and explains the scoring: a before-score of 0–100 per job ad, points per Suggestion per job ad, and the total never above 100. A pure `clean_profile` clamps scores, drops points for unknown job ads, removes scores for anyone who isn't a Job seeker, and keeps at most 5 Suggestions. `pick_matches` follows the Intent priorities from SPEC.md section 4; a pure `clean_matches` drops unknown ids, the person themselves and duplicates, and keeps at most 3. Extend the smoke script: Hans's profile against Anna's job ad, and Hans's matches against `seed_data.json` (or 3 inline briefs until Lane D merges).

**Acceptance criteria:**
- [x] `clean_matches` drops unknown, self and duplicate ids and keeps ≤ 3 (unit test)
- [x] `clean_profile` keeps scores in 0–100 with before + points ≤ 100, and non–Job seekers get no scores (unit test)
- [ ] Smoke: Hans gets Suggestions with points for Anna's job ad, and Anna is his #1 Match

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_coach.py -q`
- [ ] Manual check: `.venv\Scripts\python scripts\smoke_ai.py`

**Dependencies:** Task 6

**Files likely touched:**
- `app/coach.py`, `scripts/smoke_ai.py`
- `tests/test_coach.py`

**Estimated scope:** Medium

## Task 8: Voice (Lane C)

**Description:** `transcribe(audio, filename)` calls OpenAI speech-to-text through the plain `openai` package. It passes the real filename, because iPhones record mp4 and Chrome records webm. `speak(text)` calls OpenAI text-to-speech and returns mp3, cached in memory by text (`ponytail:` the cache is lost on restart, which is fine). Routes: `POST /api/voice/transcribe` (an upload, max 10 MB, needs the cookie) and `GET /api/me/questions/{i}/audio` (my question *i* as `audio/mpeg`). Model names are constants at the top of the file.

**Acceptance criteria:**
- [x] `.webm` and `.mp4` uploads both return text (OpenAI client faked in tests)
- [x] Question audio is `audio/mpeg`, and asking for the same text twice calls OpenAI once
- [x] No cookie → 401; question index out of range → 404; file over 10 MB → 413

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_voice.py -q`
- [ ] Manual check: record a short clip, post it with `Invoke-RestMethod`, and read the text back

**Dependencies:** Tasks 2, 3

**Files likely touched:**
- `app/voice.py`
- `tests/test_voice.py`

**Estimated scope:** Small

## Task 9: Seed data, seed and reset scripts (Lane D)

**Description:** `seed_data.json` holds:
- one event in Munich;
- the 5 teammates other than Hans (first names, hand-written Summaries they approve);
- Anna, a Recruiter at BikeCo with the job ad "Bike mechanic at BikeCo" (a teammate's phone plays Anna);
- 10 Sample people spread over all Intents and Backgrounds, one of them a second Recruiter with an unrelated job ad, for contrast.

Anna must be the **only** Recruiter whose job ad fits a bike mechanic. `scripts/seed.py` exposes a `seed(seed_data)` function (Task 16 reuses it). It wipes the previous demo event with `db.delete_event`, creates the event (start now, end in 48 hours, so the 24-hour deletion can't hit it during the hackathon) and creates everyone with status `ready`, `"seeded": true` and no AI calls. It prints the join URL and a dev-login URL per teammate. `scripts/reset.py` deletes everyone with `"seeded": false` using `db.delete_person`.

**Acceptance criteria:**
- [x] Seeding gives 1 event, 6 real people (5 teammates + Anna) and 10 Sample people, all `ready`; seeding twice gives the same counts
- [x] Anna is the only Recruiter whose job ad mentions bikes
- [x] `reset` removes only people who joined live

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_seed.py -q`
- [x] Manual check: `.venv\Scripts\python scripts\seed.py` prints the URLs

**Dependencies:** Task 3

**Files likely touched:**
- `seed_data.json`, `scripts/seed.py`, `scripts/reset.py`
- `tests/test_seed.py`

**Estimated scope:** Medium

## Task 10: People map and Person card (Lane D)

**Description:**
- `GET /api/events/{event_id}/map` (the frontend polls it every 3 s) returns my id, everyone in my event with status `ready` (id, name, Intent, Background, `is_sample`), my Matches' ranks, my unread Notes count, and `unread_from` (each sender's id and name, newest first) for the "New note from Hans" badge.
- `GET /api/people/{person_id}` returns the Person card:
  - **About them:** name, headline, company, Background, Intent, interests, what they look for, job ad if a Recruiter, `is_sample`;
  - the **Icebreaker** if they're my Match;
  - the Notes between us, oldest first.
  Opening a card marks their Notes to me as read.
- `GET /api/dev/login/{token}` sets the cookie so Anna's phone can act as Anna. It works only when `DEV_LOGIN=1`, and returns 404 otherwise.

**Acceptance criteria:**
- [x] The map lists only `ready` people from my event, with my Match ranks and unread count
- [x] A card shows an Icebreaker only for my Matches; a person from another event → 404
- [x] Opening a card marks that person's Notes to me as read

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_people.py -q`
- [x] Manual check: seed, dev-login as Anna, open the map URL in the browser

**Dependencies:** Tasks 3, 9

**Files likely touched:**
- `app/people.py`
- `tests/test_people.py`

**Estimated scope:** Medium

## Task 11: Leave event and 24-hour deletion (Lane E)

**Description:** `DELETE /api/me` (used by both "Leave event" and "Start over") deletes me and everything that hangs off me, clears the cookie, and recomputes Matches for the event in the background. `purge_expired(now)` deletes every event that ended more than 24 hours ago, with all its data. `cleanup.loop()` runs it at startup and then every 10 minutes, and keeps going if one run fails.

**Acceptance criteria:**
- [x] `DELETE /api/me` removes me with my suggestions, matches and notes, and clears the cookie
- [x] `purge_expired` deletes events that ended more than 24 h ago with all their data, and keeps the rest
- [x] An exception in one cleanup run doesn't stop the loop

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_cleanup.py -q`

**Dependencies:** Task 3

**Files likely touched:**
- `app/cleanup.py`
- `tests/test_cleanup.py`

**Estimated scope:** Small

## Checkpoint 1: after Phase 1
- [x] All 5 lanes merged; `.venv\Scripts\python -m pytest -q` passes
- [x] Seed, then dev-login as Anna: the map shows 16 people
- [x] With fake AI, a join reaches `asking` with 2 questions
- [ ] The smoke script runs all 3 AI steps against the real API (schemas accepted)

---

## Phase 2: four lanes in parallel

Lane A: Task 12 · Lane F: Task 13 · Lane G: Task 14 · Lane H: Task 15. Same rules as Phase 1.

## Task 12: Answers → Profile step (Lane A)

**Description:** `POST /api/me/answers` takes 1–2 answers of up to 1,000 characters each, and only works while my status is `asking`. It sets `thinking` and starts a background task:
1. collect the event's job ads (every Recruiter's except mine);
2. call `coach.build_profile`. On any error, fall back to a Summary built from the form and the profile, with no Suggestions;
3. store the Summary, the scores and the suggestion records, and set status `ready`;
4. `await matching.recompute_matches(event_id)`.

**Acceptance criteria:**
- [x] With `fake_ai`, after answering, status is `ready` with Summary, Suggestions and (Job seekers only) before-scores stored
- [x] Answering when not `asking` → 409; more than 2 answers → 422
- [x] A failing `build_profile` still ends in `ready` with a form-based Summary

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_answers.py -q`

**Dependencies:** Task 5 (Task 7 and Task 14 through their contracts only)

**Files likely touched:**
- `app/join.py`
- `tests/test_answers.py`

**Estimated scope:** Medium

## Task 13: Suggestions and Profile score (Lane F)

**Description:**
- `GET /api/me/profile` returns:
  - my Suggestions (id, field, text, state, points);
  - for Job seekers, one score per job ad: job ad id, title (the first line of the ad), before, after;
  - a `no_job_ads` flag when there are none yet.
- A pure `after_scores(before, suggestions)` adds the points of accepted Suggestions, capped at 100.
- `POST /api/me/suggestions/{id}/accept` and `/ignore` work only on my own Suggestions and return the new scores.
- Accepting updates my Summary right away: headline and about are replaced; skills and experience are appended.
- **Changed on 2026-12-10 (the user's call):** every Suggestion is accepted automatically by the Profile step, and the only choice is `POST /api/me/suggestions/{id}/deny`, which takes the points and the text back out. `/accept` and `/ignore` are gone.

**Acceptance criteria:**
- [x] `after_scores`: accepted points add, ignored ones don't, capped at 100 (unit test)
- [x] Accepting a headline Suggestion changes the headline on my Person card
- [x] Someone else's Suggestion → 404

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_profile.py -q`

**Dependencies:** Tasks 3, 10

**Files likely touched:**
- `app/profile.py`
- `tests/test_profile.py`

**Estimated scope:** Medium

## Task 14: Matches and Icebreakers (Lane G)

**Description:** `recompute_matches(event_id)` loads every `ready` person in the event with `ready_briefs` and calls `coach.pick_matches` for each real (non-Sample) person, all at once with `asyncio.gather(..., return_exceptions=True)`. Read the briefs in one `transaction()`, make the AI calls outside it, then write all results in a second one. For each success it replaces that person's match records (rank, reason, Icebreaker); a failure keeps their old Matches and is logged. Add a `ponytail:` comment: two runs at once means the last write wins, which is fine at about 20 people.

**Acceptance criteria:**
- [x] With `fake_ai`, every ready real person gets ≤ 3 match records, and Sample people get none
- [x] One failing `pick_matches` call doesn't affect the others
- [x] Running twice replaces records instead of duplicating them

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_matching.py -q`

**Dependencies:** Task 3 (Task 7 through its contract)

**Files likely touched:**
- `app/matching.py`
- `tests/test_matching.py`

**Estimated scope:** Small

## Task 15: Notes (Lane H)

**Description:** `POST /api/people/{person_id}/notes` takes 1–500 characters. The recipient must be in my event and can't be me. It stores the Note and returns 201. Unread counts and reading are already in Task 10; this task proves the whole exchange works.

**Acceptance criteria:**
- [x] Sending a Note raises the recipient's unread count on the map, and opening my card clears it
- [x] Sending to myself or to someone in another event, or with empty or > 500-character text → 4xx
- [x] Notes show on both people's cards in order

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_notes.py -q`

**Dependencies:** Task 10

**Files likely touched:**
- `app/notes.py`
- `tests/test_notes.py`

**Estimated scope:** Small

## Checkpoint 2: after Phase 2
- [x] All 4 lanes merged; `.venv\Scripts\python -m pytest -q` passes
- [x] By hand with fake AI: join → answers → profile score → accept → map → card → Note works
- [ ] Review with you before integration

---

## Phase 3: integration (one agent)

## Task 20: Real LinkedIn scraper (Apify)

**Description:** Port Hans's hardened scraper from PR #1 (`server/apify.mjs`, `server/linkedin.mjs`) into `scrapers.scrape_linkedin`, keeping its signature. With `APIFY_TOKEN` set, it runs the actor `harvestapi~linkedin-profile-scraper` (no LinkedIn login cookie, about $0.004 a profile) through the Apify REST API with `httpx`: mode "Profile details no email", spend cap `maxTotalChargeUsd=0.05`, and a wait of at most 25 s so join's 30-second cutoff still holds. It reads the run's dataset, then deletes it so Apify keeps no copy (also when the run fails). `to_profile` maps the output onto `LinkedInProfile` and tolerates the sections the actor leaves out when they're empty. Interests aren't mapped: `LinkedInProfile` has no field for them, and the "Top Voices"/"People" groups are people the person follows, not topics. Without `APIFY_TOKEN`, Task 4's mock runs unchanged; tests and offline dev use it. Any Apify failure raises, and the join flow continues without LinkedIn.

**Acceptance criteria:**
- [x] Both real fixtures in `tests/fixtures/apify_linkedin_profiles.json` (one has no skills section) map onto `LinkedInProfile`, `years` included
- [x] With faked HTTP: run → read → dataset deleted, the spend cap is sent, every failure raises, and the token appears in no error or log
- [x] A live run on a public profile returns a filled profile in under 30 s (2026-12-10: williamhgates, 10.8 s, $0.004, dataset deleted)

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_scrapers.py -q`
- [x] Manual check (needs `APIFY_TOKEN` in `.env`, costs about $0.004): `.venv\Scripts\python -c "import asyncio, time, dotenv; dotenv.load_dotenv(); from app import scrapers; t = time.time(); print(asyncio.run(scrapers.scrape_linkedin('<your own LinkedIn URL>'))); print(round(time.time() - t, 1), 's')"`

**Dependencies:** Task 4 (Task 5 for the 30-second fallback)

**Files likely touched:**
- `app/scrapers.py`, `.env.example`
- `tests/test_scrapers.py`, `tests/fixtures/apify_linkedin_profiles.json`

**Estimated scope:** Small

## Task 16: Demo-flow test with fakes

**Description:** One test, `tests/test_demo_flow.py`, plays the 6 demo steps from SPEC.md section 9 against a freshly seeded database with `fake_ai`:
1. Hans joins with `linkedin.com/in/hans`;
2. he answers 2 questions;
3. his profile shows a score for Anna's job ad, he accepts every Suggestion, and after is higher than before;
4. his map shows Anna at rank 1;
5. Anna's card has an Icebreaker, and Hans sends its Note draft;
6. Anna (dev-login) sees 1 unread Note.

**Acceptance criteria:**
- [x] All 6 demo steps pass in one test
- [x] The test runs in under 5 seconds

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_demo_flow.py -q`

**Dependencies:** Tasks 12–15

**Files likely touched:**
- `tests/test_demo_flow.py`

**Estimated scope:** Small

## Task 17: Real-AI smoke run and prompt tuning

**Description:** Run `scripts/smoke_ai.py` against the seeded data with the real key, 5 times: the questions, profile and matches steps for Hans. Print each step's time and whether Anna is #1. Tune the prompts in `coach.py` until the criteria below hold.

**Acceptance criteria:**
- [x] All 3 steps succeed against the real API in every run
- [x] Anna is Hans's #1 Match in 5 of 5 runs
- [x] Step times are written into plan.md; if the questions step takes over 3 s, switch to a faster model or lower effort

**Verification:**
- [x] Manual check: `.venv\Scripts\python scripts\smoke_ai.py --runs 5`

**Dependencies:** Tasks 16, 20

**Files likely touched:**
- `app/coach.py`, `scripts/smoke_ai.py`

**Estimated scope:** Small

## Task 21: Hands-free voice conversation with live transcription

**Status:** built on 2026-12-10. The design is the user's, from a side chat on 2026-12-10.

**Description:** The Coach's questions become one spoken conversation. The person presses Start once. The Coach says a short hello, asks question 1, listens, asks question 2 if there is one, says goodbye, and the answers are sent. No more taps.
- **Speaking stays as it is:** mp3s from `voice.speak`. New `GET /api/me/intro/audio` and `GET /api/me/outro/audio` speak fixed sentences with the person's name (no AI call), served like the question audio.
- **Listening is live:** the browser streams the microphone straight to OpenAI's Realtime API (WebRTC to `https://api.openai.com/v1/realtime/calls`) in a transcription-only session with `gpt-live-transcribe`. Words arrive while the person speaks. That model has no silence detection (the API rejects `turn_detection` for it), so **the browser ends an answer when no new words come for 2 seconds**, then sends `input_audio_buffer.commit` and takes the final transcript. A **Done** button ends it by hand, and an answer stops after 60 seconds. The microphone is muted while the Coach speaks.
- **The key stays on the server:** `POST /api/voice/session` needs the cookie and the `asking` status, and returns a 60-second token from `client.realtime.client_secrets.create(...)` plus the hello and goodbye text.
- **Frontend loop** in `static/app.js`: hello → for each question: play it, show the live transcript until silence → goodbye → `POST /api/me/answers`. Fetch the next audio while the current one plays, so there are no gaps.
- **Fallback stays:** if the live connection fails (venue wifi), the screen goes back to tap-to-talk (Heval's record deck) and "Type instead", which use `POST /api/voice/transcribe`.

**Settled while building:** a **Done** button and a 60-second limit cover a loud room; **Type instead** stays on every answer for corrections. When nothing was heard, the answer box opens with "I didn't catch that".

**Acceptance criteria:**
- [x] One press of Start runs hello, every question and goodbye, then sends the answers; the person reaches the Profile tab without another tap (checked with real OpenAI, a recorded voice fed in as the microphone: words appeared 1.3 s after speech began, each answer ended about 2 s after the speaker stopped, the final transcripts were complete)
- [x] `POST /api/voice/session` returns 401 without the cookie, and its response never contains `OPENAI_API_KEY` (OpenAI client faked in tests)
- [x] When the live connection fails, the tap-to-talk screen appears and the flow still finishes (checked with fake AI)

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest tests\test_voice.py -q`
- [ ] Manual check: the full conversation with a real microphone on `http://localhost:8000` from a laptop, then on the deployed HTTPS URL from a phone (phones give the microphone only to HTTPS pages; on an iPhone, check the Coach's voice is not quiet while the microphone is open)

**Dependencies:** Task 8 and the frontend in `static/`; the phone check needs Task 18

**Files likely touched:**
- `app/voice.py`, `tests/test_voice.py`
- `static/app.js`, `static/app.css`

**Estimated scope:** Medium

## Task 18: Deploy setup and rehearsal checklist

**Description:** Configure a host with HTTPS, no sleeping and a persistent disk:
- start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`;
- `OPENAI_API_KEY` and `APIFY_TOKEN` as the host's secrets (without `APIFY_TOKEN` the demo scrapes the mock, waiting `MOCK_SCRAPE_SECONDS`);
- `DB_PATH` on the persistent disk;
- `DEV_LOGIN=1` for the demo;
- `/api/health` as the health check.

Run `seed.py` on the server. Write a short `README.md`: how to run locally, how to deploy, and the rehearsal steps (seed, dev-login Anna's phone, run the demo, `reset`). **Stop the server before running `seed.py` or `reset.py`, then start it again:** the server keeps the data in memory, so its next write would put the old data back.

**Acceptance criteria:**
- [ ] The deployed HTTPS URL answers `/api/health`
- [ ] Data survives a restart: seed, restart, and the people are still there
- [ ] The README rehearsal steps work start to finish

**Verification:**
- [ ] Manual check: `Invoke-RestMethod https://<your-host>/api/health`, then a restart test

**Dependencies:** Tasks 17, 20

**Files likely touched:**
- `README.md`, the host's config file (if it needs one)

**Estimated scope:** Small

## Checkpoint 3: demo-ready
- [ ] `.venv\Scripts\python -m pytest -q` passes
- [ ] The demo flow works on the deployed URL with real OpenAI
- [ ] `reset` brings the demo back to its start

---

## Phase 4: Event picker

## Task 19: Profile first, then pick an event from Luma (built 2026-12-10)

**Description:** The flow is now Join form (no event) → Coach → Suggestions → event picker → People map for that event.
- **One Profile score for everyone**, not one per job ad: how well the profile shows what they want. It comes before the event, so it no longer reads the event's job ads.
- **Luma scraper** ported from Hans's PR #5 (`data_daemon~luma-events-scraper`): `scrapers.fetch_events(city)` (two runs: the city's general feed and its AI / tech / climate feeds, up to 30 events each, $0.10 cap a city, cached 6 h per city in memory) and `scrapers.fetch_luma_event(url)` for a pasted link. Without `APIFY_TOKEN`: five example events.
- **The Coach** picks up to 5 events with a reason each (`coach.pick_events`), kept per person per city.
- **The picker** (`app/events.py`): events with people here first, then the picks, then by date; search, or paste a Luma link. The first pick of a Luma event opens it in the app; Matches are computed after the pick.
- **Seed:** Claude Impact Lab, tied to luma.com/claude-yioz.
- A profile that never picks an event is deleted 24 hours after joining.

**Acceptance criteria:**
- [x] Picks contain only ids from the fetched list, at most 5, each with a reason
- [x] Not `ready` yet → 409; unknown city → 422; one event per profile
- [x] People without an event can't see each other's cards or send Notes
- [x] A live Luma scrape of Munich maps every field (venue, end, cover) as expected (33 events; München → Munich)

**Verification:**
- [x] Tests pass: `.venv\Scripts\python -m pytest -q` (145)
- [x] Manual check: the smoke script prints Hans's Event picks (real model: 3 picks with reasons; score 48 → 82)

**Dependencies:** Tasks 7, 13

**Files touched:**
- `app/events.py`, `app/scrapers.py`, `app/coach.py`, `app/models.py`, `app/join.py`, `app/profile.py`, `app/db.py`, `static/*`
- `tests/test_events.py` and the tests of the changed modules

**Estimated scope:** Medium

## Checkpoint 4: complete
- [x] `.venv\Scripts\python -m pytest -q` passes
- [x] A test person sees Event picks with reasons, picks Claude Impact Lab, and gets Anna as #1 Match (real AI, live Luma, browser, 2026-12-10)
