import hashlib
import logging
import os
import secrets
import time
import uuid
from collections import OrderedDict, deque
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from threading import BoundedSemaphore, Lock
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import Response

from api.analyzer import analyze_job
from api.documents import router as documents_router
from api.job_parser import classify_category, classify_requirement_type, extract_requirements
from api.models import (
    AnalysisMetrics,
    AnalyzeRequest,
    AssessmentStatus,
    CandidateEvidence,
    CandidateProfileDetail,
    EvidenceCreate,
    EvidenceUpdate,
    FitAnalysis,
    HealthResponse,
    Importance,
    JobQuestion,
    ManagedEvidence,
    RefineRequest,
    RefineResponse,
    RequirementAssessment,
    ResumeVersionCreate,
    ResumeVersionDetail,
)
from api.profile_service import (
    ActiveVersionMutationError,
    InvalidActivationError,
    ProfileNotFoundError,
    ProfileService,
    ProfileStoreUnavailableError,
    VersionNotFoundError,
    create_profile_service,
    require_profile_service,
)
from api.providers import OpenAIProvider
from api.retrieval_backends import (
    RetrievalBackend,
    create_retrieval_backend,
)
from api.semantic import ReviewedRequirement, SemanticReview, normalized, validate_review
from api.skills import detect_skills
from api.workspace import resolve_backend

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("rolesignal")
RETRIEVAL_BACKEND: RetrievalBackend = create_retrieval_backend()
PROFILE_SERVICE: ProfileService | None = create_profile_service()
ANALYSES: OrderedDict[str, FitAnalysis] = OrderedDict()
MAX_ANALYSES = 50
AI_SLOTS = BoundedSemaphore(2)
AI_CALLS: deque[float] = deque()
AI_LOCK = Lock()


@contextmanager
def ai_request_slot() -> Iterator[None]:
    with AI_LOCK:
        now = time.monotonic()
        while AI_CALLS and AI_CALLS[0] < now - 60:
            AI_CALLS.popleft()
        if len(AI_CALLS) >= 20:
            raise HTTPException(429, "AI review is busy. Please retry in a minute.")
        if not AI_SLOTS.acquire(blocking=False):
            raise HTTPException(429, "Two AI reviews are already running. Please retry shortly.")
        AI_CALLS.append(now)
    try:
        yield
    finally:
        AI_SLOTS.release()


app = FastAPI(
    title="RoleSignal API",
    description="Evidence-grounded job requirement analysis.",
    version="0.1.0",
)
app.include_router(documents_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:3000,http://localhost:3001,"
            "http://127.0.0.1:3000,http://127.0.0.1:3001",
        ).split(",")
        if origin
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type", "X-Request-ID", "X-Profile-Admin-Token"],
)


@app.middleware("http")
async def request_context(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    request_id = request.headers.get("X-Request-ID", str(uuid.uuid4()))
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    logger.info(
        "request_id=%s method=%s path=%s status=%s latency_ms=%s",
        request_id,
        request.method,
        request.url.path,
        response.status_code,
        round((time.perf_counter() - started) * 1000),
    )
    return response


@app.get("/api/v1/health", response_model=HealthResponse, include_in_schema=False)
@app.get("/v1/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        mode=RETRIEVAL_BACKEND.mode,
        database=RETRIEVAL_BACKEND.database_status(),
        model_provider="ready-on-request" if os.getenv("OPENAI_API_KEY") else "not-configured",
    )


@app.post("/api/v1/analyze", response_model=FitAnalysis, include_in_schema=False)
@app.post("/v1/analyze", response_model=FitAnalysis)
def analyze(payload: AnalyzeRequest, request: Request) -> FitAnalysis:
    backend = resolve_backend(request, payload, RETRIEVAL_BACKEND)
    if payload.use_ai and os.getenv("OPENAI_API_KEY"):
        with ai_request_slot():
            analysis = analyze_job(
                payload.job_text,
                payload.candidate_profile_id,
                backend=backend,
                career_direction=payload.career_direction,
                attendance=payload.attendance,
                reviewer=OpenAIProvider(payload.model),
                ai_requested=True,
            )
    else:
        analysis = analyze_job(
            payload.job_text,
            payload.candidate_profile_id,
            backend=backend,
            career_direction=payload.career_direction,
            attendance=payload.attendance,
            ai_requested=payload.use_ai,
        )
    if payload.reviewed_facts:
        return analysis
    ANALYSES[analysis.analysis_id] = analysis
    while len(ANALYSES) > MAX_ANALYSES:
        ANALYSES.popitem(last=False)
    return analysis


@app.post("/v1/refine", response_model=RefineResponse)
def refine(payload: RefineRequest, request: Request) -> RefineResponse:
    if not os.getenv("OPENAI_API_KEY"):
        raise HTTPException(503, "AI review is not configured.")
    if payload.messages[-1].role != "user":
        raise HTTPException(422, "A discussion must end with your question or clarification.")
    if normalized(payload.requirement_text) not in normalized(payload.job_text):
        raise HTTPException(422, "This item does not resolve to the job posting.")
    backend = resolve_backend(request, payload, RETRIEVAL_BACKEND)
    evidence = backend.load_corpus(payload.candidate_profile_id).copy()
    discussion_id = hashlib.sha256(payload.requirement_text.encode()).hexdigest()[:12]
    evidence += [
        CandidateEvidence(
            id=f"clarification-{discussion_id}-{index}",
            claim=message.content,
            skill_tags=detect_skills(message.content),
            source="Candidate clarification in this discussion",
            source_locator=f"Job-local user message {index}; not saved to the global profile",
        )
        for index, message in enumerate(payload.messages, 1)
        if message.role == "user"
    ]
    started = time.perf_counter()
    with ai_request_slot():
        try:
            result, input_tokens, output_tokens, cost = OpenAIProvider(payload.model).refine(
                payload.job_text,
                payload.requirement_text,
                evidence,
                payload.messages,
            )
            assessment: RequirementAssessment | None = None
            if result.action == "assess":
                sections, _ = extract_requirements(payload.job_text)
                section = next(
                    s
                    for s in sections
                    if normalized(payload.requirement_text) in normalized(s.text)
                )
                kind = classify_requirement_type(
                    payload.requirement_text, detect_skills(payload.requirement_text)
                )
                _, assessments = validate_review(
                    SemanticReview(
                        requirements=[
                            ReviewedRequirement(
                                text=payload.requirement_text,
                                section_id=section.id,
                                category=classify_category(
                                    payload.requirement_text, section.section_type, kind
                                ),
                                importance=Importance.MEDIUM,
                                requirement_type=kind,
                                status=result.status,
                                explanation=result.explanation,
                                citations=result.citations,
                            )
                        ]
                    ),
                    sections,
                    evidence,
                )
                assessment = assessments[0]
            elif result.citations or result.status != AssessmentStatus.UNKNOWN:
                raise ValueError("An exclusion or question must not assert candidate support")
            if result.action == "exclude" and not result.exclusion_reason:
                raise ValueError("An exclusion needs a visible reason")
        except Exception as error:
            logger.warning("AI item discussion unavailable: %s", type(error).__name__)
            raise HTTPException(
                502, "AI discussion did not complete. Your current result is unchanged; retry."
            ) from error
    return RefineResponse(
        action=result.action,
        answer=result.answer,
        assessment=assessment,
        exclusion_reason=result.exclusion_reason,
        evidence=evidence,
        metrics=AnalysisMetrics(
            mode=backend.mode,
            latency_ms=round((time.perf_counter() - started) * 1000),
            estimated_cost_usd=cost,
            evidence_coverage=0,
            analysis_method="ai",
            model=payload.model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
        ),
    )


@app.get(
    "/api/v1/analyses/{analysis_id}",
    response_model=FitAnalysis,
    include_in_schema=False,
)
@app.get("/v1/analyses/{analysis_id}", response_model=FitAnalysis)
def get_analysis(analysis_id: str) -> FitAnalysis:
    if analysis_id not in ANALYSES:
        raise HTTPException(status_code=404, detail="Analysis not found or expired")
    return ANALYSES[analysis_id]


def profile_admin_token(
    x_profile_admin_token: str | None = Header(default=None),
) -> None:
    expected = os.getenv("PROFILE_ADMIN_TOKEN", "")
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Profile administration is not configured",
        )
    if x_profile_admin_token is None or not secrets.compare_digest(x_profile_admin_token, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")


def profile_service() -> ProfileService:
    try:
        return require_profile_service(PROFILE_SERVICE)
    except ProfileStoreUnavailableError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


ProfileServiceDependency = Annotated[ProfileService, Depends(profile_service)]


def profile_error(error: Exception) -> HTTPException:
    if isinstance(error, (ProfileNotFoundError, VersionNotFoundError)):
        return HTTPException(status_code=404, detail="Profile or resume version not found")
    if isinstance(error, (ActiveVersionMutationError, InvalidActivationError, ValueError)):
        return HTTPException(status_code=409, detail=str(error))
    raise error


@app.get(
    "/api/v1/profiles/{profile_id}",
    response_model=CandidateProfileDetail,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.get(
    "/v1/profiles/{profile_id}",
    response_model=CandidateProfileDetail,
    dependencies=[Depends(profile_admin_token)],
)
def get_profile(profile_id: str, service: ProfileServiceDependency) -> CandidateProfileDetail:
    try:
        return service.get_profile(profile_id)
    except Exception as error:
        raise profile_error(error) from error


@app.get(
    "/api/v1/resume-versions/{version_id}",
    response_model=ResumeVersionDetail,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.get(
    "/v1/resume-versions/{version_id}",
    response_model=ResumeVersionDetail,
    dependencies=[Depends(profile_admin_token)],
)
def get_resume_version(version_id: str, service: ProfileServiceDependency) -> ResumeVersionDetail:
    try:
        return service.get_version(version_id)
    except Exception as error:
        raise profile_error(error) from error


@app.post(
    "/api/v1/profiles/{profile_id}/resume-versions",
    response_model=ResumeVersionDetail,
    status_code=201,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.post(
    "/v1/profiles/{profile_id}/resume-versions",
    response_model=ResumeVersionDetail,
    status_code=201,
    dependencies=[Depends(profile_admin_token)],
)
def create_resume_version(
    profile_id: str,
    payload: ResumeVersionCreate,
    service: ProfileServiceDependency,
) -> ResumeVersionDetail:
    try:
        return service.create_version(profile_id, payload)
    except Exception as error:
        raise profile_error(error) from error


@app.post(
    "/api/v1/resume-versions/{version_id}/evidence",
    response_model=ManagedEvidence,
    status_code=201,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.post(
    "/v1/resume-versions/{version_id}/evidence",
    response_model=ManagedEvidence,
    status_code=201,
    dependencies=[Depends(profile_admin_token)],
)
def add_resume_evidence(
    version_id: str,
    payload: EvidenceCreate,
    service: ProfileServiceDependency,
) -> ManagedEvidence:
    try:
        return service.add_evidence(version_id, payload)
    except Exception as error:
        raise profile_error(error) from error


@app.patch(
    "/api/v1/resume-versions/{version_id}/evidence/{evidence_id}",
    response_model=ManagedEvidence,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.patch(
    "/v1/resume-versions/{version_id}/evidence/{evidence_id}",
    response_model=ManagedEvidence,
    dependencies=[Depends(profile_admin_token)],
)
def update_resume_evidence(
    version_id: str,
    evidence_id: str,
    payload: EvidenceUpdate,
    service: ProfileServiceDependency,
) -> ManagedEvidence:
    try:
        return service.update_evidence(version_id, evidence_id, payload)
    except Exception as error:
        raise profile_error(error) from error


@app.post(
    "/api/v1/resume-versions/{version_id}/activate",
    response_model=CandidateProfileDetail,
    include_in_schema=False,
    dependencies=[Depends(profile_admin_token)],
)
@app.post(
    "/v1/resume-versions/{version_id}/activate",
    response_model=CandidateProfileDetail,
    dependencies=[Depends(profile_admin_token)],
)
def activate_resume_version(
    version_id: str, service: ProfileServiceDependency
) -> CandidateProfileDetail:
    try:
        return service.activate(version_id)
    except Exception as error:
        raise profile_error(error) from error


@app.post("/v1/job-topic")
def job_topic(question: JobQuestion) -> dict[str, object]:
    """Select references and a coaching question. Claims stay pinned to the analysis."""
    if not os.getenv("OPENAI_API_KEY"):
        return {"route": None}
    with ai_request_slot():
        try:
            provider = OpenAIProvider()
            route, inputs, outputs, cost = provider.route_question(question)
        except Exception as error:
            logger.warning("Job topic fallback: %s", type(error).__name__)
            return {"route": None}
    if route.follow_up:
        prompt = route.follow_up.strip()
        if (
            len(prompt) > 300
            or not prompt.endswith("?")
            or prompt.count("?") != 1
            or any(marker in prompt.lower() for marker in ("http", "www.", "\n", "://"))
        ):
            route.follow_up = None
    index = route.requirement_index
    if index is not None and not 0 <= index < len(question.requirements):
        route.requirement_index = None
    return {
        "route": route,
        "input_tokens": inputs,
        "output_tokens": outputs,
        "estimated_cost_usd": cost,
        "model": provider.model,
    }
