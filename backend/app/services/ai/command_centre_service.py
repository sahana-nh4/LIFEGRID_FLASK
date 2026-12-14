from datetime import datetime, timezone
from typing import Any

from app.extensions import db
from app.models import (
    Incident,
    ReliefGapZone,
    ResourceRequest,
    SupplyHub,
    VolunteerProfile,
)
from app.services.ai.advisory_service import _haversine_km
from app.services.ai.provider import (
    AiProviderError,
    get_gemini_provider,
    log_provider_fallback,
)
from app.utils.authz import is_authorized_admin
from app.utils.errors import ApiError

SEVERITY_WEIGHTS: dict[str, int] = {
    "critical": 40,
    "high": 28,
    "moderate": 16,
    "low": 8,
}

CATEGORY_RESOURCE_PRIORITIES: dict[str, tuple[str, ...]] = {
    "flood_waterlogging": ("water", "food", "clothing_shelter", "rescue_transport"),
    "medical_emergency": ("medicine", "medical_aid", "water"),
    "supply_shortage": ("food", "water", "medicine", "clothing_shelter"),
    "structural_damage": ("clothing_shelter", "rescue_transport", "medical_aid", "water"),
    "road_obstruction": ("rescue_transport", "medical_aid", "water"),
    "power_outage": ("other", "water", "medical_aid"),
}

PEOPLE_PER_UNIT_BY_CATEGORY: dict[str, float] = {
    "water": 0.25,          # 4 litres per person
    "food": 1.0,            # 1 pack/meal per person
    "medicine": 5.0,        # 1 kit serves ~5 people
    "medical_aid": 5.0,
    "clothing_shelter": 3.0,
    "rescue_transport": 10.0,
    "other": 2.0,
}

MAX_SIMULATION_SCENARIOS = 10
MAX_SIMULATION_ALLOCATIONS = 25


def _require_admin_actor(current_user) -> None:
    if current_user is None or not getattr(current_user, "is_active", False):
        raise ApiError("Authentication required.", 401, "unauthorized")
    if not is_authorized_admin(current_user):
        raise ApiError(
            "AI Command Centre access is restricted to authorized administrators.",
            403,
            "forbidden",
        )


def _normalize_district_filter(raw_district: Any) -> str | None:
    if raw_district is None:
        return None
    if not isinstance(raw_district, str):
        raise ApiError("district must be a string.", 400, "validation_error")
    cleaned = raw_district.strip()
    if not cleaned or cleaned.lower() in {"all", "all districts", "all active districts"}:
        return None
    return cleaned


def _score_incident(incident: Incident) -> dict[str, Any]:
    sev = (incident.severity or "moderate").lower()
    sev_pts = SEVERITY_WEIGHTS.get(sev, 12)
    affected = max(0, int(incident.affected_people or 0))
    pop_pts = min(30, int(round(affected * 0.5)))
    ver_pts = 10 if incident.verification_status == "pending" else (6 if incident.verification_status == "verified" else 0)
    unassigned_pts = 15 if not incident.assigned_volunteer_id else 0
    total_score = min(100, sev_pts + pop_pts + ver_pts + unassigned_pts)

    reasons = [
        f"Severity '{sev}' contributes +{sev_pts} priority points.",
        f"{affected} affected citizen(s) recorded (+{pop_pts} impact points).",
    ]
    if incident.verification_status == "pending":
        reasons.append("Pending coordinator verification (+10 triage urgency).")
    if not incident.assigned_volunteer_id:
        reasons.append("No responder assigned yet (+15 dispatch gap).")
    else:
        reasons.append(f"Currently assigned to {incident.assigned_unit_name or incident.assigned_volunteer_id}.")

    source = incident.location_source or "manual"
    precision = "approximate" if source == "district_centroid" else source
    if precision == "approximate":
        reasons.append("Coordinates are approximate district-level fallback; confirm exact location.")

    return {
        "incidentId": incident.id,
        "referenceCode": incident.reference_code,
        "title": incident.title,
        "district": incident.district,
        "ward": incident.ward,
        "address": incident.address,
        "category": incident.category,
        "severity": incident.severity,
        "status": incident.status,
        "verificationStatus": incident.verification_status,
        "affectedPeople": affected,
        "assignedVolunteerId": incident.assigned_volunteer_id,
        "assignedUnitName": incident.assigned_unit_name,
        "priorityScore": total_score,
        "locationPrecision": precision,
        "reasons": reasons,
        "dataUsed": {
            "latitude": incident.latitude,
            "longitude": incident.longitude,
            "locationSource": source,
            "reportedAt": incident.reported_at.isoformat() if incident.reported_at else None,
        },
    }


def _recommend_quantity(item_category: str, affected_people: int, available_qty: int) -> int:
    affected = max(1, affected_people)
    if item_category == "water":
        desired = affected * 4
    elif item_category == "food":
        desired = affected
    elif item_category in {"medicine", "medical_aid"}:
        desired = max(1, (affected + 4) // 5)
    elif item_category == "clothing_shelter":
        desired = max(1, (affected + 2) // 3)
    elif item_category == "rescue_transport":
        desired = max(1, min(3, (affected + 9) // 10))
    else:
        desired = max(1, (affected + 1) // 2)
    return min(available_qty, desired)


def _build_stock_recommendations(
    ranked_incidents: list[dict[str, Any]],
    incidents_by_id: dict[str, Incident],
    requests_open: list[ResourceRequest],
    hubs: list[SupplyHub],
) -> tuple[list[dict[str, Any]], list[str]]:
    unavailable: list[str] = []
    if not hubs:
        unavailable.append("No supply depots/hubs exist in the database for stock recommendations.")
        return [], unavailable

    remaining_stock: dict[tuple[str, str], int] = {}
    for hub in hubs:
        for item in hub.items:
            remaining_stock[(hub.id, item.sku)] = max(0, int(item.quantity_available or 0))

    recommendations: list[dict[str, Any]] = []

    def pick_best_hub_item(
        *,
        target_district: str,
        preferred_categories: tuple[str, ...],
        preferred_sku: str | None = None,
        target_lat: float | None = None,
        target_lng: float | None = None,
    ) -> tuple[SupplyHub, Any, int, float | None] | None:
        candidates: list[tuple[tuple[int, int, int, float], SupplyHub, Any, int, float | None]] = []
        for hub in hubs:
            dist_km = (
                round(_haversine_km(target_lat, target_lng, hub.latitude, hub.longitude), 2)
                if target_lat is not None and target_lng is not None
                else None
            )
            same_dist_rank = 0 if hub.district == target_district else 1
            for item in hub.items:
                avail = remaining_stock.get((hub.id, item.sku), 0)
                if avail <= 0:
                    continue
                if preferred_sku and item.sku == preferred_sku:
                    cat_rank = 0
                elif (item.category or "other") in preferred_categories:
                    cat_rank = preferred_categories.index(item.category or "other") + 1
                else:
                    continue
                readiness_rank = 0 if hub.readiness_status == "nominal" else 1
                candidates.append(
                    (
                        (same_dist_rank, cat_rank, readiness_rank, dist_km if dist_km is not None else 9999.0),
                        hub,
                        item,
                        avail,
                        dist_km,
                    )
                )
        if not candidates:
            return None
        candidates.sort(key=lambda entry: entry[0])
        _, hub, item, avail, dist_km = candidates[0]
        return hub, item, avail, dist_km

    # 1. Address open citizen/field resource requests first
    for req in requests_open[:6]:
        linked_inc = incidents_by_id.get(req.incident_id) if req.incident_id else None
        match = pick_best_hub_item(
            target_district=req.target_district,
            preferred_categories=(req.category or "other",),
            preferred_sku=req.sku,
            target_lat=linked_inc.latitude if linked_inc else None,
            target_lng=linked_inc.longitude if linked_inc else None,
        )
        if not match:
            unavailable.append(
                f"No available stock matching pending request {req.item_name} ({req.sku}) for {req.target_district}."
            )
            continue

        hub, item, avail, dist_km = match
        rec_qty = min(avail, max(1, int(req.quantity_requested or 1)))
        remaining_stock[(hub.id, item.sku)] = avail - rec_qty
        projected_remaining = avail - rec_qty

        reasons = [
            f"Matches pending resource request for {req.quantity_requested} {item.unit} of {item.name} in {req.target_district}.",
            f"Selected depot '{hub.name}' ({hub.district}) with {avail} {item.unit} currently in stock.",
        ]
        if projected_remaining < item.minimum_threshold:
            reasons.append(
                f"Allocation leaves {projected_remaining} {item.unit}, below minimum threshold ({item.minimum_threshold}); replenishment advised."
            )

        recommendations.append(
            {
                "id": f"rec-req-{req.id[:8]}-{item.sku}",
                "sourceType": "resource_request",
                "requestId": req.id,
                "hubId": hub.id,
                "hubName": hub.name,
                "hubDistrict": hub.district,
                "sku": item.sku,
                "itemName": item.name,
                "category": item.category or "other",
                "unit": item.unit,
                "availableQuantity": avail,
                "minimumThreshold": item.minimum_threshold,
                "recommendedQuantity": rec_qty,
                "projectedRemaining": projected_remaining,
                "targetDistrict": req.target_district,
                "targetIncidentId": linked_inc.id if linked_inc else None,
                "targetIncidentRef": linked_inc.reference_code if linked_inc else None,
                "targetAddress": req.delivery_address or (linked_inc.address if linked_inc else req.target_district),
                "urgency": req.urgency,
                "confidencePercent": 90 if hub.district == req.target_district else 76,
                "distanceKm": dist_km,
                "requiresHumanApproval": True,
                "reasons": reasons,
                "dataUsed": {
                    "requestQuantity": req.quantity_requested,
                    "hubReadinessStatus": hub.readiness_status,
                    "stockSource": "supply_items",
                },
            }
        )

    # 2. Address top prioritized open incidents
    for ranked in ranked_incidents[:6]:
        inc = incidents_by_id[ranked["incidentId"]]
        preferred_cats = CATEGORY_RESOURCE_PRIORITIES.get(
            inc.category, ("water", "food", "medical_aid")
        )
        match = pick_best_hub_item(
            target_district=inc.district,
            preferred_categories=preferred_cats,
            target_lat=inc.latitude,
            target_lng=inc.longitude,
        )
        if not match:
            unavailable.append(
                f"No depot stock found matching categories ({', '.join(preferred_cats)}) for {inc.reference_code} ({inc.district})."
            )
            continue

        hub, item, avail, dist_km = match
        rec_qty = _recommend_quantity(item.category or "other", inc.affected_people, avail)
        if rec_qty <= 0:
            continue
        remaining_stock[(hub.id, item.sku)] = avail - rec_qty
        projected_remaining = avail - rec_qty

        reasons = [
            f"Supports {inc.reference_code} ({inc.severity}, {inc.affected_people} affected) in {inc.district}.",
            f"Depot '{hub.name}' ({hub.district}) holds {avail} {item.unit} of {item.name} ({item.category}).",
        ]
        if dist_km is not None:
            reasons.append(f"Straight-line depot distance is {dist_km} km from incident coordinates.")
        if projected_remaining < item.minimum_threshold:
            reasons.append(
                f"Projected remaining balance ({projected_remaining}) dips below threshold ({item.minimum_threshold})."
            )

        recommendations.append(
            {
                "id": f"rec-inc-{inc.id[:8]}-{item.sku}",
                "sourceType": "incident",
                "requestId": None,
                "hubId": hub.id,
                "hubName": hub.name,
                "hubDistrict": hub.district,
                "sku": item.sku,
                "itemName": item.name,
                "category": item.category or "other",
                "unit": item.unit,
                "availableQuantity": avail,
                "minimumThreshold": item.minimum_threshold,
                "recommendedQuantity": rec_qty,
                "projectedRemaining": projected_remaining,
                "targetDistrict": inc.district,
                "targetIncidentId": inc.id,
                "targetIncidentRef": inc.reference_code,
                "targetAddress": f"{inc.ward}, {inc.address}",
                "urgency": inc.severity,
                "confidencePercent": 88 if hub.district == inc.district else 74,
                "distanceKm": dist_km,
                "requiresHumanApproval": True,
                "reasons": reasons,
                "dataUsed": {
                    "affectedPeople": inc.affected_people,
                    "incidentCategory": inc.category,
                    "hubReadinessStatus": hub.readiness_status,
                },
            }
        )

    return recommendations, unavailable


def _build_volunteer_matches(
    ranked_incidents: list[dict[str, Any]],
    incidents_by_id: dict[str, Incident],
    volunteers: list[VolunteerProfile],
) -> tuple[list[dict[str, Any]], list[str]]:
    unavailable: list[str] = []
    unassigned = [
        r for r in ranked_incidents
        if not r.get("assignedVolunteerId")
        and r.get("verificationStatus") != "rejected"
    ]
    available_vols = [v for v in volunteers if v.availability == "available"]

    if not unassigned:
        unavailable.append("All active incidents in scope already have an assigned responder.")
        return [], unavailable
    if not available_vols:
        unavailable.append(
            f"0 volunteers currently marked 'available' in scope (total volunteers tracked: {len(volunteers)})."
        )
        return [], unavailable

    matches: list[dict[str, Any]] = []
    used_volunteer_ids: set[str] = set()

    for ranked in unassigned[:8]:
        inc = incidents_by_id[ranked["incidentId"]]
        candidate_vols = [v for v in available_vols if v.id not in used_volunteer_ids] or available_vols

        scored: list[tuple[int, int, float, VolunteerProfile, list[str]]] = []
        cat_words = [w for w in (inc.category or "").lower().replace("_", " ").split() if len(w) >= 3]

        for vol in candidate_vols:
            dist_km = round(_haversine_km(inc.latitude, inc.longitude, vol.latitude, vol.longitude), 2)
            eta = max(8, min(180, int(round(dist_km * 2.2 + 8))))
            score = 35
            reasons = ["Volunteer status verified as 'available' (+35 base)."]

            if vol.district == inc.district:
                score += 30
                reasons.append(f"Same district match: {vol.district} (+30).")
            else:
                reasons.append(f"Cross-district backup from {vol.district} (+0).")

            if dist_km <= 10.0:
                score += 18
                reasons.append(f"Close proximity: {dist_km} km, ~{eta} min ETA (+18).")
            elif dist_km <= 35.0:
                score += 10
                reasons.append(f"Regional distance: {dist_km} km, ~{eta} min ETA (+10).")
            else:
                reasons.append(f"Long-range travel: {dist_km} km, ~{eta} min ETA (+0).")

            skills = [str(s) for s in (vol.skills or [])]
            skill_blob = " ".join(skills).lower()
            matched_skills = [w for w in cat_words if w in skill_blob]
            if matched_skills:
                score += 12
                reasons.append(f"Relevant skills ({', '.join(skills[:3])}) match category (+12).")

            if (vol.completed_missions or 0) >= 3:
                score += 5
                reasons.append(f"Field experience: {vol.completed_missions} completed mission(s) (+5).")

            scored.append((min(98, score), eta, dist_km, vol, reasons))

        scored.sort(key=lambda entry: (-entry[0], entry[2]))
        best_score, best_eta, best_dist, best_vol, best_reasons = scored[0]
        used_volunteer_ids.add(best_vol.id)

        matches.append(
            {
                "id": f"match-{inc.id[:8]}-{best_vol.id[:8]}",
                "incidentId": inc.id,
                "referenceCode": inc.reference_code,
                "incidentTitle": inc.title,
                "incidentDistrict": inc.district,
                "incidentSeverity": inc.severity,
                "volunteerId": best_vol.id,
                "volunteerName": best_vol.full_name,
                "callSign": best_vol.call_sign,
                "volunteerDistrict": best_vol.district,
                "skills": best_vol.skills or [],
                "completedMissions": best_vol.completed_missions or 0,
                "distanceKm": best_dist,
                "estimatedEtaMinutes": best_eta,
                "matchScorePercent": best_score,
                "requiresHumanApproval": True,
                "reasons": best_reasons,
                "dataUsed": {
                    "availability": best_vol.availability,
                    "incidentPriorityScore": ranked["priorityScore"],
                },
            }
        )

    return matches, unavailable


def _build_deterministic_plan(
    scope_label: str,
    ranked_incidents: list[dict[str, Any]],
    stock_recs: list[dict[str, Any]],
    volunteer_matches: list[dict[str, Any]],
    deficit_hubs: list[SupplyHub],
    severe_gaps: list[ReliefGapZone],
    unavailable_notes: list[str],
) -> dict[str, Any]:
    steps: list[dict[str, Any]] = []
    priority = 1

    pending_ver = [r for r in ranked_incidents if r.get("verificationStatus") == "pending"]
    if pending_ver:
        top = pending_ver[0]
        steps.append(
            {
                "priority": priority,
                "phase": "immediate",
                "title": f"Verify {len(pending_ver)} pending incident report(s)",
                "action": (
                    f"Begin triage review with {top['referenceCode']} ({top['title']} in {top['district']}, "
                    f"priority {top['priorityScore']}/100)."
                ),
                "targetRef": top["referenceCode"],
                "reasons": top["reasons"],
                "requiresHumanApproval": True,
            }
        )
        priority += 1

    for match in volunteer_matches[:2]:
        steps.append(
            {
                "priority": priority,
                "phase": "dispatch",
                "title": f"Dispatch {match['volunteerName']} ({match['callSign']}) to {match['referenceCode']}",
                "action": (
                    f"Approve responder assignment for {match['incidentTitle']} "
                    f"({match['matchScorePercent']}% match score, ~{match['estimatedEtaMinutes']} min ETA)."
                ),
                "targetRef": match["referenceCode"],
                "reasons": match["reasons"],
                "requiresHumanApproval": True,
            }
        )
        priority += 1

    for rec in stock_recs[:2]:
        steps.append(
            {
                "priority": priority,
                "phase": "logistics",
                "title": f"Allocate {rec['recommendedQuantity']} {rec['unit']} of {rec['itemName']}",
                "action": (
                    f"Approve transfer from {rec['hubName']} to {rec['targetDistrict']} "
                    f"({rec['availableQuantity']} available -> {rec['projectedRemaining']} remaining)."
                ),
                "targetRef": rec["targetIncidentRef"] or rec["sku"],
                "reasons": rec["reasons"],
                "requiresHumanApproval": True,
            }
        )
        priority += 1

    for hub in deficit_hubs[:1]:
        steps.append(
            {
                "priority": priority,
                "phase": "monitoring",
                "title": f"Replenish {hub.name} ({hub.district})",
                "action": f"Depot readiness is '{hub.readiness_status.replace('_', ' ')}'; schedule incoming stock intake.",
                "targetRef": hub.name,
                "reasons": [f"Database depot readiness flag is '{hub.readiness_status}'."],
                "requiresHumanApproval": True,
            }
        )
        priority += 1

    for gap in severe_gaps[:1]:
        steps.append(
            {
                "priority": priority,
                "phase": "monitoring",
                "title": f"Address severe relief gap in {gap.taluk_or_ward} ({gap.district})",
                "action": gap.recommended_action,
                "targetRef": gap.taluk_or_ward,
                "reasons": [
                    f"Relief gap coverage is {gap.supply_coverage_percent}% for {gap.population_at_risk} residents at risk.",
                    f"Primary shortage reported: {gap.primary_shortage}.",
                ],
                "requiresHumanApproval": True,
            }
        )
        priority += 1

    if not steps:
        steps.append(
            {
                "priority": 1,
                "phase": "monitoring",
                "title": f"Routine readiness watch for {scope_label}",
                "action": "No active unaddressed incidents or critical stock deficits require immediate dispatch.",
                "targetRef": scope_label,
                "reasons": ["0 open incidents and 0 unassigned emergencies found in current database query."],
                "requiresHumanApproval": False,
            }
        )

    headline = (
        f"Advisory Response Plan for {scope_label}: {len(ranked_incidents)} active incident(s), "
        f"{len(volunteer_matches)} responder match(es), {len(stock_recs)} stock recommendation(s)"
    )
    rationale = (
        "Prioritized deterministically from severity weights, affected population, pending verification backlog, "
        "responder proximity/skills, and real depot inventory thresholds. Every dispatch or stock allocation requires explicit admin sign-off."
    )

    return {
        "headline": headline,
        "rationale": rationale,
        "steps": steps,
        "unavailableData": unavailable_notes,
    }


def analyze_command_centre(payload: dict | None, current_user=None) -> dict[str, Any]:
    """Produce explainable admin-only emergency analysis, stock & volunteer matches, and response plan."""
    _require_admin_actor(current_user)
    if payload is not None and not isinstance(payload, dict):
        raise ApiError("Request body must be JSON.", 400, "invalid_payload")
    payload = payload or {}

    district_filter = _normalize_district_filter(payload.get("district"))
    incident_id_filter = (payload.get("incidentId") or "").strip() or None
    include_resolved = bool(payload.get("includeResolved", False))

    if incident_id_filter and not db.session.get(Incident, incident_id_filter):
        raise ApiError("Selected incident not found.", 404, "not_found")

    inc_query = Incident.query
    if not include_resolved:
        inc_query = inc_query.filter(Incident.status != "resolved")
    if district_filter:
        inc_query = inc_query.filter(Incident.district == district_filter)
    if incident_id_filter:
        inc_query = inc_query.filter(Incident.id == incident_id_filter)
    incidents = inc_query.order_by(Incident.reported_at.desc()).all()

    hub_query = SupplyHub.query
    vol_query = VolunteerProfile.query
    gap_query = ReliefGapZone.query
    req_query = ResourceRequest.query.filter(ResourceRequest.status == "pending")

    if district_filter:
        vol_query = vol_query.filter(VolunteerProfile.district == district_filter)
        gap_query = gap_query.filter(ReliefGapZone.district == district_filter)
        req_query = req_query.filter(ResourceRequest.target_district == district_filter)

    # Keep all hubs available for cross-district fallback stock recommendations, but count scoped hubs honestly
    all_hubs = hub_query.order_by(SupplyHub.name.asc()).all()
    scoped_hubs = [h for h in all_hubs if not district_filter or h.district == district_filter]
    volunteers = vol_query.order_by(VolunteerProfile.full_name.asc()).all()
    gaps = gap_query.all()
    open_requests = req_query.order_by(ResourceRequest.created_at.desc()).all()

    incidents_by_id = {inc.id: inc for inc in incidents}
    ranked_incidents = sorted(
        (_score_incident(inc) for inc in incidents),
        key=lambda row: (-row["priorityScore"], -row["affectedPeople"]),
    )

    stock_recs, stock_unavailable = _build_stock_recommendations(
        ranked_incidents, incidents_by_id, open_requests, all_hubs
    )
    volunteer_matches, vol_unavailable = _build_volunteer_matches(
        ranked_incidents, incidents_by_id, volunteers
    )

    unavailable_notes = list(dict.fromkeys(stock_unavailable + vol_unavailable))
    if not incidents:
        unavailable_notes.append(
            f"No active incidents recorded in database for {district_filter or 'All Districts'}."
        )
    if not gaps:
        unavailable_notes.append(
            f"No Relief Gap Radar telemetry zones recorded for {district_filter or 'All Districts'}."
        )

    deficit_hubs = [h for h in scoped_hubs if h.readiness_status != "nominal"]
    severe_gaps = [g for g in gaps if g.gap_severity == "severe"]
    scope_label = district_filter or "All Active Districts"

    totals = {
        "openIncidents": len([i for i in incidents if i.status != "resolved"]),
        "criticalIncidents": len([i for i in incidents if i.severity == "critical"]),
        "highIncidents": len([i for i in incidents if i.severity == "high"]),
        "pendingVerification": len([i for i in incidents if i.verification_status == "pending"]),
        "unassignedIncidents": len([i for i in incidents if not i.assigned_volunteer_id]),
        "totalAffectedPeople": sum(max(0, int(i.affected_people or 0)) for i in incidents),
        "availableVolunteers": len([v for v in volunteers if v.availability == "available"]),
        "totalVolunteers": len(volunteers),
        "openResourceRequests": len(open_requests),
        "supplyHubsCount": len(scoped_hubs),
        "deficitHubsCount": len(deficit_hubs),
    }

    analysis_summary = (
        f"Database analysis across {scope_label}: {totals['openIncidents']} active incident(s) "
        f"affecting {totals['totalAffectedPeople']} citizen(s), {totals['availableVolunteers']}/{totals['totalVolunteers']} "
        f"available volunteer(s), and {totals['supplyHubsCount']} scoped supply hub(s) ({totals['deficitHubsCount']} below nominal)."
    )

    plan = _build_deterministic_plan(
        scope_label,
        ranked_incidents,
        stock_recs,
        volunteer_matches,
        deficit_hubs,
        severe_gaps,
        unavailable_notes,
    )

    provider_name = "deterministic_engine"
    provider = get_gemini_provider()
    if provider and (ranked_incidents or stock_recs or volunteer_matches):
        prompt_context = {
            "scope": scope_label,
            "totals": totals,
            "topIncidents": [
                {
                    "ref": r["referenceCode"],
                    "title": r["title"],
                    "severity": r["severity"],
                    "affectedPeople": r["affectedPeople"],
                    "priorityScore": r["priorityScore"],
                }
                for r in ranked_incidents[:6]
            ],
            "topMatches": [
                {
                    "ref": m["referenceCode"],
                    "volunteer": m["callSign"],
                    "score": m["matchScorePercent"],
                    "eta": m["estimatedEtaMinutes"],
                }
                for m in volunteer_matches[:4]
            ],
            "topStockRecommendations": [
                {
                    "hub": s["hubName"],
                    "sku": s["sku"],
                    "qty": s["recommendedQuantity"],
                    "target": s["targetDistrict"],
                }
                for s in stock_recs[:4]
            ],
        }
        prompt = (
            "You are the LIFEGRID AI Emergency Response Copilot for Indian SEOC administrators. "
            "Using ONLY the verified database telemetry below, write a concise command summary and rationale "
            "without inventing any numbers or claiming automatic dispatch. "
            "Return ONLY valid JSON with keys: analysisSummary (string), planHeadline (string), planRationale (string).\n"
            f"Telemetry: {prompt_context}"
        )
        try:
            raw = provider.generate_json(prompt)
            if raw.get("analysisSummary") and raw.get("planHeadline") and raw.get("planRationale"):
                analysis_summary = str(raw["analysisSummary"]).strip()
                plan["headline"] = str(raw["planHeadline"]).strip()
                plan["rationale"] = str(raw["planRationale"]).strip()
                provider_name = "gemini"
        except (AiProviderError, TypeError, ValueError) as exc:
            log_provider_fallback("analyze_command_centre", exc)

    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "scope": {
            "district": scope_label,
            "incidentId": incident_id_filter,
        },
        "provider": provider_name,
        "advisoryOnly": True,
        "requiresHumanApproval": True,
        "emergencyAnalysis": {
            "summary": analysis_summary,
            "totals": totals,
            "rankedIncidents": ranked_incidents,
            "unavailableData": unavailable_notes,
        },
        "stockRecommendations": stock_recs,
        "volunteerMatches": volunteer_matches,
        "responsePlan": plan,
    }


def _compute_projected_readiness(items_state: list[dict[str, Any]]) -> str:
    if not items_state:
        return "nominal"
    if any(i["projectedQty"] < i["minimumThreshold"] * 0.6 for i in items_state):
        return "critical_deficit"
    if any(i["projectedQty"] < i["minimumThreshold"] for i in items_state):
        return "low_stock"
    return "nominal"


def simulate_resource_scenarios(payload: dict, current_user=None) -> dict[str, Any]:
    """Compare proposed resource allocation scenarios in-memory without mutating DB inventory."""
    _require_admin_actor(current_user)
    if not isinstance(payload, dict):
        raise ApiError("Request body must be JSON.", 400, "invalid_payload")

    district_filter = _normalize_district_filter(payload.get("district"))
    raw_scenarios = payload.get("scenarios")
    if not isinstance(raw_scenarios, list) or not raw_scenarios:
        raise ApiError("scenarios must be a non-empty list.", 400, "validation_error")
    if len(raw_scenarios) > MAX_SIMULATION_SCENARIOS:
        raise ApiError(
            f"At most {MAX_SIMULATION_SCENARIOS} scenarios can be compared at once.",
            400,
            "validation_error",
        )

    hubs = SupplyHub.query.order_by(SupplyHub.name.asc()).all()
    hubs_by_id = {h.id: h for h in hubs}

    inc_query = Incident.query.filter(Incident.status != "resolved")
    if district_filter:
        inc_query = inc_query.filter(Incident.district == district_filter)
    open_incidents = inc_query.all()
    affected_pop = sum(max(0, int(inc.affected_people or 0)) for inc in open_incidents)

    scenario_results: list[dict[str, Any]] = []

    for idx, raw_scen in enumerate(raw_scenarios):
        if not isinstance(raw_scen, dict):
            raise ApiError("Each scenario must be a JSON object.", 400, "validation_error")

        scen_id = str(raw_scen.get("id") or f"scenario-{idx + 1}").strip()
        scen_name = str(raw_scen.get("name") or f"Scenario {idx + 1}").strip()
        raw_allocs = raw_scen.get("allocations")
        if not isinstance(raw_allocs, list):
            raise ApiError(f"Scenario '{scen_name}' allocations must be a list.", 400, "validation_error")
        if len(raw_allocs) > MAX_SIMULATION_ALLOCATIONS:
            raise ApiError(
                f"Scenario '{scen_name}' exceeds max {MAX_SIMULATION_ALLOCATIONS} allocation lines.",
                400,
                "validation_error",
            )

        # Build deep in-memory copy of hub stock for this scenario
        stock_map: dict[tuple[str, str], int] = {}
        item_meta: dict[tuple[str, str], dict[str, Any]] = {}
        for hub in hubs:
            for item in hub.items:
                key = (hub.id, item.sku)
                stock_map[key] = max(0, int(item.quantity_available or 0))
                item_meta[key] = {
                    "hubId": hub.id,
                    "hubName": hub.name,
                    "sku": item.sku,
                    "itemName": item.name,
                    "category": item.category or "other",
                    "unit": item.unit,
                    "currentQty": max(0, int(item.quantity_available or 0)),
                    "minimumThreshold": max(0, int(item.minimum_threshold or 0)),
                }

        allocated_by_key: dict[tuple[str, str], int] = {}
        shortfalls: list[str] = []
        warnings: list[str] = []
        touched_hub_ids: set[str] = set()
        total_units = 0
        estimated_served = 0.0

        for line in raw_allocs:
            if not isinstance(line, dict):
                raise ApiError("Each allocation line must be an object.", 400, "validation_error")
            hub_id = (line.get("hubId") or "").strip()
            sku = (line.get("sku") or "").strip().upper()
            target_district = (line.get("targetDistrict") or district_filter or "").strip()
            try:
                qty = int(line.get("quantity", 0))
            except (TypeError, ValueError):
                raise ApiError("Allocation quantity must be an integer.", 400, "validation_error")

            if not hub_id or not sku or qty <= 0 or not target_district:
                raise ApiError(
                    "Each simulation allocation requires hubId, sku, targetDistrict, and positive quantity.",
                    400,
                    "validation_error",
                )

            hub = hubs_by_id.get(hub_id)
            if not hub:
                raise ApiError(f"Referenced supply hub '{hub_id}' not found.", 404, "not_found")
            key = (hub_id, sku)
            if key not in stock_map:
                raise ApiError(f"SKU '{sku}' not found in supply hub '{hub.name}'.", 404, "not_found")

            touched_hub_ids.add(hub_id)
            allocated_by_key[key] = allocated_by_key.get(key, 0) + qty
            total_units += qty
            cat = item_meta[key]["category"]
            estimated_served += qty * PEOPLE_PER_UNIT_BY_CATEGORY.get(cat, 1.0)

        hubs_impacted: list[dict[str, Any]] = []
        for hub_id in sorted(touched_hub_ids):
            hub = hubs_by_id[hub_id]
            hub_item_rows: list[dict[str, Any]] = []
            for item in hub.items:
                key = (hub.id, item.sku)
                current_qty = stock_map[key]
                alloc_qty = allocated_by_key.get(key, 0)
                projected_qty = current_qty - alloc_qty
                shortfall_qty = max(0, -projected_qty)
                if shortfall_qty > 0:
                    shortfalls.append(
                        f"{hub.name} ({item.sku}): requested {alloc_qty} {item.unit}, only {current_qty} available (shortfall {shortfall_qty})."
                    )
                elif alloc_qty > 0 and projected_qty < item.minimum_threshold:
                    warnings.append(
                        f"{hub.name} ({item.sku}): post-allocation stock ({projected_qty}) drops below minimum threshold ({item.minimum_threshold})."
                    )
                hub_item_rows.append(
                    {
                        "sku": item.sku,
                        "itemName": item.name,
                        "unit": item.unit,
                        "currentQty": current_qty,
                        "allocatedQty": alloc_qty,
                        "projectedQty": max(0, projected_qty),
                        "minimumThreshold": item.minimum_threshold,
                        "shortfallQty": shortfall_qty,
                    }
                )
            projected_status = _compute_projected_readiness(hub_item_rows)
            hubs_impacted.append(
                {
                    "hubId": hub.id,
                    "hubName": hub.name,
                    "hubDistrict": hub.district,
                    "beforeStatus": hub.readiness_status,
                    "projectedStatus": projected_status,
                    "items": [row for row in hub_item_rows if row["allocatedQty"] > 0],
                }
            )

        feasible = len(shortfalls) == 0
        est_people = int(round(estimated_served))
        coverage_pct = (
            min(100, int(round((est_people / affected_pop) * 100)))
            if affected_pop > 0
            else None
        )

        reasons = [
            f"Simulates allocating {total_units} total unit(s) across {len(hubs_impacted)} depot(s) with zero database writes.",
            f"Estimated reach: ~{est_people} citizen(s)"
            + (
                f" (~{coverage_pct}% of {affected_pop} affected in scope)."
                if coverage_pct is not None
                else " (coverage % unavailable because 0 active affected citizens are recorded in scope)."
            ),
        ]
        if feasible:
            reasons.append("All proposed allocations remain within verified current depot stock.")
        else:
            reasons.append(f"Scenario exceeds available depot inventory ({len(shortfalls)} shortfall(s)).")
        if warnings:
            reasons.append(f"{len(warnings)} depot item(s) would dip below minimum reserve threshold.")

        scenario_results.append(
            {
                "id": scen_id,
                "name": scen_name,
                "feasible": feasible,
                "totalUnitsAllocated": total_units,
                "estimatedPeopleServed": est_people,
                "affectedPopulationInScope": affected_pop,
                "estimatedCoveragePercent": coverage_pct,
                "hubsImpacted": hubs_impacted,
                "shortfalls": shortfalls,
                "warnings": warnings,
                "reasons": reasons,
            }
        )

    feasible_scenarios = [s for s in scenario_results if s["feasible"]]
    recommended = (
        max(
            feasible_scenarios,
            key=lambda s: (
                s["estimatedPeopleServed"],
                -len(s["warnings"]),
                -s["totalUnitsAllocated"],
            ),
        )
        if feasible_scenarios
        else None
    )

    comparison_reasons: list[str] = []
    if recommended:
        comparison_reasons.append(
            f"'{recommended['name']}' is feasible within real depot stock and reaches ~{recommended['estimatedPeopleServed']} citizen(s) with {len(recommended['warnings'])} reserve-threshold warning(s)."
        )
    else:
        comparison_reasons.append(
            "No simulated scenario fits completely within current available depot inventory; reduce allocation quantities or split across hubs."
        )

    return {
        "simulatedAt": datetime.now(timezone.utc).isoformat(),
        "mutatedDatabase": False,
        "scopeDistrict": district_filter or "All Active Districts",
        "affectedPopulationInScope": affected_pop,
        "scenarios": scenario_results,
        "comparisonSummary": {
            "recommendedScenarioId": recommended["id"] if recommended else None,
            "recommendedScenarioName": recommended["name"] if recommended else None,
            "reasons": comparison_reasons,
        },
    }
