import asyncio

import pytest
from pydantic import ValidationError

from app import coach
from app.models import Icebreaker, JoinForm, MatchOut, Matches, Questions


def form(**kw):
    return {"name": "Hans", "intent": "job_seeker", "consent": True} | kw


def test_join_form_rules():
    assert JoinForm(**form()).job_ad is None
    with pytest.raises(ValidationError):
        JoinForm(**form(intent="recruiter"))  # Recruiter without a job ad
    with pytest.raises(ValidationError):
        JoinForm(**form(consent=False))
    assert JoinForm(**form(job_ad="ignored")).job_ad is None  # only Recruiters keep one
    assert JoinForm(**form(background=["student", "student"])).background == ["student"]


def test_ai_output_limits_cut_extras():
    assert len(Questions(questions=["a", "b", "c"]).questions) == 2
    ice = Icebreaker(common="", starters=["1", "2", "3", "4"], note_draft="x" * 600)
    assert len(ice.starters) == 3 and len(ice.note_draft) == 500
    four = [MatchOut(person_id=i, reason="", icebreaker=ice) for i in range(4)]
    assert len(Matches(matches=four).matches) == 3


def test_fake_ai_replaces_the_coach(fake_ai):
    assert asyncio.run(coach.ask_questions(JoinForm(**form()), None))


def test_stubs_are_not_built_yet():
    with pytest.raises(NotImplementedError):
        asyncio.run(coach.ask_questions(JoinForm(**form()), None))
