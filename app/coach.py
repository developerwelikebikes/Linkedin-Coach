"""The Coach: one LangChain + OpenAI call per step. Task 19 (pick_events) is still a stub.

Other modules must call these as `coach.ask_questions(...)`, never
`from app.coach import ask_questions`, so the test fakes in conftest.py apply.
"""

from langchain_openai import ChatOpenAI

from app.models import (
    Background,
    EventItem,
    EventPick,
    Intent,
    JobAd,
    JobAdPoints,
    JobAdScore,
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
- Fit their profile to the job ads at this event: use the words and skills the ads ask for, where true.
- Close skill gaps on the profile: if they have a skill an ad asks for but the profile doesn't show it, add it.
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
    "job_seeker": "Recruiters whose job ad fits me, ranked by my Profile score for their job ad "
    "(in my scores, job_ad_id is the Recruiter's id).",
    "recruiter": "Job seekers who fit my job ad, best fit first "
    "(their scores with job_ad_id equal to my id show how well they fit it).",
    "partner_seeker": "Other Partner seekers, and small businesses (B2B or B2C) whose offer fits mine.",
    "networker": "People with shared interests, and people whose Background is useful to me "
    "(for example, a B2B person gets people from companies that could become clients).",
}


def tailoring_for(background: list[Background], intent: Intent) -> str:
    """Only the tailoring paragraphs that apply to this person."""
    return "\n\n".join(TAILORING[k] for k in [*background, intent])


def _linkedin(profile: LinkedInProfile | None) -> str:
    return profile.model_dump_json(exclude={"photo_url"}) if profile else "No LinkedIn profile."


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


def clean_profile(result: ProfileResult, job_ad_ids: list[int], intent: Intent) -> ProfileResult:
    """Make the AI's Profile scores safe to show.

    Job seekers only: before-scores clamped to 0-100, points kept only for known job ads that
    have a before-score, and scaled down so before + all points stays <= 100. Everyone else
    gets no scores and no points. At most 5 Suggestions.
    """
    before: dict[int, int] = {}
    if intent == "job_seeker":
        for s in result.scores:
            if s.job_ad_id in job_ad_ids:
                before.setdefault(s.job_ad_id, _clamp(s.before))
    suggestions = [
        SuggestionOut(
            field=s.field,
            text=s.text,
            points=[JobAdPoints(job_ad_id=p.job_ad_id, points=_clamp(p.points)) for p in s.points if p.job_ad_id in before],
        )
        for s in result.suggestions[:5]
    ]
    for ad_id, b in before.items():
        ad_points = [p for s in suggestions for p in s.points if p.job_ad_id == ad_id]
        total = sum(p.points for p in ad_points)
        if b + total > 100:
            for p in ad_points:
                p.points = p.points * (100 - b) // total  # floors, so the sum never passes 100 - b
    return ProfileResult(
        summary=result.summary,
        suggestions=suggestions,
        scores=[JobAdScore(job_ad_id=i, before=b) for i, b in before.items()],
    )


async def build_profile(
    form: JoinForm, profile: LinkedInProfile | None, answers: list[str], job_ads: list[JobAd]
) -> ProfileResult:
    """Summary, Suggestions and, for Job seekers, before-scores per job ad. Task 7."""
    ads = job_ads if form.intent == "job_seeker" else []
    if form.intent != "job_seeker":
        scoring = "This person is not a Job seeker: leave scores empty and every Suggestion's points empty."
    elif not ads:
        scoring = "There are no job ads at this event yet: leave scores empty and every Suggestion's points empty."
    else:
        scoring = """This person is a Job seeker, so they get a Profile score per job ad:
- scores: for each job ad below, a "before" score from 0 to 100 for how well their LinkedIn profile, \
as it is written now, would convince that Recruiter. Score only what a Recruiter can read on the profile \
(headline, about, the skills and experience listed), not what you learned from their answers. \
A Recruiter decides from the headline and About in a few seconds, so they weigh most: \
if those don't name the job ad's role and key skills, score below 50, even when the experience and skills \
further down fit well.
- points: for each Suggestion, per job ad, how much that score goes up once they paste the change into LinkedIn \
(0 if it doesn't help that ad). Taking every Suggestion should close most of the gap that the wording caused: \
a weak profile of a well-fitting person should end around 80.
- For each job ad, before + the points of all Suggestions must stay at or under 100.
- Use only the job ad ids listed below."""

    system = f"""You are the Coach at a networking event. Write this person's Summary and up to 5 Suggestions \
for their LinkedIn profile, from their join form, LinkedIn profile and spoken answers.

Summary: their headline, company, about (2-3 sentences), top 3 interests, and looking_for \
(one sentence: what they want from this event).

Suggestions: concrete changes to their LinkedIn profile. Each one names the field \
(headline, about, skills or experience) and gives the exact new text to paste into LinkedIn. \
Best Suggestion first. Never invent facts they didn't give.

{scoring}

Language: if their answers are in German, write the Summary and Suggestions in German; otherwise in English.

{tailoring_for(form.background, form.intent)}"""
    answer_lines = "\n".join(f"- {a}" for a in answers) or "No answers."
    data = f"""Join form:
{form.model_dump_json()}

LinkedIn profile:
{_linkedin(profile)}

Answers to the Coach's questions:
{answer_lines}"""
    if ads:
        data += "\n\nJob ads at this event:\n" + "\n\n".join(f"[job ad id {j.id}]\n{j.text}" for j in ads)
    result = await _llm("medium").with_structured_output(ProfileResult).ainvoke([("system", system), ("human", data)])
    return clean_profile(result, [j.id for j in ads], form.intent)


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


async def pick_events(me: PersonBrief, events: list[EventItem]) -> list[EventPick]:
    """Up to 5 Event picks from the given list. Task 19."""
    raise NotImplementedError
