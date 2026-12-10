# LinkedIn Coach: spec for the hackathon demo

Capitalised terms (Coach, Summary, Match, …) are defined in [CONTEXT.md](CONTEXT.md). Why we scrape LinkedIn: [ADR 0001](docs/adr/0001-scrape-linkedin-with-apify.md).

## 1. Scope

**Demo only.** Everything the demo script (section 9) uses works for real, live. Everything else is in section 10, "Later".

The app is a **web app**: scanning the QR code opens a page in the phone's normal browser. No install, no app store, no sign-in.

## 2. Join flow

1. A person scans the QR code (or opens the app's link) before or during the Event. The profile comes first; they pick their Event after it (section 3a).
2. They fill in the **Join form**:

   | Field | Required | Notes |
   |---|---|---|
   | Name | yes | |
   | Background | no | tick any of: Small business (B2B), Small business (B2C), New in Germany, Student |
   | Intent | yes, pick one | buttons: "I'm hiring" (Recruiter), "I'm looking for a job" (Job seeker), "I'm looking for a business partner" (Partner seeker), "Just networking" (Networker) |
   | Job ad | only for Recruiters | pasted text, one per Recruiter |
   | LinkedIn link | no | |
   | Consent | yes | "Read my LinkedIn profile, and share my card with people at the event I pick." |

3. If they gave a LinkedIn link, Apify scrapes it. This usually takes about **15 seconds**, and the screen says "Reading your LinkedIn…". After **30 seconds** without a result, the Coach goes on without it.
4. The Coach always asks **2 questions**, even when the LinkedIn profile already says a lot.
   - Each question is **spoken aloud** (OpenAI text-to-speech) and also shown as text.
   - The person **answers by voice**: they hold the 🎤 button, OpenAI speech-to-text turns the recording into text, and they see it before sending. A "type instead" link is always there.
   - English by default. If the person answers in German, the Coach continues in German.
5. Only after they pick an Event does the person **appear on that Event's People map**.

The browser remembers the person (a cookie), so closing the tab doesn't lose their place.

## 3. Profile part

- The Coach gives **Suggestions**: concrete changes to the person's LinkedIn profile (headline, About, skills, …). Every Suggestion is **accepted automatically**. Each one has a **Deny** button to take it back, and a **Copy** button for pasting into LinkedIn. A denied Suggestion can't be accepted again.
- Suggestions are tailored to the person's Background and Intent (see section 6, "Tailoring").
- An accepted Suggestion is part of the person's **Summary**, so others see it on their Person card. Denying one takes it out again.
- **Everyone gets one Profile score** (0–100): how well their LinkedIn profile, as written now, shows what they want to the people they want to reach (Recruiters for a Job seeker, candidates for a Recruiter, partners for a Partner seeker, people with shared interests for a Networker).
  - Each Suggestion carries points (for example "New headline: +12").
  - "After" = before + the points of the accepted Suggestions, capped at 100. The Profile tab shows the score climbing from before to after when it first opens. Denying a Suggestion takes its points away instantly: there's no second AI call.
  - "After" means "what your profile will score once you paste the changes into LinkedIn."
  - It comes before the Event is picked, so it doesn't depend on the job ads there. Who fits a job ad is the Matches' job (section 4).

## 3a. Event picker

After the Suggestions, the person picks their Event ("Next: pick your event"):

- The list is public **Luma** events in a city (Munich by default; a few big cities to choose from), scraped with Apify and kept for 6 hours per city, shared by everyone.
- Order: Events that already have people in the app first, with "N people here"; then the Coach's **Event picks** (up to 5, each with one line on why it fits this person); then the rest by date.
- Search by name, or paste a Luma link to pick any public Luma event.
- The first person to pick a Luma event opens it in the app; everyone after joins the same one. One Event per profile: Start over to pick another.
- After the pick, the People map shows only that Event, and the Coach computes Matches there.

## 4. Networking part

### People map

- You are in the middle, your **3 Matches** are on the inner ring, and everyone else is further out.
- **Colour = Intent**, plus an icon on each dot, so colour is never the only signal:

  | Intent | Colour | Icon |
  |---|---|---|
  | Recruiter | red | 💼 |
  | Job seeker | blue | 🔍 |
  | Partner seeker | purple | 🤝 |
  | Networker | green | 💬 |

- Background shows as small labels ("Student · New in Germany"). Sample people are marked "Sample".
- The page asks the server for changes **every 3 seconds**. That's simple and enough for about 20 people.

### Matches

- The Coach picks each person's top 3, each with a one-line reason, following these priorities:
  - **Job seeker** → Recruiters whose job ad fits them, ranked by their Profile score for that ad
  - **Recruiter** → Job seekers who fit their job ad
  - **Partner seeker** → other Partner seekers, and small businesses whose offer fits theirs
  - **Networker** → shared interests and useful Backgrounds (for example a B2B person gets people from companies that could become clients)
- Matches are recalculated for every real person **when someone new appears on the map**. They are not recalculated when someone accepts a Suggestion. Sample people never open the app, so they get no Matches.

### Person card

Tapping any dot opens their Person card:

- **About them**, the same for everyone who looks: name, company, Background, Intent, top 3 interests, what they look for, and their job ad if they're a Recruiter. Built from their Summary.
- **Icebreaker**, on your Matches' cards only: what you have in common, 3 ways to start the talk, and a Note draft. It's written in the same step that picks the Matches, so the card opens instantly.

### Notes

- A **Note** is sent inside the app. On a Match's card the Coach's draft is pre-filled and can be edited. You can send anyone a Note, but for non-Matches you write it yourself.
- The recipient sees a badge, "New note from Hans," on their map screen. Tapping it opens the sender's Person card with all Notes between the two of them.
- To reply, send a Note back from that card. There is no chat screen, no typing dots, no read receipts and no push notifications.

## 5. Event and data

- The team seeds the **demo Event**, Claude Impact Lab (luma.com/claude-yioz), with a script, so it tops the event picker with its people. The QR code points at the app itself.
- **Sample people**: about 10 made-up people with hand-written data, never scraped, always marked "Sample".
- **Start over** button: back to the Join form (for a wrong Intent, or between rehearsals).
- **Leave event** button: deletes that person's data immediately.
- **All Event data is deleted automatically 24 hours after the Event ends**: people, scraped profiles, answers, Notes. A profile that never picks an Event is deleted 24 hours after joining.
- Privacy rules:
  - Everyone shares only their own data, and only after ticking the consent box.
  - We only scrape the LinkedIn link a person gives for themselves.
  - Person cards are visible only to people at the same Event.

## 6. How the Coach works

The Coach is a **fixed sequence of steps, not a free-roaming agent**: each step is one call to an OpenAI model through LangChain, returning structured data (JSON).

| Step | When | Input | Output | Reasoning effort |
|---|---|---|---|---|
| 1. Questions | after the scrape | Join form, LinkedIn profile | 2 questions, all at once | low (fast) |
| 2. Summary & Suggestions | after the answers | Join form, LinkedIn profile, answers | Summary (company, top 3 interests, what they look for), Suggestions, the Profile score + points per Suggestion | medium |
| 3. Event picks | when the event picker first opens for a city | this person's Summary, the city's Luma events | up to 5 Events, each with a reason | low |
| 4. Matches | when someone picks the Event | this person's Summary, short Summaries of everyone else there | top 3 Matches, each with a reason and an Icebreaker | medium |

- **Model:** one OpenAI chat model, named in one place in the code, called through LangChain (`langchain-openai`'s `ChatOpenAI`). Each step uses `.with_structured_output(...)` with a Pydantic model, so the code gets checked fields back instead of free text. "Reasoning effort" applies only if the chosen model supports it; otherwise ignore that column.
- **Tailoring:** the Coach's instructions have one short paragraph per option, 8 in total (4 Backgrounds + 4 Intents). Each call includes only the paragraphs that apply to that person. Example:

  ```
  ## New in Germany
  This person moved to Germany recently. When you advise them:
  - If their target jobs are German-speaking, suggest a German headline next to the English one.
  - Check that German employers will understand their degree; mention degree recognition if it matters.
  - Point them to people at this event who can help them build a local network.
  ```

- The questions are generated in one call so there's no thinking pause between questions, only the speech-to-text and text-to-speech time.

## 7. Tech

| Part | Choice |
|---|---|
| Server | Python, FastAPI |
| Pages | plain HTML + JavaScript, served by FastAPI, no build step |
| Database | one JSON file, on a disk that survives restarts |
| Hosting | a plan that **never sleeps** and gives HTTPS (browsers only allow the microphone on HTTPS) |
| AI | OpenAI chat model through LangChain (`langchain-openai`). OpenAI because it's the only API key the team has |
| Voice | OpenAI speech-to-text and text-to-speech, called with the plain `openai` package (LangChain doesn't cover audio) |
| LinkedIn | an Apify LinkedIn profile scraper that needs **no LinkedIn login cookie** |
| Recording | the browser's built-in recorder (MediaRecorder) |

Keys go in environment variables: `OPENAI_API_KEY` (for both the Coach and the voice) and `APIFY_TOKEN`. Commit a `.env.example`, never the `.env`.

### Data (lists in one JSON file)

| List | Holds |
|---|---|
| `event` | name, city, start, end, Luma id, venue |
| `person` | event (empty until picked), name, Background, Intent, job ad, LinkedIn link, scraped LinkedIn profile, answers, Summary, Profile score, Event picks, is_sample, browser token |
| `suggestion` | person, text, which profile field, points, accepted or denied |
| `match` | person, matched person, rank 1–3, reason, Icebreaker |
| `note` | event, from, to, text, sent at, read |

### Screens

1. **Join form**
2. **Coach**: questions with voice
3. **Home**: tabs **Profile** and **Events** until an Event is picked, then **Profile** and **People map**, with the Notes badge
4. **Person card**: slides up over the map

### Scripts

- `seed`: creates the Event, the team (scraped for real, with their consent), Anna the Recruiter with the job ad, and the Sample people.
- `reset`: removes everyone who joined live, for rehearsals.

## 8. Build order

Each step ends in something you can see working:

1. Seed script + People map with seeded people
2. Join form + Apify scrape
3. Coach questions with voice
4. Profile part: Suggestions and Profile score
5. Matches + Person cards + Icebreakers
6. Notes
7. Deploy, then a full rehearsal on the venue's wifi

## 9. Demo (2 minutes)

**Prepared beforehand:** the team, about 10 Sample people, and Anna (a Recruiter, job ad "Bike mechanic at BikeCo") are already on the map. Anna is the **only** Recruiter whose job ad fits a bike mechanic, so Anna reliably ranks as Hans's #1 Match. Anna's phone is open on the map.

1. Hans scans the QR code and fills in the Join form: name, "I'm looking for a job", LinkedIn link, consent.
2. Apify reads his LinkedIn, which takes about 15 seconds; use it to say one line about what the Coach is reading. Then the Coach asks 2 questions aloud, and Hans answers by voice.
3. **Profile:** his Suggestions are accepted for him, and his Profile score climbs, for example 48 → 81.
4. **Event picker:** Claude Impact Lab is on top with its people; below it, the Coach's picks of Munich's Luma events for him. He picks Claude Impact Lab.
5. **People map:** Hans appears. His 3 Matches are closest, with Anna first.
6. Hans opens Anna's card, reads the Icebreaker and sends the Note.
7. Anna's phone shows "New note from Hans."

The jury only watches. Rehearse the whole script at least once on the venue's wifi, including the real scrape of Hans's link, and run `reset` between rehearsals.

## 10. Later (not in the demo)

- Event picks from Eventbrite and Meetup too, and the city from the person's LinkedIn
- Follow-up message after the Event, with a "we met ✓" button
- Skills to build, plus a course, workshop or event to take
- Job-ad coaching for Recruiters; several job ads per Recruiter
- Hosts create their own Events
- Separate features per Background (degree-recognition checklist, client finder, …)
- Full chat, push notifications
- Sign in with LinkedIn and post directly
- Interview practice
