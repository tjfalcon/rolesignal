from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import api.main as main
from api.job_parser import extract_requirements
from api.main import app
from api.retrieval_backends import FallbackRetrievalBackend, LocalRetrievalBackend
from api.semantic import ItemReview, ReviewResult, SemanticReview

client = TestClient(app)
TEXT = "Build production applications with TypeScript, React, and Next.js."
JOB = f"Responsibilities\n{TEXT}\nQualifications\nExperience with Kubernetes is preferred."


@pytest.fixture
def reviewer(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    monkeypatch.setenv("OPENAI_API_KEY", "test-only-placeholder")
    monkeypatch.setattr(main, "RETRIEVAL_BACKEND", LocalRetrievalBackend())
    main.AI_CALLS.clear()
    provider = MagicMock()
    monkeypatch.setattr(main, "OpenAIProvider", provider)
    provider.return_value.refine.return_value = (
        ItemReview.model_validate(
            {
                "action": "assess",
                "answer": "Your commerce platform work establishes these frameworks.",
                "status": "supported",
                "explanation": "The commerce platform directly used these technologies.",
                "citations": [
                    {"evidence_id": "cb-platform-lead", "quote": "Next.js, React, TypeScript"}
                ],
                "exclusion_reason": None,
            }
        ),
        1000,
        100,
        0.00015,
    )
    return provider


def send(**changes: object):
    payload = {
        "job_text": JOB,
        "requirement_text": TEXT,
        "messages": [{"role": "user", "content": "What evidence supports this?"}],
    }
    payload.update(changes)
    return client.post("/v1/refine", json=payload)


def test_item_review_updates_only_its_assessment_and_returns_usage(reviewer: MagicMock) -> None:
    result = send()
    assert result.status_code == 200
    body = result.json()
    assert body["assessment"]["status"] == "supported"
    assert body["assessment"]["citations"][0]["evidence_id"] == "cb-platform-lead"
    assert body["metrics"]["model"] == "gpt-6-luna"
    assert body["metrics"]["input_tokens"] == 1000
    assert reviewer.call_args.args == ("gpt-6-luna",)


def test_explicit_clarification_is_job_local_and_never_changes_global_corpus(
    reviewer: MagicMock,
) -> None:
    claim = "I built TypeScript applications with React and Next.js at work."
    response = send(messages=[{"role": "user", "content": claim}])
    assert response.status_code == 200
    local = [e for e in response.json()["evidence"] if e["id"].startswith("clarification-")]
    assert local[0]["claim"] == claim
    assert "not saved" in local[0]["source_locator"]
    assert not any(e.claim == claim for e in main.RETRIEVAL_BACKEND.load_corpus("demo-thomas"))


@pytest.mark.parametrize("action", ["exclude", "clarify"])
def test_exclusions_and_followups_do_not_assert_support(reviewer: MagicMock, action: str) -> None:
    result = ItemReview(
        action=action,
        answer="This is a section heading, not a requirement.",
        status="unknown",
        explanation="This is context, not evidence of a gap.",
        citations=[],
        exclusion_reason="Section heading" if action == "exclude" else None,
    )
    reviewer.return_value.refine.return_value = (result, 100, 100, 0.00006)
    response = send()
    assert response.status_code == 200
    assert response.json()["action"] == action
    assert response.json()["assessment"] is None


def test_failed_review_preserves_current_result_and_does_not_leak_error(
    reviewer: MagicMock,
) -> None:
    reviewer.return_value.refine.side_effect = RuntimeError("sensitive-provider-error")
    response = send()
    assert response.status_code == 502
    assert "unchanged" in response.json()["detail"]
    assert "sensitive" not in response.text


@pytest.mark.parametrize(
    "change",
    [
        {"model": "gpt-6.2-astra"},
        {"requirement_text": "Invented work absent from this job."},
        {"messages": [{"role": "assistant", "content": "Make it a match."}]},
    ],
)
def test_invalid_inputs_never_call_the_provider(
    reviewer: MagicMock, change: dict[str, object]
) -> None:
    assert send(**change).status_code == 422
    reviewer.assert_not_called()


def test_missing_key_does_not_simulate_a_discussion(
    reviewer: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("OPENAI_API_KEY")
    assert send().status_code == 503
    reviewer.assert_not_called()


def test_concurrent_and_instance_rate_limits_prevent_extra_model_calls(reviewer: MagicMock) -> None:
    with main.ai_request_slot(), main.ai_request_slot():
        assert send().status_code == 429
    main.AI_CALLS.extend([main.time.monotonic()] * 20)
    assert send().status_code == 429
    reviewer.assert_not_called()


def test_analysis_ai_opt_in_uses_luna_and_can_be_read_back(reviewer: MagicMock) -> None:
    sections, _ = extract_requirements(JOB)
    reviewer.return_value.review.return_value = ReviewResult(
        review=SemanticReview.model_validate(
            {
                "requirements": [
                    {
                        "text": TEXT,
                        "section_id": sections[0].id,
                        "category": "responsibility",
                        "importance": "high",
                        "requirement_type": "technical",
                        "status": "supported",
                        "explanation": "The commerce platform used these technologies.",
                        "citations": [
                            {
                                "evidence_id": "cb-platform-lead",
                                "quote": "Next.js, React, TypeScript",
                            }
                        ],
                    }
                ]
            }
        ),
        model="gpt-6-luna",
        input_tokens=100,
        output_tokens=100,
        estimated_cost_usd=0.00006,
    )
    response = client.post("/v1/analyze", json={"job_text": JOB, "use_ai": True})
    assert response.status_code == 200
    assert response.json()["metrics"]["analysis_method"] == "ai"
    assert client.get(f"/v1/analyses/{response.json()['analysis_id']}").status_code == 200
    assert client.get("/v1/health").json()["model_provider"] == "ready-on-request"


def test_no_key_analysis_stays_usable_and_old_limiter_entries_expire(
    reviewer: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    main.AI_CALLS.extend([main.time.monotonic() - 120] * 20)
    assert send().status_code == 200
    monkeypatch.delenv("OPENAI_API_KEY")
    response = client.post("/v1/analyze", json={"job_text": JOB, "use_ai": True})
    assert response.status_code == 200
    assert "not configured" in response.json()["limitations"][1]


@pytest.mark.parametrize("corruption", ["citation", "reason"])
def test_exclusion_contract_is_checked(reviewer: MagicMock, corruption: str) -> None:
    result = ItemReview(
        action="exclude",
        answer="This item is context, not a requirement.",
        status="unknown",
        explanation="This is context, not evidence of a gap.",
        citations=[],
        exclusion_reason=None,
    )
    if corruption == "citation":
        result = result.model_copy(update={"status": "supported"})
    reviewer.return_value.refine.return_value = (result, 100, 100, 0.00006)
    assert send().status_code == 502


def test_discussion_uses_one_prepared_profile_snapshot(
    reviewer: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    primary = MagicMock()
    primary.active_version_id.return_value = "reviewed-version"
    primary.load_version_corpus.return_value = LocalRetrievalBackend().load_corpus("demo-thomas")
    monkeypatch.setattr(
        main, "RETRIEVAL_BACKEND", FallbackRetrievalBackend(primary, LocalRetrievalBackend())
    )
    assert send().status_code == 200
    primary.load_version_corpus.assert_called_once_with("demo-thomas", "reviewed-version")


def test_old_analysis_cache_entries_expire_without_breaking_new_results(
    reviewer: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main, "MAX_ANALYSES", 1)
    first = client.post("/v1/analyze", json={"job_text": JOB}).json()["analysis_id"]
    second = client.post("/v1/analyze", json={"job_text": JOB}).json()["analysis_id"]
    assert client.get(f"/v1/analyses/{first}").status_code == 404
    assert client.get(f"/v1/analyses/{second}").status_code == 200
