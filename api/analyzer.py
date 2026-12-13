import json
import logging
import re
import time
import uuid
from pathlib import Path

from api.job_parser import extract_requirements as parse_job_requirements
from api.models import (
    AnalysisMetrics,
    AssessmentStatus,
    CandidateEvidence,
    FitAnalysis,
    JobRequirement,
    RequirementAssessment,
    RequirementType,
)
from api.retrieval import RankedEvidence, lexical_score, to_match
from api.retrieval_backends import (
    FallbackRetrievalBackend,
    LocalRetrievalBackend,
    RetrievalBackend,
)
from api.semantic import ReviewResult, SemanticReviewer, validate_review_items
from api.synthesis import synthesize
from api.workspace import fingerprint

DATA_DIR = Path(__file__).parent / "data"
logger = logging.getLogger("rolesignal.analysis")


def load_fixture_corpus(profile_id: str) -> list[CandidateEvidence]:
    filename = {"demo-thomas": "demo_thomas.json", "synthetic": "synthetic.json"}.get(profile_id)
    if filename is None:
        return []
    raw = json.loads((DATA_DIR / filename).read_text())
    return [CandidateEvidence.model_validate(item) for item in raw]


def load_corpus(profile_id: str) -> list[CandidateEvidence]:
    """Compatibility helper for tests and offline evaluation."""
    return load_fixture_corpus(profile_id)


def extract_requirements(job_text: str) -> list[JobRequirement]:
    return parse_job_requirements(job_text)[1]


def assess(
    requirement: JobRequirement,
    corpus: list[CandidateEvidence],
    backend: RetrievalBackend,
    profile_id: str,
) -> RequirementAssessment:
    if requirement.requirement_type in {
        RequirementType.COMPENSATION,
        RequirementType.EDUCATION,
        RequirementType.LANGUAGE,
        RequirementType.LOCATION,
        RequirementType.SCHEDULE,
        RequirementType.WORK_AUTHORIZATION,
    }:
        return RequirementAssessment(
            requirement_id=requirement.id,
            status=AssessmentStatus.UNKNOWN,
            evidence_ids=[],
            explanation=(
                "This constraint requires current candidate confirmation; "
                "it is not inferred from technical evidence."
            ),
            confidence=0.95,
        )
    ranked = backend.search(requirement.text, profile_id)
    direct = [item for item in ranked if lexical_score(requirement.text, item.evidence) >= 0.24]
    requirement_skills = set(requirement.normalized_skills)
    direct_skill_matches = [
        item for item in ranked if requirement_skills & set(item.evidence.skill_tags)
    ]
    if ranked and requirement_skills and not direct_skill_matches:
        # A short top-k list can miss relevant tagged evidence. A tag alone can
        # establish a connection, never the duration or the requested scope.
        direct_skill_matches = [
            RankedEvidence(item, lexical_score(requirement.text, item), "pinned-skill-overlap")
            for item in corpus
            if requirement_skills.intersection(item.skill_tags)
        ]
        direct_skill_matches.sort(key=lambda match: (-match.score, match.evidence.id))
    supported = (
        [item for item in direct if requirement_skills <= set(item.evidence.skill_tags)]
        if requirement_skills
        else []
    )
    if supported:
        selected = supported[:2]
        status = AssessmentStatus.SUPPORTED
        explanation = (
            "Direct evidence supports this requirement. "
            "Review the cited source before using the claim."
        )
        confidence = 0.88
    elif direct_skill_matches:
        selected = direct_skill_matches[:2]
        status = AssessmentStatus.ADJACENT
        explanation = (
            "Related evidence exists, but it does not prove the complete requirement. "
            "Present it as transferable experience."
        )
        confidence = 0.72
    else:
        selected = []
        status = AssessmentStatus.MISSING
        explanation = (
            "No sufficient evidence was found. Do not convert this gap into a resume claim."
        )
        confidence = 0.9
    return RequirementAssessment(
        requirement_id=requirement.id,
        status=status,
        evidence_ids=[item.evidence.id for item in selected],
        explanation=explanation,
        confidence=confidence,
        matches=[to_match(item) for item in selected],
    )


def analyze_job(
    job_text: str,
    profile_id: str,
    mode: str | None = None,
    backend: RetrievalBackend | None = None,
    reviewer: SemanticReviewer | None = None,
    ai_requested: bool = False,
    attendance: str = "unknown",
    career_direction: str = "unspecified",
) -> FitAnalysis:
    started = time.perf_counter()
    active_backend = backend or LocalRetrievalBackend()
    if isinstance(active_backend, FallbackRetrievalBackend):
        active_backend = active_backend.prepare(profile_id)
    corpus = active_backend.load_corpus(profile_id)
    sections, requirements = parse_job_requirements(job_text)
    incomplete = len(job_text.strip()) < 80 and not any(
        r.normalized_skills
        or re.search(
            r"\b(build|develop|manage|operate|design|own|maintain|lead|create|deliver|implement|require[ds])\b",
            r.text,
            re.I,
        )
        for r in requirements
    )
    if incomplete:
        requirements = []
    assessments = [
        assess(requirement, corpus, active_backend, profile_id) for requirement in requirements
    ]
    review_result: ReviewResult | None = None
    ai_completed = False
    validation_warnings = 0
    review_note = "Rules-based review uses lexical retrieval, not semantic model reasoning."
    if incomplete:
        review_note = (
            "Add the main duties and essential qualifications for a more useful assessment."
        )
    elif reviewer is not None:
        try:
            review_result = reviewer.review(sections, corpus)
            requirements, assessments, validation_warnings = validate_review_items(
                review_result.review,
                sections,
                corpus,
            )
            ai_completed = True
            review_note = (
                "AI reviewed meaning against this evidence snapshot; citations are source-checked. "
                "An exact quote does not by itself guarantee that the interpretation is correct."
            )
            if validation_warnings:
                review_note = (
                    f"AI completed with {validation_warnings} source-check issue(s). "
                    "Unverified support is marked for confirmation; discuss the item to resolve it."
                )
        except Exception as error:
            logger.warning("AI review fell back to rules: %s", type(error).__name__)
            review_note = (
                "AI review did not complete or failed source validation. "
                "Showing the rules-based fallback; discuss an item or retry AI review."
            )
    elif ai_requested:
        review_note = "AI is not configured. Showing the rules-based fallback."
    decision = synthesize(requirements, assessments, sections, corpus, career_direction, attendance)
    requirement_by_id = {item.id: item for item in requirements}
    strengths = [
        requirement_by_id[item.requirement_id].text
        for item in assessments
        if item.status == AssessmentStatus.SUPPORTED
    ][:4]
    gaps = [
        requirement_by_id[item.requirement_id].text
        for item in assessments
        if item.status == AssessmentStatus.MISSING
    ][:5]
    prompts = [
        "What is your strongest concrete example for: "
        f"{requirement_by_id[item.requirement_id].text}?"
        for item in assessments
        if item.status in {AssessmentStatus.SUPPORTED, AssessmentStatus.ADJACENT}
    ][:4]
    covered = sum(
        item.status in {AssessmentStatus.SUPPORTED, AssessmentStatus.ADJACENT}
        for item in assessments
    )
    assessed_count = sum(item.status != AssessmentStatus.UNKNOWN for item in assessments)
    latency = round((time.perf_counter() - started) * 1000)
    return FitAnalysis(
        analysis_id=str(uuid.uuid4()),
        decision=decision,
        profile_version=fingerprint(corpus),
        sections=sections,
        requirements=requirements,
        assessments=assessments,
        primary_strengths=strengths,
        ranked_gaps=gaps,
        interview_prompts=prompts,
        limitations=[
            "This is an evidence comparison, not a hiring prediction.",
            review_note,
            "Evidence coverage is not a job-match score. Items needing confirmation are excluded.",
            "Compensation, location, work authorization, and current preferences "
            "require human confirmation.",
        ],
        evidence=corpus,
        metrics=AnalysisMetrics(
            mode=mode or active_backend.mode,
            latency_ms=latency,
            estimated_cost_usd=(
                review_result.estimated_cost_usd
                if review_result
                else (None if reviewer is not None else 0)
            ),
            evidence_coverage=round(covered / assessed_count, 3) if assessed_count else 0,
            analysis_method="ai" if ai_completed else "rules",
            model=review_result.model if review_result else None,
            input_tokens=review_result.input_tokens if review_result else 0,
            output_tokens=review_result.output_tokens if review_result else 0,
            validation_warnings=validation_warnings,
        ),
    )
