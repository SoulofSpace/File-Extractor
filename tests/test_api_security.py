"""The local API must only answer the app's own page, never other websites."""
from fastapi.testclient import TestClient

from intellifile.api.server import SESSION_COOKIE, _SESSION_TOKEN, app


def test_health_is_public():
    assert TestClient(app).get("/api/health").status_code == 200


def test_api_without_session_cookie_is_refused():
    client = TestClient(app)
    assert client.get("/api/status").status_code == 401
    assert client.post("/api/open-file", json={"path": "C:/Windows/System32/calc.exe"}).status_code == 401


def test_wrong_cookie_is_refused():
    client = TestClient(app, cookies={SESSION_COOKIE: "not-the-token"})
    assert client.get("/api/folders").status_code == 401


def test_dns_rebinding_host_is_refused():
    client = TestClient(app, cookies={SESSION_COOKIE: _SESSION_TOKEN})
    assert client.get("/api/folders", headers={"Host": "evil.example:8765"}).status_code == 403


def test_page_load_sets_strict_httponly_cookie():
    response = TestClient(app).get("/")
    cookie = response.headers.get("set-cookie", "")
    assert SESSION_COOKIE in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=strict" in cookie or "SameSite=Strict" in cookie


def test_no_cors_headers_for_other_sites():
    client = TestClient(app, cookies={SESSION_COOKIE: _SESSION_TOKEN})
    response = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in {k.lower() for k in response.headers}


def test_open_file_refuses_paths_outside_the_index():
    client = TestClient(app, cookies={SESSION_COOKIE: _SESSION_TOKEN})
    response = client.post("/api/open-file", json={"path": "C:/Windows/System32/calc.exe"})
    assert response.status_code == 404
