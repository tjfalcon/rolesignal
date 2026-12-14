from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


class RequirementCategory(StrEnum):
    REQUIRED = "required"
    PREFERRED = "preferred"
    RESPONSIBILITY = "responsibility"
    DOMAIN = "domain"
    COMPENSATION = "compensation"
    LOCATION = "location"


class Importance(StrEnum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class AssessmentStatus(StrEnum):
    SUPPORTED = "supported"
    ADJACENT = "adjacent"
    MISSING = "missing"
    UNKNOWN = "unknown"


class JobSectionType(StrEnum):
    POSTING_METADATA = "posting_metadata"
    COMPANY_DESCRIPTION = "company_description"
    POSITION_SUMMARY = "position_summary"
    RESPONSIBILITIES = "responsibilities"
    QUALIFICATIONS = "qualifications"
    WORK_AUTHORIZATION = "work_authorization"
    LOCATION_AND_SCHEDULE = "location_and_schedule"
    COMPENSATION = "compensation"
    BENEFITS = "benefits"
    LEGAL = "legal"
    UNKNOWN = "unknown"


class RequirementType(StrEnum):
    TECHNICAL = "technical"
    EXPERIENCE = "experience"
    LEADERSHIP = "leadership"
    EDUCATION = "education"
    LANGUAGE = "language"
    WORK_AUTHORIZATION = "work_authorization"
    LOCATION = "location"
    SCHEDULE = "schedule"
    COMPENSATION = "compensation"
    RESPONSIBILITY = "responsibility"
    DOMAIN = "domain"
    GENERAL = "general"


class CandidateEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    claim: str
    skill_tags: list[str]
    source: str
    source_locator: str
    visibility: str = "public"


class ResumeVersionSummary(BaseModel):
    id: str
    version_number: int
    label: str
    status: str
    source_name: str
    evidence_count: int = 0
    created_at: datetime
    activated_at: datetime | None = None


class CandidateProfileDetail(BaseModel):
    id: str
    display_name: str
    headline: str
    visibility: str
    active_resume_version_id: str | None
    versions: list[ResumeVersionSummary]


class ResumeVersionCreate(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    source_name: str = Field(default="Manual entry", min_length=1, max_length=255)
    copy_active_evidence: bool = True


class EvidenceCreate(BaseModel):
    claim: str = Field(min_length=10, max_length=2_000)
    skill_tags: list[str] | None = Field(default=None, max_length=100)
    source: str = Field(default="Manual entry", min_length=1, max_length=255)
    source_locator: str = Field(default="", max_length=500)
    visibility: str = Field(default="public", pattern="^(public|private)$")


class EvidenceUpdate(BaseModel):
    claim: str | None = Field(default=None, min_length=10, max_length=2_000)
    skill_tags: list[str] | None = Field(default=None, max_length=100)
    source: str | None = Field(default=None, min_length=1, max_length=255)
    source_locator: str | None = Field(default=None, max_length=500)
    visibility: str | None = Field(default=None, pattern="^(public|private)$")
    approved: bool | None = None


class ManagedEvidence(CandidateEvidence):
    approved: bool


class ResumeVersionDetail(ResumeVersionSummary):
    profile_id: str
    evidence: list[ManagedEvidence]


class JobSection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    heading: str
    section_type: JobSectionType
    source_position: int = Field(ge=0)
    text: str


class JobRequirement(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    text: str
    category: RequirementCategory
    importance: Importance
    normalized_skills: list[str]
    requirement_type: RequirementType = RequirementType.GENERAL
    section_id: str = "section-01"
    source_heading: str = "Unlabeled posting content"
    source_position: int = Field(default=0, ge=0)


class EvidenceMatch(BaseModel):
    evidence_id: str
    score: float = Field(ge=0, le=1)
    retrieval_method: str


class EvidenceCitation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    evidence_id: str
    quote: str = Field(min_length=8, max_length=2_000)


class RequirementAssessment(BaseModel):
    requirement_id: str
    status: AssessmentStatus
    evidence_ids: list[str]
    explanation: str
    confidence: float = Field(ge=0, le=1)
    matches: list[EvidenceMatch] = Field(default_factory=list)
    citations: list[EvidenceCitation] = Field(default_factory=list)


class AnalysisMetrics(BaseModel):
    mode: str
    latency_ms: int
    estimated_cost_usd: float | None
    evidence_coverage: float = Field(ge=0, le=1)
    analysis_method: str = "rules"
    model: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    validation_warnings: int = 0


class AnalyzeRequest(BaseModel):
    attendance: Literal["unknown", "conditional", "blocked"] = "unknown"
    career_direction: Literal["unspecified", "aligned", "outside"] = "unspecified"
    reviewed_facts: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    ] = Field(default_factory=list, max_length=100)
    profile_version: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    job_text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30_000)
    ]
    candidate_profile_id: str = Field(
        default="demo-thomas", pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=80
    )
    use_ai: bool = False
    model: Literal["gpt-6-luna", "gpt-6.1-terra"] = "gpt-6-luna"


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2_000)


class RefineRequest(AnalyzeRequest):
    requirement_text: str = Field(min_length=8, max_length=2_000)
    messages: list[ChatTurn] = Field(min_length=1, max_length=10)


class RefineResponse(BaseModel):
    action: Literal["assess", "exclude", "clarify"]
    answer: str
    assessment: RequirementAssessment | None
    exclusion_reason: str | None
    evidence: list[CandidateEvidence]
    metrics: AnalysisMetrics


class FitSignal(StrEnum):
    STRONG = "strong_fit"
    PLAUSIBLE = "plausible_fit"
    STRETCH = "stretch"
    POOR = "poor_fit"
    INSUFFICIENT = "insufficient_information"


class Finding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    explanation: str = Field(min_length=1)
    requirement_texts: list[str]
    evidence_ids: list[str]
    context_keys: list[str] = Field(default_factory=list)


class FitDecision(BaseModel):
    """Source-backed whole-job assessment.

    Exact requirement quotes and evidence IDs make reason selection inspectable.
    Free-text explanation quality still needs human review.
    """

    model_config = ConfigDict(extra="forbid")
    signal: FitSignal
    decisive_reason: Finding
    top_gap: Finding | None
    unknowns: list[str]
    needs_review: bool
    what_would_change: str = Field(min_length=1)

    @model_validator(mode="after")
    def require_attention_for_unknowns(self) -> Self:
        if self.needs_review != bool(self.unknowns):
            raise ValueError("needs_review must reflect unresolved unknowns, independently of fit")
        return self


class FitAnalysis(BaseModel):
    decision: FitDecision
    profile_version: str
    analysis_id: str
    sections: list[JobSection]
    requirements: list[JobRequirement]
    assessments: list[RequirementAssessment]
    primary_strengths: list[str]
    ranked_gaps: list[str]
    interview_prompts: list[str]
    limitations: list[str]
    evidence: list[CandidateEvidence]
    metrics: AnalysisMetrics


class HealthResponse(BaseModel):
    status: str
    mode: str
    database: str
    model_provider: str


class JobQuestion(BaseModel):
    signal: FitSignal | None = None
    focus: str = Field(default="", max_length=2000)
    prior_answer: str = Field(default="", max_length=3000)
    related_evidence: list[Annotated[str, StringConstraints(max_length=1000)]] = Field(
        default_factory=list, max_length=3
    )
    questions: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]
    ] = Field(min_length=1, max_length=5)
    requirements: list[Annotated[str, StringConstraints(max_length=2000)]] = Field(max_length=30)


class JobTopic(BaseModel):
    follow_up: str | None = None
    response_kind: Literal["question", "experience", "gap_confirmed", "training"] = "question"
    topic: Literal["summary", "fit", "gap", "constraints", "evidence"]
    requirement_index: int | None
