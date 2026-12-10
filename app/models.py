"""Shared contracts. Every lane codes against these; only Phase 0 edits this file.

AI output models (Questions, Summary, ProfileResult, Matches, EventPicks and their parts)
have no defaults on purpose: OpenAI's structured output wants every field required.
List limits are enforced by cutting extras after parsing, not in the JSON schema.
"""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, model_validator

Background = Literal["b2b", "b2c", "new_in_germany", "student"]
Intent = Literal["recruiter", "job_seeker", "partner_seeker", "networker"]
ProfileField = Literal["headline", "about", "skills", "experience"]


def _cut(n: int):
    return AfterValidator(lambda items: items[:n])


# ---------- Join form ----------


class JoinForm(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    background: list[Background] = []
    intent: Intent
    job_ad: str | None = Field(default=None, max_length=5000)
    linkedin_url: str | None = Field(default=None, max_length=300)
    consent: Literal[True]

    @model_validator(mode="after")
    def job_ad_only_for_recruiters(self):
        if self.intent == "recruiter" and not (self.job_ad or "").strip():
            raise ValueError("A Recruiter must add a job ad")
        if self.intent != "recruiter":
            self.job_ad = None
        self.background = list(dict.fromkeys(self.background))  # drop duplicates, keep order
        return self


# ---------- LinkedIn (the seam for the real Apify scraper) ----------


class Experience(BaseModel):
    title: str
    company: str
    years: float | None = None


class LinkedInProfile(BaseModel):
    full_name: str
    headline: str = ""
    about: str = ""
    location: str = ""
    current_company: str = ""
    experience: list[Experience] = []
    skills: list[str] = []
    education: list[str] = []
    photo_url: str | None = None


# ---------- Coach outputs ----------


class Questions(BaseModel):
    questions: Annotated[list[str], _cut(2)]


class Summary(BaseModel):
    headline: str
    company: str
    about: str
    interests: Annotated[list[str], _cut(3)]
    looking_for: str


class JobAd(BaseModel):
    id: int  # the Recruiter's person id
    text: str


class JobAdPoints(BaseModel):
    job_ad_id: int
    points: int


class JobAdScore(BaseModel):
    job_ad_id: int
    before: int


class SuggestionOut(BaseModel):
    field: ProfileField
    text: str
    points: list[JobAdPoints]


class ProfileResult(BaseModel):
    summary: Summary
    suggestions: Annotated[list[SuggestionOut], _cut(5)]
    scores: list[JobAdScore]  # empty unless the person is a Job seeker


class Icebreaker(BaseModel):
    common: str
    starters: Annotated[list[str], _cut(3)]
    note_draft: Annotated[str, AfterValidator(lambda s: s[:500])]


class MatchOut(BaseModel):
    person_id: int
    reason: str
    icebreaker: Icebreaker


class Matches(BaseModel):
    matches: Annotated[list[MatchOut], _cut(3)]


# ---------- What the Coach reads about other people ----------


class PersonBrief(BaseModel):
    id: int
    name: str
    intent: Intent
    background: list[Background]
    summary: Summary | None
    job_ad: str | None
    scores: list[JobAdScore]
    is_sample: bool


# ---------- Events (the seam for the real events scraper) ----------


class EventItem(BaseModel):
    id: str
    title: str
    url: str
    starts_at: str  # ISO date
    city: str
    categories: list[str]


class EventPick(BaseModel):
    event_id: str
    reason: str


class EventPicks(BaseModel):
    picks: Annotated[list[EventPick], _cut(5)]
