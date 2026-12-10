"""Run the Coach's real AI steps for Hans and print each result and its time. Needs OPENAI_API_KEY.

    .venv\\Scripts\\python scripts\\smoke_ai.py --runs 5
"""

import argparse
import asyncio
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))  # so `from app import coach` works when run as a script

from dotenv import load_dotenv  # noqa: E402

from app import coach, scrapers  # noqa: E402
from app.models import JoinForm, LinkedInProfile, PersonBrief, Summary  # noqa: E402

HANS_FILE = ROOT / "mocks" / "linkedin" / "hans.json"
HANS_INLINE = LinkedInProfile(
    full_name="Hans Huber",
    headline="Mechanic",  # weak on purpose, so the Coach has something to fix
    about="I fix bikes.",
    location="Munich, Germany",
    current_company="Radhaus Muenchen",
    experience=[
        {"title": "Bike mechanic", "company": "Radhaus Muenchen", "years": 5},
        {"title": "Bike mechanic", "company": "E-Motion Bikes", "years": 3},
    ],
    skills=["Bike repair", "Customer service"],
    education=["Zweiradmechatroniker apprenticeship (two-wheel mechatronics technician)"],
)
HANS_FORM = JoinForm(name="Hans", intent="job_seeker", linkedin_url="https://www.linkedin.com/in/hans", consent=True)
HANS_ANSWERS = [
    "I want a full-time job as a bike mechanic in Munich, ideally working on e-bikes.",
    "I've spent about eight years on e-bikes; I diagnose Bosch and Shimano motors and batteries that other shops give up on.",
]

ANNA_ID = 2
ANNA_AD = """Bike mechanic (m/f/d) at BikeCo, Munich, full-time.
You service and repair city bikes and e-bikes in our workshop: e-bike diagnostics (Bosch, Shimano),
batteries, brakes, gears and wheels. You explain repairs to customers in plain words.
You have: training as a Zweiradmechatroniker or 3+ years in a bike workshop, e-bike experience,
good German and some English.
We offer: a modern workshop, paid e-bike certifications, a JobRad bike lease and 30 days off."""


def _brief(id, name, intent, background, headline, company, interests, looking_for, job_ad=None):
    summary = Summary(headline=headline, company=company, about="", interests=interests, looking_for=looking_for)
    return PersonBrief(
        id=id, name=name, intent=intent, background=background, summary=summary, job_ad=job_ad, is_sample=True
    )


# Anna is the only Recruiter whose job ad fits a bike mechanic.
OTHERS = [
    _brief(3, "Markus", "recruiter", ["b2b"], "Head of Engineering at PayFlow", "PayFlow", ["fintech", "Java", "hiking"],
           "A senior backend developer",
           job_ad="Senior Java backend developer at PayFlow, a Munich fintech. 5+ years of Java and Spring, "
                  "Kubernetes, PostgreSQL. Hybrid, English-speaking team."),
    _brief(2, "Anna", "recruiter", ["b2c"], "Workshop lead at BikeCo", "BikeCo", ["e-bikes", "cycling", "team building"],
           "A bike mechanic for our Munich workshop", job_ad=ANNA_AD),
    _brief(4, "Lena", "networker", ["student"], "Urban mobility student at TUM", "TUM", ["cycling", "urban mobility", "startups"],
           "People who work on bikes and mobility"),
    _brief(5, "Sofia", "partner_seeker", ["b2c"], "Owner of Kaffeehaus Sofia", "Kaffeehaus Sofia", ["coffee", "events", "baking"],
           "A co-founder for a second cafe"),
]


async def timed(label, coro):
    start = time.perf_counter()
    result = await coro
    print(f"\n== {label} ({time.perf_counter() - start:.1f} s)")
    return result


async def run_once(hans: LinkedInProfile) -> bool:
    questions = await timed("ask_questions", coach.ask_questions(HANS_FORM, hans))
    for q in questions:
        print(f"  - {q}")

    profile = await timed("build_profile", coach.build_profile(HANS_FORM, hans, HANS_ANSWERS))
    print(f"  Summary: {profile.summary.model_dump_json()}")
    print(f"  Profile score: {profile.score} -> {profile.score + sum(s.points for s in profile.suggestions)}")
    for s in profile.suggestions:
        print(f"  [{s.field}] {s.text}  (+{s.points})")

    me = PersonBrief(
        id=1, name="Hans", intent="job_seeker", background=[], summary=profile.summary, job_ad=None, is_sample=False,
    )
    picks = await timed("pick_events", coach.pick_events(me, scrapers.example_events("Munich")))
    for p in picks:
        print(f"  {p.event_id}: {p.reason}")
    matches = await timed("pick_matches", coach.pick_matches(me, OTHERS))
    names = {o.id: o.name for o in OTHERS}
    for rank, m in enumerate(matches, 1):
        print(f"  #{rank} {names[m.person_id]} (id {m.person_id}): {m.reason}")
        print(f"     common: {m.icebreaker.common}")
        for starter in m.icebreaker.starters:
            print(f"     - {starter}")
        print(f"     note: {m.icebreaker.note_draft}")
    anna_first = bool(matches) and matches[0].person_id == ANNA_ID
    print(f"\nAnna is #1: {'yes' if anna_first else 'NO'}")
    return anna_first


async def main(runs: int) -> None:
    hans = LinkedInProfile.model_validate_json(HANS_FILE.read_text(encoding="utf-8")) if HANS_FILE.exists() else HANS_INLINE
    print(f"Model: {coach.MODEL}. Hans from {'mocks/linkedin/hans.json' if HANS_FILE.exists() else 'inline data'}.")
    anna_first = 0
    for i in range(1, runs + 1):
        print(f"\n######## Run {i} of {runs}")
        anna_first += await run_once(hans)
    print(f"\nAnna was #1 in {anna_first} of {runs} runs.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=1)
    args = parser.parse_args()
    load_dotenv(ROOT / ".env")
    if not os.getenv("OPENAI_API_KEY"):
        print("OPENAI_API_KEY is not set. Put it in .env (see .env.example) and run again.")
        sys.exit(1)
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # AI text may hold emoji; a piped cp1252 console would crash
    asyncio.run(main(args.runs))
