# LinkedIn Coach (SMASH-D, Claude Impact Lab Munich)

Visibility by intention. See [IDEA.md](IDEA.md).

No Supabase: one small Node server (`server/`) stores data in a JSON file
(`data/db.json`, never committed) and serves the React app (`src/`).

## Run

```bash
npm install
cp .env.example .env      # then put your own keys into .env (never commit it)
npm run seed -- --recruiter   # event "smash" (ends today 23:59 Berlin) + test recruiter with a bike job ad
npm run seed -- --crowd       # + 10 made-up people so the People map has something to show
npm run seed -- --profiles    # + real people who agreed to stay in the demo (data/demo-profiles.json, never in git)
npm run build && npm start    # http://localhost:8787
```

Development with hot reload: `npm run dev` (web on :5173, API on :8787).

Without keys the app still works with the **offline coach** (simple keyword rules,
marked "Offline coach" in the UI). With `ANTHROPIC_API_KEY` it uses Claude
(`claude-sonnet-5-5`); with `APIFY_TOKEN` (one token for both actors) it reads the person's own LinkedIn profile
(`harvestapi/linkedin-profile-scraper`) and public Luma event pages (`data_daemon/luma-events-scraper`).

## Screens

| Path | What |
|---|---|
| `/host` | create an event ("Fill from Luma" reads name, times and venue from a public lu.ma link), big QR code for `/e/<code>`, live counter (`/host?code=smash`) |
| `/e/:code` | join: role, voice or quiz, own LinkedIn link, consent, job ad for hiring |
| `/coach` | score per job ad, accept / ignore suggestions, skills and next steps |
| `/map` | radar: you in the middle, best 5 inside, everyone else outside, live |
| `/post` | "I'm going" post |
| `/follow-up` | one follow-up per person marked "We met" |

## Privacy

- Only the person's own profile, only after they tick the consent box (the server refuses without it).
- We never read other people's profiles. Matching uses only what people at the event shared themselves.
- Apify's copy of the scraped profile is deleted right after reading.
- All event data is deleted 24 hours after the event ends (cleanup runs on start and every hour).
- Anyone can delete their data at once (`DELETE /api/me?eventId=…`).
