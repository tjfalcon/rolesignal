import pytest
from fastapi.testclient import TestClient

from api.main import app

JOB = "Responsibilities\n- Build TypeScript applications with React and Node.js for online stores."
BASE = {"job_text": JOB}
DRAFT = {**BASE, "reviewed_facts": ["Built React applications with TypeScript."]}


def test_local_draft_is_versioned_private_and_disposable(monkeypatch: pytest.MonkeyPatch) -> None:
    client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234))
    monkeypatch.delenv("ROLESIGNAL_LOCAL_DRAFTS", raising=False)
    assert client.post("/v1/analyze", json=DRAFT).status_code == 403
    monkeypatch.setenv("ROLESIGNAL_LOCAL_DRAFTS", "1")
    monkeypatch.delenv("VERCEL", raising=False)
    assert TestClient(app).post("/v1/analyze", json=DRAFT).status_code == 403
    active = client.post("/v1/analyze", json=BASE).json()
    draft = client.post("/v1/analyze", json=DRAFT).json()
    assert draft["profile_version"] != active["profile_version"]
    assert draft["evidence"][:-1] == active["evidence"]
    assert draft["evidence"][-1]["visibility"] == "private"
    assert client.get("/v1/analyses/" + draft["analysis_id"]).status_code == 404
    again = client.post("/v1/analyze", json=BASE).json()
    assert again["profile_version"] == active["profile_version"]
    assert again["evidence"] == active["evidence"]
    pinned = {**DRAFT, "profile_version": draft["profile_version"]}
    assert client.post("/v1/analyze", json=pinned).status_code == 200
    assert client.post("/v1/analyze", json={**pinned, "reviewed_facts": []}).status_code == 409
    monkeypatch.setenv("VERCEL", "1")
    assert client.post("/v1/analyze", json=DRAFT).status_code == 403


def test_reviewed_correction_changes_only_the_draft(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ROLESIGNAL_LOCAL_DRAFTS", "1")
    monkeypatch.delenv("VERCEL", raising=False)
    client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234))
    job = {
        "job_text": "Responsibilities\n- Operate Kubernetes clusters for the "
        "enterprise payments team across regions."
    }
    fact = (
        "Job conversation · Atlas\nI operated Kubernetes clusters for the "
        "enterprise payments team across regions."
    )
    before = client.post("/v1/analyze", json=job).json()
    after = client.post("/v1/analyze", json={**job, "reviewed_facts": [fact, fact]}).json()
    assert len(after["evidence"]) == len(before["evidence"]) + 1
    source = after["evidence"][-1]
    assert source["source_locator"] == "Job conversation · Atlas"
    assert source["id"] in after["assessments"][0]["evidence_ids"]
    assert after["decision"]["signal"] != before["decision"]["signal"]
    assert client.post("/v1/analyze", json=job).json()["decision"] == before["decision"]


def test_resume_citation_keeps_source_separate(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ROLESIGNAL_LOCAL_DRAFTS", "1")
    monkeypatch.delenv("VERCEL", raising=False)
    client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234))
    fact = "Résumé · Python.pdf · Page 2, line 3 · Skill use\nBuilt React applications."
    result = client.post("/v1/analyze", json={**BASE, "reviewed_facts": [fact]}).json()
    source = result["evidence"][-1]
    assert source["source_locator"] == fact.split("\n")[0]
    assert source["claim"] == "Built React applications."
    assert "python" not in source["skill_tags"]
    assert "react" in source["skill_tags"]


def test_technology_source_preserves_qualifier(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ROLESIGNAL_LOCAL_DRAFTS", "1")
    monkeypatch.delenv("VERCEL", raising=False)
    client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234))
    fact = (
        "Technology Experience · Row 8 · Atlas\nDocker · Years reported: <1 · "
        "Built Docker images for release pipelines"
    )
    job = {"job_text": "Responsibilities\n- Required: Build Docker images for release pipelines."}
    result = client.post("/v1/analyze", json={**job, "reviewed_facts": [fact]}).json()
    source = result["evidence"][-1]
    assert source["source_locator"] == "Technology Experience · Row 8 · Atlas"
    assert "<1" in source["claim"]
    assert source["id"] in result["decision"]["decisive_reason"]["evidence_ids"]
    duration = client.post(
        "/v1/analyze",
        json={
            "job_text": "Required: 1 year building Docker images for release pipelines.",
            "reviewed_facts": [fact],
        },
    ).json()
    assert duration["assessments"][0]["status"] != "supported"
