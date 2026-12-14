from app.extensions import db
from app.models import (
    Incident,
    ResourceAllocation,
    ResourceRequest,
    SupplyHub,
    SupplyItem,
    SupplyStockTransaction,
    VolunteerProfile,
)


def _seed_operational_state(citizen_id: str) -> dict:
    inc = Incident(
        reference_code="INC-2026-CC-0101",
        title="Ward 14 floodwater inundation near Kaveri bridge",
        description="Rising floodwaters blocking access and affecting 60 residents.",
        category="flood_waterlogging",
        severity="critical",
        status="reported",
        verification_status="pending",
        country="India",
        state="Karnataka",
        district="Mysuru",
        ward="Ward 14",
        address="Kaveri Bridge East",
        latitude=12.3052,
        longitude=76.6552,
        location_source="gps",
        reporter_id=citizen_id,
        reported_by="Citizen Reporter",
        reporter_phone="+91 98450 22334",
        affected_people=60,
    )
    hub = SupplyHub(
        name="Mysuru Central Depot",
        district="Mysuru",
        address="Bannimantap Main Road",
        latitude=12.3180,
        longitude=76.6510,
        coordinator_name="Depot Lead",
        contact_phone="+91 98450 44556",
        readiness_status="nominal",
    )
    db.session.add_all([inc, hub])
    db.session.flush()

    water = SupplyItem(
        hub_id=hub.id,
        sku="WTR-20L",
        name="Drinking Water Cans",
        category="water",
        unit="litres",
        quantity_available=500,
        minimum_threshold=150,
    )
    ration = SupplyItem(
        hub_id=hub.id,
        sku="RAT-DRY",
        name="Dry Ration Kits",
        category="food",
        unit="packs",
        quantity_available=120,
        minimum_threshold=40,
    )
    vol = VolunteerProfile(
        full_name="Asha Kulkarni",
        call_sign="MYS-RES-04",
        role_title="Flood Rescue Lead",
        district="Mysuru",
        skills=["Flood Rescue", "Waterlogging Boat Ops"],
        languages=["en", "kn"],
        availability="available",
        latitude=12.3090,
        longitude=76.6520,
        phone="+91 98450 66778",
        completed_missions=5,
    )
    req = ResourceRequest(
        requester_id=citizen_id,
        incident_id=inc.id,
        sku="WTR-20L",
        item_name="Drinking Water Cans",
        category="water",
        quantity_requested=100,
        target_district="Mysuru",
        delivery_address="Kaveri Bridge East",
        urgency="critical",
        status="pending",
    )
    db.session.add_all([water, ration, vol, req])
    db.session.commit()
    return {
        "incident_id": inc.id,
        "hub_id": hub.id,
        "volunteer_id": vol.id,
    }


def test_command_centre_enforces_authorized_admin_only(client, make_user):
    citizen = make_user(
        full_name="Citizen One",
        email="cc-citizen@lifegrid.test",
        role="citizen",
        district="Mysuru",
    )
    volunteer = make_user(
        full_name="Volunteer One",
        email="cc-volunteer@lifegrid.test",
        role="volunteer",
        district="Mysuru",
    )
    rogue_admin = make_user(
        full_name="Rogue Admin",
        email="cc-rogue@lifegrid.test",
        role="admin",
        district="Mysuru",
        authorize_admin=False,
    )
    auth_admin = make_user(
        full_name="Authorized Admin",
        email="cc-admin@lifegrid.test",
        role="admin",
        district="Mysuru",
        authorize_admin=True,
    )

    for endpoint, body in [
        ("/api/v1/ai/command-centre/analyze", {}),
        (
            "/api/v1/ai/command-centre/simulate",
            {"scenarios": [{"name": "Test", "allocations": []}]},
        ),
    ]:
        assert client.post(endpoint, json=body).status_code == 401
        assert client.post(endpoint, json=body, headers=citizen["headers"]).status_code == 403
        assert client.post(endpoint, json=body, headers=volunteer["headers"]).status_code == 403
        assert client.post(endpoint, json=body, headers=rogue_admin["headers"]).status_code == 403
        assert client.post(endpoint, json=body, headers=auth_admin["headers"]).status_code == 200


def test_command_centre_analyze_uses_real_db_records_and_labels_unavailable_data(
    app, client, make_user
):
    admin = make_user(
        full_name="SEOC Admin",
        email="cc-seoc@lifegrid.test",
        role="admin",
        district="Mysuru",
    )
    citizen = make_user(
        full_name="Citizen Reporter",
        email="cc-reporter@lifegrid.test",
        role="citizen",
        district="Mysuru",
    )

    # 1. Empty state: must never invent incidents or stock
    empty_resp = client.post(
        "/api/v1/ai/command-centre/analyze",
        json={"district": "Mysuru"},
        headers=admin["headers"],
    )
    assert empty_resp.status_code == 200
    empty_data = empty_resp.get_json()
    assert empty_data["advisoryOnly"] is True
    assert empty_data["requiresHumanApproval"] is True
    assert empty_data["provider"] == "deterministic_engine"
    assert empty_data["emergencyAnalysis"]["totals"]["openIncidents"] == 0
    assert empty_data["stockRecommendations"] == []
    assert empty_data["volunteerMatches"] == []
    assert len(empty_data["emergencyAnalysis"]["unavailableData"]) >= 1

    # 2. Seeded DB state: explainable recommendations grounded in real rows
    with app.app_context():
        seeded = _seed_operational_state(citizen["user"]["id"])

    resp = client.post(
        "/api/v1/ai/command-centre/analyze",
        json={"district": "Mysuru"},
        headers=admin["headers"],
    )
    assert resp.status_code == 200
    data = resp.get_json()
    totals = data["emergencyAnalysis"]["totals"]
    assert totals["openIncidents"] == 1
    assert totals["criticalIncidents"] == 1
    assert totals["totalAffectedPeople"] == 60
    assert totals["availableVolunteers"] == 1

    ranked = data["emergencyAnalysis"]["rankedIncidents"]
    assert len(ranked) == 1
    assert ranked[0]["incidentId"] == seeded["incident_id"]
    assert ranked[0]["priorityScore"] > 50
    assert len(ranked[0]["reasons"]) >= 2

    stock_recs = data["stockRecommendations"]
    assert len(stock_recs) >= 1
    assert stock_recs[0]["hubId"] == seeded["hub_id"]
    assert stock_recs[0]["recommendedQuantity"] <= stock_recs[0]["availableQuantity"]
    assert stock_recs[0]["requiresHumanApproval"] is True
    assert len(stock_recs[0]["reasons"]) >= 2

    vol_matches = data["volunteerMatches"]
    assert len(vol_matches) == 1
    assert vol_matches[0]["volunteerId"] == seeded["volunteer_id"]
    assert vol_matches[0]["incidentId"] == seeded["incident_id"]
    assert vol_matches[0]["requiresHumanApproval"] is True
    assert len(vol_matches[0]["reasons"]) >= 2

    plan_steps = data["responsePlan"]["steps"]
    assert len(plan_steps) >= 2
    assert all(step["requiresHumanApproval"] is True for step in plan_steps)


def test_what_if_simulator_compares_scenarios_without_mutating_inventory(
    app, client, make_user
):
    admin = make_user(
        full_name="Simulator Admin",
        email="cc-sim-admin@lifegrid.test",
        role="admin",
        district="Mysuru",
    )
    citizen = make_user(
        full_name="Sim Citizen",
        email="cc-sim-citizen@lifegrid.test",
        role="citizen",
        district="Mysuru",
    )

    with app.app_context():
        seeded = _seed_operational_state(citizen["user"]["id"])
        before_water = SupplyItem.query.filter_by(hub_id=seeded["hub_id"], sku="WTR-20L").first().quantity_available
        before_ration = SupplyItem.query.filter_by(hub_id=seeded["hub_id"], sku="RAT-DRY").first().quantity_available
        before_tx_count = SupplyStockTransaction.query.count()
        before_alloc_count = ResourceAllocation.query.count()

    sim_resp = client.post(
        "/api/v1/ai/command-centre/simulate",
        json={
            "district": "Mysuru",
            "scenarios": [
                {
                    "id": "scen-feasible",
                    "name": "Balanced Relief Dispatch",
                    "allocations": [
                        {
                            "hubId": seeded["hub_id"],
                            "sku": "WTR-20L",
                            "quantity": 240,
                            "targetDistrict": "Mysuru",
                        },
                        {
                            "hubId": seeded["hub_id"],
                            "sku": "RAT-DRY",
                            "quantity": 60,
                            "targetDistrict": "Mysuru",
                        },
                    ],
                },
                {
                    "id": "scen-over",
                    "name": "Over-Allocated Surge",
                    "allocations": [
                        {
                            "hubId": seeded["hub_id"],
                            "sku": "WTR-20L",
                            "quantity": 900,
                            "targetDistrict": "Mysuru",
                        }
                    ],
                },
            ],
        },
        headers=admin["headers"],
    )
    assert sim_resp.status_code == 200, sim_resp.get_json()
    sim = sim_resp.get_json()
    assert sim["mutatedDatabase"] is False
    assert len(sim["scenarios"]) == 2
    assert sim["scenarios"][0]["feasible"] is True
    assert sim["scenarios"][0]["estimatedPeopleServed"] == 120
    assert sim["scenarios"][0]["estimatedCoveragePercent"] == 100
    assert sim["scenarios"][1]["feasible"] is False
    assert len(sim["scenarios"][1]["shortfalls"]) == 1
    assert sim["comparisonSummary"]["recommendedScenarioId"] == "scen-feasible"

    # Confirm zero real database mutations occurred
    with app.app_context():
        after_water = SupplyItem.query.filter_by(hub_id=seeded["hub_id"], sku="WTR-20L").first().quantity_available
        after_ration = SupplyItem.query.filter_by(hub_id=seeded["hub_id"], sku="RAT-DRY").first().quantity_available
        assert after_water == before_water
        assert after_ration == before_ration
        assert SupplyStockTransaction.query.count() == before_tx_count
        assert ResourceAllocation.query.count() == before_alloc_count

    # Invalid quantity rejected cleanly
    bad_resp = client.post(
        "/api/v1/ai/command-centre/simulate",
        json={
            "scenarios": [
                {
                    "name": "Bad Qty",
                    "allocations": [
                        {
                            "hubId": seeded["hub_id"],
                            "sku": "WTR-20L",
                            "quantity": -10,
                            "targetDistrict": "Mysuru",
                        }
                    ],
                }
            ]
        },
        headers=admin["headers"],
    )
    assert bad_resp.status_code == 400
