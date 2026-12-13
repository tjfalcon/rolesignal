"""Local-only overlays. Never mutate the underlying retrieval backend."""

import hashlib
import os

from fastapi import HTTPException, Request

from api.models import AnalyzeRequest, CandidateEvidence
from api.retrieval_backends import FallbackRetrievalBackend, LocalRetrievalBackend, RetrievalBackend
from api.skills import detect_skills


def fingerprint(corpus: list[CandidateEvidence]) -> str:
    return hashlib.sha256("\n".join(item.model_dump_json() for item in corpus).encode()).hexdigest()


class DraftBackend(LocalRetrievalBackend):
    def __init__(self, corpus: list[CandidateEvidence]) -> None:
        self.corpus = corpus

    def load_corpus(self, profile_id: str) -> list[CandidateEvidence]:
        return self.corpus.copy()


def require_local(request: Request) -> None:
    if (
        os.getenv("ROLESIGNAL_LOCAL_DRAFTS") != "1"
        or os.getenv("VERCEL")
        or not request.client
        or request.client.host not in {"127.0.0.1", "::1"}
        or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
    ):
        raise HTTPException(403, "Draft analysis requires an enabled local workspace.")


def resolve_backend(
    request: Request, payload: AnalyzeRequest, backend: RetrievalBackend
) -> RetrievalBackend:
    if payload.reviewed_facts:
        require_local(request)
    profile = payload.candidate_profile_id
    if isinstance(backend, FallbackRetrievalBackend):
        backend = backend.prepare(profile)
    if not payload.reviewed_facts and not payload.profile_version:
        return backend
    corpus = backend.load_corpus(profile).copy()
    seen = {item.claim.casefold() for item in corpus}
    for index, fact in enumerate(payload.reviewed_facts, 1):
        locator = f"Accepted fact {index}"
        claim = fact
        if (
            fact.startswith(("Job conversation · ", "Résumé · ", "Technology Experience · "))
            and "\n" in fact
        ):
            locator, claim = fact.split("\n", 1)
        if not claim.strip() or claim.casefold() in seen:
            continue
        seen.add(claim.casefold())
        corpus.append(
            CandidateEvidence(
                id="draft-" + hashlib.sha256(fact.encode()).hexdigest(),
                claim=claim,
                skill_tags=detect_skills(claim),
                source="Reviewed local draft",
                source_locator=locator,
                visibility="private",
            )
        )
    if payload.profile_version and payload.profile_version != fingerprint(corpus):
        raise HTTPException(409, "The profile changed. Rerun this job before continuing.")
    return DraftBackend(corpus) if payload.reviewed_facts else backend
