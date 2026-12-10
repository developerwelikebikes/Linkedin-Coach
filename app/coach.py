"""The Coach: one LangChain + OpenAI call per step. Stubs until Tasks 6, 7 and 19.

Other modules must call these as `coach.ask_questions(...)`, never
`from app.coach import ask_questions`, so the test fakes in conftest.py apply.
"""

from app.models import EventItem, EventPick, JobAd, JoinForm, LinkedInProfile, MatchOut, PersonBrief, ProfileResult


async def ask_questions(form: JoinForm, profile: LinkedInProfile | None) -> list[str]:
    """At most 2 questions, spoken to the person after the scrape. Task 6."""
    raise NotImplementedError


async def build_profile(
    form: JoinForm, profile: LinkedInProfile | None, answers: list[str], job_ads: list[JobAd]
) -> ProfileResult:
    """Summary, Suggestions and, for Job seekers, before-scores per job ad. Task 7."""
    raise NotImplementedError


async def pick_matches(me: PersonBrief, others: list[PersonBrief]) -> list[MatchOut]:
    """Top 3 Matches with a reason and an Icebreaker each. Task 7."""
    raise NotImplementedError


async def pick_events(me: PersonBrief, events: list[EventItem]) -> list[EventPick]:
    """Up to 5 Event picks from the given list. Task 19."""
    raise NotImplementedError
