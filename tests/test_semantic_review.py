from pathlib import Path

import pytest

from api.analyzer import analyze_job, load_corpus
from api.job_parser import extract_requirements
from api.models import AssessmentStatus, CandidateEvidence, JobSection, RequirementType
from api.semantic import ReviewResult, SemanticReview, validate_review, validate_review_items

JOB = "Responsibilities\nBuild and integrate AI capabilities into products."
EVIDENCE = CandidateEvidence(
    id="ai-example",
    claim="Built an LLM assistant using the OpenAI Responses API.",
    skill_tags=["ai"],
    source="Project code",
    source_locator="Ask Assistant",
)


def review(**changes: object) -> SemanticReview:
    row: dict[str, object] = {
        "text": "Build and integrate AI capabilities into products.",
        "section_id": "section-01",
        "category": "responsibility",
        "importance": "high",
        "requirement_type": "technical",
        "status": "supported",
        "explanation": "The assistant integrates an LLM API into an application.",
        "citations": [{"evidence_id": "ai-example", "quote": "Built an LLM assistant"}],
    }
    row.update(changes)
    return SemanticReview.model_validate({"requirements": [row]})


def test_semantic_paraphrase_is_supported_by_an_exact_source_quote() -> None:
    sections, _ = extract_requirements(JOB)
    requirements, assessments = validate_review(review(), sections, [EVIDENCE])
    assert requirements[0].source_heading == "Responsibilities"
    assert assessments[0].status == AssessmentStatus.SUPPORTED
    assert assessments[0].evidence_ids == ["ai-example"]
    assert assessments[0].citations[0].quote in EVIDENCE.claim


@pytest.mark.parametrize(
    "changes",
    [
        {"text": "Invented requirement that was never in the posting."},
        {"section_id": "not-present"},
        {"citations": [{"evidence_id": "another-profile", "quote": "Built an LLM assistant"}]},
        {"citations": [{"evidence_id": "ai-example", "quote": "Operated medical device systems"}]},
        {"citations": []},
        {"status": "missing"},
    ],
)
def test_source_and_citation_corruption_is_rejected(changes: dict[str, object]) -> None:
    sections, _ = extract_requirements(JOB)
    with pytest.raises(ValueError):
        validate_review(review(**changes), sections, [EVIDENCE])


def test_duplicate_and_empty_reviews_are_rejected() -> None:
    sections, _ = extract_requirements(JOB)
    duplicate = review()
    duplicate.requirements *= 2
    with pytest.raises(ValueError, match="Duplicate"):
        validate_review(duplicate, sections, [EVIDENCE])
    with pytest.raises(ValueError, match="no requirements"):
        validate_review(SemanticReview(requirements=[]), sections, [EVIDENCE])


@pytest.mark.parametrize(
    "kind,text",
    [
        ("company_description", "We build and integrate AI capabilities into products."),
        ("benefits", "Build and integrate AI capabilities into products."),
        ("unknown", "What You'll Be Doing"),
        ("legal", "Equal opportunity employer regardless of race."),
    ],
)
def test_context_and_headings_cannot_be_assessed(kind: str, text: str) -> None:
    section = JobSection.model_validate(
        {
            "id": "section-01",
            "heading": "Context",
            "section_type": kind,
            "source_position": 0,
            "text": text,
        }
    )
    with pytest.raises(ValueError):
        validate_review(review(text=text), [section], [EVIDENCE])


def test_personal_constraints_remain_unknown_even_if_model_asserts_support() -> None:
    text = "A bachelor's degree in computer science is required."
    sections, _ = extract_requirements(text)
    _, assessments = validate_review(review(text=text), sections, [EVIDENCE])
    assert assessments[0].status == AssessmentStatus.UNKNOWN
    assert not assessments[0].citations


def test_exact_interview_headings_and_programming_languages_are_classified() -> None:
    job = (Path(__file__).parent / "fixtures/interview_product_engineer.txt").read_text()
    sections, requirements = extract_requirements(job)
    assert len(sections) == 4
    assert not {"What You'll Be Doing", "Experience & Responsibilities"} & {
        item.text for item in requirements
    }
    language_items = [
        item
        for item in requirements
        if "programming" in item.text.lower() or "JVM language" in item.text
    ]
    assert language_items
    assert all(item.requirement_type != RequirementType.LANGUAGE for item in language_items)


class Reviewer:
    def review(self, sections: list[JobSection], evidence: list[CandidateEvidence]) -> ReviewResult:
        return ReviewResult(
            review=review(
                citations=[
                    {
                        "evidence_id": evidence[0].id,
                        "quote": evidence[0].claim,
                    }
                ]
            ),
            model="gpt-6-luna",
            input_tokens=100,
            output_tokens=50,
            estimated_cost_usd=0.000035,
        )


def test_analyzer_uses_review_and_reports_billed_usage() -> None:
    analysis = analyze_job(JOB, "demo-thomas", reviewer=Reviewer(), ai_requested=True)
    assert analysis.metrics.analysis_method == "ai"
    assert analysis.metrics.input_tokens == 100
    assert analysis.metrics.estimated_cost_usd == 0.000035


def test_invalid_review_falls_back_without_hiding_usage() -> None:
    class InvalidReviewer(Reviewer):
        def review(
            self, sections: list[JobSection], evidence: list[CandidateEvidence]
        ) -> ReviewResult:
            return ReviewResult(review=review(), model="gpt-6-luna", estimated_cost_usd=0.001)

    analysis = analyze_job(JOB, "demo-thomas", reviewer=InvalidReviewer())
    assert analysis.metrics.analysis_method == "rules"
    assert analysis.metrics.estimated_cost_usd == 0.001
    assert "did not complete" in analysis.limitations[1]


def test_timeout_does_not_claim_a_free_successful_review() -> None:
    class TimeoutReviewer(Reviewer):
        def review(
            self, sections: list[JobSection], evidence: list[CandidateEvidence]
        ) -> ReviewResult:
            raise TimeoutError

    analysis = analyze_job(JOB, "demo-thomas", reviewer=TimeoutReviewer())
    assert analysis.metrics.analysis_method == "rules"
    assert analysis.metrics.estimated_cost_usd is None


def test_confirmation_items_do_not_reduce_work_evidence_coverage() -> None:
    analysis = analyze_job(
        "Build TypeScript and React applications.\nThe role is remote in the United States.",
        "demo-thomas",
    )
    assert analysis.metrics.evidence_coverage == 1
    assert not any("remote" in text for text in analysis.ranked_gaps)
    assert load_corpus("demo-thomas")


def test_one_bad_citation_cannot_discard_valid_ai_or_restore_lexical_support() -> None:
    sections, _ = extract_requirements(
        JOB + "\nBuild working knowledge of medical device quality systems."
    )
    good = review().requirements[0]
    bad = review(text="Build working knowledge of medical device quality systems.").requirements[0]
    bad.citations[0].quote = "Invented medical device experience"
    requirements, assessments, warnings = validate_review_items(
        SemanticReview(requirements=[good, bad]),
        sections,
        [EVIDENCE],
    )
    assert len(requirements) == 2
    assert warnings == 1
    assert assessments[0].status == AssessmentStatus.SUPPORTED
    assert assessments[1].status == AssessmentStatus.UNKNOWN
    assert not assessments[1].citations


def test_nonrequirements_and_duplicate_items_are_not_retained_as_gaps() -> None:
    sections, _ = extract_requirements(JOB)
    good = review().requirements[0]
    heading = review(text="What You'll Be Doing").requirements[0]
    requirements, _, warnings = validate_review_items(
        SemanticReview(requirements=[good, good, heading]),
        sections,
        [EVIDENCE],
    )
    assert len(requirements) == 1
    assert warnings == 2
