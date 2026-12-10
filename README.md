# TalentRoom

An AI networking coach for in-person events. You say what brings you there and paste your LinkedIn link; a voice Coach asks two questions, scores your profile with concrete Suggestions, picks the Luma events worth your evening, and shows a live map of the people at the one you pick, with your best Matches closest and an icebreaker for each. For job seekers, recruiters, founders looking for a partner, and newcomers.

FastAPI server and frontend for the hackathon demo in [SPEC.md](SPEC.md). One JSON file is the database; the Coach is OpenAI through LangChain; LinkedIn is read with Apify. Build plan and API list: [tasks/plan.md](tasks/plan.md).

## Run locally (PowerShell)

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
Copy-Item .env.example .env
```

Fill in `.env`:

| Key | Needed for | Without it |
|---|---|---|
| `OPENAI_API_KEY` | the Coach and the voice | fixed fallback questions, a form-based Summary, no Matches, and voice errors |
| `APIFY_TOKEN` | the real LinkedIn scrape | the mock profiles in `mocks/linkedin/` are used |
| `DEV_LOGIN=1` | letting Anna's phone log in as Anna | `/api/dev/login/...` returns 404 |

Then seed the demo event and start the server:

```powershell
.venv\Scripts\python scripts\seed.py
.venv\Scripts\uvicorn app.main:app --reload
```

`seed.py` prints the app link (the QR code points to it), and a dev-login link for each teammate and Anna. Open the app link in a browser to use the app. Check it runs: `Invoke-RestMethod http://127.0.0.1:8000/api/health`.

**Stop the server before `seed.py` or `reset.py`, then start it again.** The server keeps the data in memory, so its next write would put the old data back.

## Frontend

Three files in `static/`, served by the same server at `/`: `index.html`, `app.css`, `app.js`. No framework and no build step; edit a file and reload.

- `GET /api/me` decides the screen: Join form (only what brings you here, the LinkedIn link, and a job ad for recruiters; the name comes from LinkedIn, else "Guest"), "Reading your LinkedIn", the Coach's questions, then Home: the Profile tab (Suggestions and score), the Events tab to pick an event, and after the pick the People tab for that event.
- The event picker lists public Luma events in a city (Apify with `APIFY_TOKEN`, two runs per city, the general feed and its AI / tech / climate feeds, at most $0.10 per city per 6 hours; five example events without it). The seeded Claude Impact Lab is on top with its people.
- The map and cards show each person's LinkedIn photo, fetched by the server through `/api/photo/{id}` (only for people at your event), with initials when there is none.
- Phone and laptop share the code. Under 900 px wide the Person card slides up from the bottom; above it, it slides in from the right.
- The Coach's questions are one spoken conversation: one tap on Start, then hello, two questions with the words appearing live, goodbye. An answer ends when no new words come for 2 seconds, or on **Done**. If the live connection fails, each question falls back to tap-to-talk (the record deck) or typing.
- To act as a seeded person, open their dev-login link, then open `/`.
- The fonts (Roboto Mono, Sora) load from Google Fonts. For a public site in Germany, copy them into `static/` instead.

## Tests

```powershell
.venv\Scripts\python -m pytest -q
```

Tests never call OpenAI or Apify. The real calls are checked by hand:

```powershell
.venv\Scripts\python scripts\smoke_ai.py --runs 5
```

## Rehearsal

1. Stop the server, run `seed.py`, start the server.
2. Open Anna's dev-login link (from `seed.py`) on Anna's phone, then the People map.
3. Hans joins with his LinkedIn link, answers the Coach, watches his score climb on the Profile tab, picks Claude Impact Lab, opens Anna's card and sends the Note.
4. Anna's phone shows "New note from Hans."
5. Stop the server, run `.venv\Scripts\python scripts\reset.py` (removes everyone who joined live), start the server.

Phones need HTTPS for the microphone, so rehearse on the deployed URL, not on `http://` over wifi.

## Share a test link (Cloudflare quick tunnel)

With the server running, this prints a public `https://….trycloudflare.com` address that forwards to it; HTTPS makes the microphone work on phones. The address changes each time, and works only while your computer is on.

```powershell
cloudflared tunnel --url http://127.0.0.1:8000
```

## Deploy

Any host with HTTPS, no sleeping and a persistent disk:

- start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- secrets: `OPENAI_API_KEY`, `APIFY_TOKEN`
- `DB_PATH` on the persistent disk, `DEV_LOGIN=1` for the demo
- health check: `/api/health`

Then run `seed.py` on the server, the same way as locally.
