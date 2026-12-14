from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from api.job_parser import extract_requirements
from api.models import ChatTurn
from api.providers import MAX_REQUEST_COST_USD, MODEL_PRICES, OpenAIProvider
from api.semantic import SemanticReview


@pytest.fixture
def sdk(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    monkeypatch.setenv("OPENAI_API_KEY", "test-only-placeholder")
    client = MagicMock()
    monkeypatch.setattr("api.providers.OpenAI", client)
    client.return_value.responses.parse.return_value = SimpleNamespace(
        output_parsed=SemanticReview(requirements=[]),
        usage=SimpleNamespace(input_tokens=1000, output_tokens=500),
    )
    return client


@pytest.mark.parametrize("model", ["gpt-6-luna", "gpt-6.1-terra"])
def test_both_allowed_models_use_bounded_structured_responses(sdk: MagicMock, model: str) -> None:
    provider = OpenAIProvider(model)
    result = provider.review(extract_requirements("Build APIs with TypeScript.")[0], [])
    args = sdk.return_value.responses.parse.call_args.kwargs
    assert args["model"] == model
    assert args["store"] is False
    assert args["service_tier"] == "default"
    assert args["text_format"] is SemanticReview
    assert 1500 <= args["max_output_tokens"] <= 6500
    assert result.input_tokens == 1000
    input_price, output_price = MODEL_PRICES[model]
    assert result.estimated_cost_usd == (1000 * input_price + 500 * output_price) / 1_000_000
    assert sdk.call_args.kwargs["max_retries"] == 0
    assert sdk.call_args.kwargs["timeout"] == 40


@pytest.mark.parametrize("model", ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-5-mini", "custom"])
def test_heavy_or_unapproved_models_are_rejected_before_client_creation(
    sdk: MagicMock,
    model: str,
) -> None:
    with pytest.raises(ValueError, match="only"):
        OpenAIProvider(model)
    sdk.assert_not_called()


def test_default_is_luna_and_environment_cannot_bypass_allowlist(
    sdk: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("OPENAI_MODEL", raising=False)
    assert OpenAIProvider().model == "gpt-6-luna"
    monkeypatch.setenv("OPENAI_MODEL", "gpt-6.2-astra")
    with pytest.raises(ValueError):
        OpenAIProvider()


def test_input_budget_rejects_before_any_network_call(sdk: MagicMock) -> None:
    provider = OpenAIProvider()
    with pytest.raises(ValueError, match="size"):
        provider._structured({"text": "x" * 56_000}, "Review", SemanticReview)
    sdk.return_value.responses.parse.assert_not_called()


def test_cost_budget_reduces_output_or_rejects(sdk: MagicMock) -> None:
    provider = OpenAIProvider("gpt-6.1-terra")
    with pytest.raises(ValueError, match="budget"):
        provider._structured({"text": "x" * 50_000}, "Review", SemanticReview)
    provider._structured({"text": "x" * 20_000}, "Review", SemanticReview)
    ceiling = sdk.return_value.responses.parse.call_args.kwargs["max_output_tokens"]
    assert 1500 <= ceiling < 6500
    assert (20_000 + ceiling * 5) / 1_000_000 < MAX_REQUEST_COST_USD


def test_refusal_and_missing_usage_are_visible(sdk: MagicMock) -> None:
    provider = OpenAIProvider()
    sdk.return_value.responses.parse.return_value.output_parsed = None
    with pytest.raises(ValueError, match="complete"):
        provider.review([], [])
    sdk.return_value.responses.parse.return_value = SimpleNamespace(
        output_parsed=SemanticReview(requirements=[]),
        usage=None,
    )
    assert provider.review([], []).estimated_cost_usd is None


def test_item_discussion_uses_the_same_bounded_model_path(sdk: MagicMock) -> None:
    provider = OpenAIProvider()
    provider.refine(
        "Build APIs with TypeScript.",
        "Build APIs with TypeScript.",
        [],
        [ChatTurn(role="user", content="Why is this missing?")],
    )
    args = sdk.return_value.responses.parse.call_args.kwargs
    assert args["max_output_tokens"] <= 2000
    assert "weaken" not in args["input"]
    assert "up OR down" in args["instructions"]


def test_job_topic_bounds_and_fallback(sdk: MagicMock, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient

    from api.main import app
    from api.models import JobTopic

    client = TestClient(app)
    data = {
        "questions": ["What is my gap?", "What evidence supports that?"],
        "requirements": ["Build dashboards"],
    }
    response = sdk.return_value.responses.parse.return_value
    response.output_parsed = JobTopic(topic="evidence", requirement_index=90)
    reply = client.post("/v1/job-topic", json=data).json()
    assert reply["route"]["topic"] == "evidence"
    assert reply["route"]["requirement_index"] is None
    response.output_parsed = JobTopic(
        topic="gap",
        requirement_index=0,
        response_kind="gap_confirmed",
        follow_up="Would you consider a training project?",
    )
    answer = client.post(
        "/v1/job-topic",
        json={**data, "focus": "Build dashboards", "questions": ["No, I have not done that."]},
    ).json()
    assert answer["route"]["follow_up"] == "Would you consider a training project?"
    assert "Build dashboards" in sdk.return_value.responses.parse.call_args.kwargs["input"]
    response.output_parsed.follow_up = "You have ten years of experience."
    assert client.post("/v1/job-topic", json=data).json()["route"]["follow_up"] is None
    assert reply["model"] == "gpt-6-luna"
    assert reply["estimated_cost_usd"] > 0
    sdk.return_value.responses.parse.side_effect = RuntimeError("offline")
    assert client.post("/v1/job-topic", json=data).json()["route"] is None
    monkeypatch.delenv("OPENAI_API_KEY")
    assert client.post("/v1/job-topic", json=data).json()["route"] is None
    assert client.post("/v1/job-topic", json={**data, "questions": [" "]}).status_code == 422
