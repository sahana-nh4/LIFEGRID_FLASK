import pytest


@pytest.mark.parametrize("role", ["citizen", "volunteer", "admin"])
def test_synced_offline_incident_persists_across_relogin(app, client, make_user, role):
    """Ensure incidents submitted via POST /api/v1/incidents persist in the DB across fresh login sessions."""
    email = f"offline-{role}@lifegrid.test"
    password = "StrongPassword123!"
    session1 = make_user(
        full_name=f"Offline {role.title()} Tester",
        email=email,
        role=role,
        district="Bengaluru Urban",
        password=password,
    )

    payload = {
        "title": f"Offline Synced {role.title()} Report",
        "description": "Power line down and waterlogging blocking access near Silk Board.",
        "category": "flood_waterlogging",
        "severity": "high",
        "country": "India",
        "state": "Karnataka",
        "district": "Bengaluru Urban",
        "ward": "HSR Sector 2",
        "address": "Outer Ring Road near Silk Board",
        "latitude": 12.9177,
        "longitude": 77.6238,
        "affectedPeople": 35,
    }

    create_resp = client.post(
        "/api/v1/incidents",
        json=payload,
        headers=session1["headers"],
    )
    assert create_resp.status_code == 201, create_resp.get_json()
    created = create_resp.get_json()
    assert created["id"]
    assert created["referenceCode"]
    assert created["title"] == payload["title"]

    # Simulate closing the browser and logging in again from a fresh HTTP client session
    fresh_client = app.test_client()
    login_resp = fresh_client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert login_resp.status_code == 200, login_resp.get_json()
    fresh_token = login_resp.get_json()["access_token"]
    fresh_headers = {"Authorization": f"Bearer {fresh_token}"}

    list_resp = fresh_client.get("/api/v1/incidents", headers=fresh_headers)
    assert list_resp.status_code == 200, list_resp.get_json()
    incidents = list_resp.get_json()

    matching = [item for item in incidents if item["id"] == created["id"]]
    assert len(matching) == 1
    assert matching[0]["referenceCode"] == created["referenceCode"]
    assert matching[0]["title"] == payload["title"]
    assert matching[0]["district"] == "Bengaluru Urban"
