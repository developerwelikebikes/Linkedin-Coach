# LinkedIn Coach (backend)

FastAPI server for the hackathon demo in [SPEC.md](SPEC.md). One JSON file is the database; the Coach is OpenAI through LangChain; LinkedIn is read with Apify. Build plan and API list: [tasks/plan.md](tasks/plan.md).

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

`seed.py` prints the event id and a dev-login link for each teammate and Anna. Check it runs: `Invoke-RestMethod http://127.0.0.1:8000/api/health`.

**Stop the server before `seed.py` or `reset.py`, then start it again.** The server keeps the data in memory, so its next write would put the old data back.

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
3. Hans joins with his LinkedIn link, answers the Coach, accepts Suggestions, opens Anna's card and sends the Note.
4. Anna's phone shows "New note from Hans."
5. Stop the server, run `.venv\Scripts\python scripts\reset.py` (removes everyone who joined live), start the server.

Phones need HTTPS for the microphone, so rehearse on the deployed URL, not on `http://` over wifi.

## Deploy

Any host with HTTPS, no sleeping and a persistent disk:

- start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- secrets: `OPENAI_API_KEY`, `APIFY_TOKEN`
- `DB_PATH` on the persistent disk, `DEV_LOGIN=1` for the demo
- health check: `/api/health`

Then run `seed.py` on the server, the same way as locally.
