"""The Coach: one LangChain + OpenAI call per step.

Other modules must call these as `coach.ask_questions(...)`, never
`from app.coach import ask_questions`, so the test fakes in conftest.py apply.
"""

from langchain_openai import ChatOpenAI

from app.models import (
    Background,
    EventItem,
    EventPick,
    EventPicks,
    Intent,
    JoinForm,
    LinkedInProfile,
    Matches,
    MatchOut,
    PersonBrief,
    ProfileResult,
    Questions,
    SuggestionOut,
)

# The user must confirm this model before Task 17 (the real-AI smoke run).
# A fast reasoning model, so it takes reasoning_effort.
MODEL = "gpt-5.4-mini"


def _llm(effort: str) -> ChatOpenAI:
    # Built per call, so importing this module never needs OPENAI_API_KEY.
    # Drop reasoning_effort if MODEL becomes a non-reasoning model (gpt-4.1, gpt-4o).
    # timeout: OpenAI's default is 10 minutes; fail fast so the caller's fallback kicks in.
    return ChatOpenAI(model=MODEL, reasoning_effort=effort, timeout=60)


TAILORING: dict[str, str] = {
    "b2b": """## Small business (B2B)
This person is from a small business that sells to other businesses. When you advise them:
- Make the headline say who they help and what result they deliver.
- Show concrete results (clients, numbers, projects) in About and experience.
- Point them to people at this event who could become business clients or partners.""",
    "b2c": """## Small business (B2C)
This person is from a small business that sells to consumers. When you advise them:
- Make what they sell, and where to find it, clear in the headline and About.
- Point them to possible partners and local contacts at this event.""",
    "new_in_germany": """## New in Germany
This person moved to Germany recently. When you advise them:
- If their target jobs are German-speaking, suggest a German headline next to the English one.
- Check that German employers will understand their degree; mention degree recognition if it matters.
- Point them to people at this event who can help them build a local network.""",
    "student": """## Student
This person is a student. When you advise them:
- Aim them at internships and Werkstudent jobs (part-time jobs for students in Germany).
- Show their projects, tools and coursework in the headline, About and skills, since work experience is thin.""",
    "recruiter": """## Recruiter
This person is hiring. When you advise them:
- Make their own LinkedIn profile one that makes candidates trust them and want to work for them.
- Show the team, what the work is like and why people stay.
- Advise on their LinkedIn profile only, not on the job ad.""",
    "job_seeker": """## Job seeker
This person is looking for a job. When you advise them:
- Fit their profile to the jobs they want: use the words and skills those jobs ask for, where true.
- Close skill gaps on the profile: if they have a skill those jobs ask for but the profile doesn't show it, add it.
- Never invent skills or experience they don't have.""",
    "partner_seeker": """## Partner seeker
This person is looking for a business partner: a co-founder or another business to work with. When you advise them:
- Show clearly what they bring: skills, experience, customers, resources.
- Say what kind of partner they need (co-founder or another business) and for what.""",
    "networker": """## Networker
This person is here to meet people, not to hire or find a job. When you advise them:
- Make their interests and what they like to talk about easy to see.
- Point them to people with shared interests.""",
}

MATCH_PRIORITIES: dict[str, str] = {
    "job_seeker": "Recruiters whose job ad fits me, best fit first.",
    "recruiter": "Job seekers who fit my job ad, best fit first.",
    "partner_seeker": "Other Partner seekers, and small businesses (B2B or B2C) whose offer fits mine.",
    "networker": "People with shared interests, and people whose Background is useful to me "
    "(for example, a B2B person gets people from companies that could become clients).",
}


def tailoring_for(background: list[Background], intent: Intent) -> str:
    """Only the tailoring paragraphs that apply to this person."""
    return "\n\n".join(TAILORING[k] for k in [*background, intent])


def _linkedin(profile: LinkedInProfile | None) -> str:
    return profile.model_dump_json(exclude={"photo_url", "profile_url"}) if profile else "No LinkedIn profile."


async def ask_questions(form: JoinForm, profile: LinkedInProfile | None) -> list[str]:
    """Up to 2 questions, spoken to the person after the scrape; join.py tops them up to exactly 2. Task 6."""
    system = f"""You are the Coach at a networking event. You will improve this person's LinkedIn profile \
and find them the right people to meet here.

Ask exactly 2 short questions about what their join form and LinkedIn profile don't already tell you \
and you need to advise them well. Always ask 2, even when the profile already says a lot: then ask what they \
want from this event or what they are working on right now.
The questions are spoken aloud: one plain sentence each, no lists, no brackets. Write them in English.

{tailoring_for(form.background, form.intent)}"""
    data = f"Join form:\n{form.model_dump_json()}\n\nLinkedIn profile:\n{_linkedin(profile)}"
    result = await _llm("low").with_structured_output(Questions).ainvoke([("system", system), ("human", data)])
    return [q.strip() for q in result.questions if q.strip()][:2]


def _clamp(n: int) -> int:
    return max(0, min(100, n))


def clean_profile(result: ProfileResult) -> ProfileResult:
    """Make the AI's Profile score safe to show: the score and every Suggestion's points clamped
    to 0-100, points scaled down so score + all points stays <= 100. At most 5 Suggestions."""
    score = _clamp(result.score)
    suggestions = [SuggestionOut(field=s.field, text=s.text, points=_clamp(s.points)) for s in result.suggestions[:5]]
    total = sum(s.points for s in suggestions)
    if score + total > 100:
        for s in suggestions:
            s.points = s.points * (100 - score) // total  # floors, so the sum never passes 100 - score
    return ProfileResult(summary=result.summary, suggestions=suggestions, score=score)


async def build_profile(form: JoinForm, profile: LinkedInProfile | None, answers: list[str]) -> ProfileResult:
    """Summary, Suggestions and the Profile score. Task 7."""
    system = f"""You are the Coach at a networking event. Write this person's Summary and up to 5 Suggestions \
for their LinkedIn profile, from their join form, LinkedIn profile and spoken answers.

Summary: their headline, company, about (2-3 sentences), top 3 interests, and looking_for \
(one sentence: what they want from this event).

Suggestions: concrete changes to their LinkedIn profile. Each one names the field \
(headline, about, skills or experience) and gives the exact new text to paste into LinkedIn. \
Best Suggestion first. Never invent facts they didn't give.

Profile score:
- score: from 0 to 100, how well their LinkedIn profile, as it is written now, shows what they want \
(their Intent and their answers) to the people they want to reach: Recruiters for a Job seeker, candidates \
for a Recruiter, partners for a Partner seeker, people with shared interests for a Networker. \
Score only what a reader can see on the profile (headline, about, the skills and experience listed), \
not what you learned from their answers. A reader decides from the headline and About in a few seconds, \
so they weigh most: if those don't say what the person does and wants, score below 50, even when the \
experience and skills further down are strong. No LinkedIn profile: score from the join form alone, low.
- points: for each Suggestion, how much the score goes up once they paste the change into LinkedIn. \
Taking every Suggestion should close most of the gap that the wording caused: a weak profile of a strong \
person should end around 80. The score + the points of all Suggestions must stay at or under 100.

Language: if their answers are in German, write the Summary and Suggestions in German; otherwise in English.

{tailoring_for(form.background, form.intent)}"""
    answer_lines = "\n".join(f"- {a}" for a in answers) or "No answers."
    data = f"""Join form:
{form.model_dump_json()}

LinkedIn profile:
{_linkedin(profile)}

Answers to the Coach's questions:
{answer_lines}"""
    result = await _llm("medium").with_structured_output(ProfileResult).ainvoke([("system", system), ("human", data)])
    return clean_profile(result)


def clean_matches(matches: list[MatchOut], allowed_ids: set[int], me_id: int) -> list[MatchOut]:
    """Drop unknown ids, me and duplicates; keep at most 3, in order."""
    seen: set[int] = set()
    out = []
    for m in matches:
        if m.person_id in allowed_ids and m.person_id != me_id and m.person_id not in seen:
            seen.add(m.person_id)
            out.append(m)
    return out[:3]


async def pick_matches(me: PersonBrief, others: list[PersonBrief]) -> list[MatchOut]:
    """Top 3 Matches with a reason and an Icebreaker each. Task 7."""
    if not others:
        return []
    system = f"""You are the Coach at a networking event. Pick the 3 people at this event that I \
(the person described under "Me") should meet, best first.

Who to pick first, for my Intent:
{MATCH_PRIORITIES[me.intent]}
Fill any remaining places with the people most useful to me. Sample people are fine to pick.
Use only ids from "Other people", and never pick me.

For each Match give:
- reason: one line on why we should meet.
- icebreaker.common: what we have in common, one sentence.
- icebreaker.starters: 3 short ways to start the talk.
- icebreaker.note_draft: a short, friendly Note from me to them, at most 500 characters.
Write in the language of my Summary."""
    short = [o.model_dump_json(exclude={"summary": {"about"}}) for o in others]
    data = f"Me:\n{me.model_dump_json()}\n\nOther people:\n" + "\n".join(short)
    result = await _llm("medium").with_structured_output(Matches).ainvoke([("system", system), ("human", data)])
    return clean_matches(result.matches, {o.id for o in others}, me.id)


def clean_picks(picks: list[EventPick], allowed_ids: set[str]) -> list[EventPick]:
    """Drop unknown ids and duplicates; keep at most 5, in order."""
    seen: set[str] = set()
    out = []
    for p in picks:
        if p.event_id in allowed_ids and p.event_id not in seen:
            seen.add(p.event_id)
            out.append(p)
    return out[:5]


async def pick_events(me: PersonBrief, events: list[EventItem]) -> list[EventPick]:
    """Up to 5 Event picks from the given list, best first, each with a reason. Task 19."""
    if not events:
        return []
    system = """You are the Coach. Rank the events below for me (the person described under "Me") and give me \
the best 5, best first (all of them if there are fewer). Think of my Intent: a Job seeker wants to meet employers \
and learn the skills they ask for, a Recruiter wants candidates, a Partner seeker wants founders and \
businesses, a Networker wants people who share their interests.
For each pick give event_id (only ids from the list) and reason: one short line, to me, on why this event fits me. \
If none fits well, still pick the closest ones and say honestly what I could get out of them.
Write the reasons in the language of my Summary: English, unless my Summary is in German. \
The event titles may be in any language; that doesn't change yours."""
    lines = [
        f"[{e.id}] {e.title} | {e.starts_at[:10]} | {', '.join(e.categories)} | {e.about[:300]}".replace("\n", " ")
        for e in events
    ]
    data = f"Me:\n{me.model_dump_json()}\n\nEvents:\n" + "\n".join(lines)
    result = await _llm("low").with_structured_output(EventPicks).ainvoke([("system", system), ("human", data)])
    return clean_picks(result.picks, {e.id for e in events})
