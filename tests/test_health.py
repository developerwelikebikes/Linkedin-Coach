from app.main import app


def test_health(client):
    assert client.get("/api/health").json() == {"ok": True}


def test_the_frontend_is_served(client):
    assert '<main id="app">' in client.get("/").text
    for path in ("/app.js", "/app.css"):
        assert client.get(path).status_code == 200


def test_every_feature_router_is_included():
    from app import cleanup, events, join, notes, people, profile, voice

    included = [r for r in app.router.routes if type(r).__name__ == "_IncludedRouter"]
    assert len(included) == len((join, events, people, profile, notes, voice, cleanup))
