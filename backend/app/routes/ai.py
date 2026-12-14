
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required

from app.services.ai import (
    analyze_command_centre,
    analyze_incident_image,
    classify_incident,
    compute_smart_matches,
    conversational_copilot,
    find_duplicate_candidates,
    generate_situation_summary,
    predict_resource_demand,
    simulate_resource_scenarios,
    translate_bilingual,
)
from app.utils.authz import get_current_user, require_roles

ai_bp = Blueprint("ai", __name__, url_prefix="/ai")


@ai_bp.post("/classify")
@jwt_required()
def ai_classify():
    get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(classify_incident(payload)), 200


@ai_bp.post("/duplicates")
@jwt_required()
def ai_duplicates():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(find_duplicate_candidates(payload, current_user=current_user)), 200


@ai_bp.post("/situation-summary")
@jwt_required()
def ai_situation_summary():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(generate_situation_summary(payload, current_user=current_user)), 200


@ai_bp.post("/demand-prediction")
@jwt_required()
def ai_demand_prediction():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(predict_resource_demand(payload, current_user=current_user)), 200


@ai_bp.post("/smart-match")
@jwt_required()
def ai_smart_match():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(compute_smart_matches(payload, current_user=current_user)), 200


@ai_bp.post("/translate")
@jwt_required()
def ai_translate():
    get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(translate_bilingual(payload)), 200


@ai_bp.post("/analyze-image")
@jwt_required()
def ai_analyze_image():
    get_current_user()
    file_obj = request.files.get("image")
    image_url = request.form.get("imageUrl")

    if not file_obj and not image_url:
        json_body = request.get_json(silent=True)
        if isinstance(json_body, dict):
            image_url = json_body.get("imageUrl")

    return jsonify(
        analyze_incident_image(
            file_obj=file_obj,
            image_url=image_url,
        )
    ), 200


@ai_bp.post("/chat")
@jwt_required()
def ai_chat():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(
        conversational_copilot(payload, current_user)
    ), 200


@ai_bp.post("/command-centre/analyze")
@require_roles("admin")
def ai_command_centre_analyze():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(analyze_command_centre(payload, current_user=current_user)), 200


@ai_bp.post("/command-centre/simulate")
@require_roles("admin")
def ai_command_centre_simulate():
    current_user = get_current_user()
    payload = request.get_json(silent=True) or {}
    return jsonify(simulate_resource_scenarios(payload, current_user=current_user)), 200
