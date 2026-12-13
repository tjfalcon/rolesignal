"""Conservative job-level judgments over the same evidence as the detailed rows."""

import re

from api.job_parser import CONSTRAINT_TYPES
from api.models import (
    AssessmentStatus as Status,
)
from api.models import (
    CandidateEvidence,
    Finding,
    FitDecision,
    FitSignal,
    JobRequirement,
    JobSection,
    JobSectionType,
    RequirementAssessment,
)
from api.skills import detect_skills

DURATION = re.compile(r"\b(\d+)\+?\s+years?\b", re.I)


def check_scope(
    row: JobRequirement, assessment: RequirementAssessment, evidence: dict[str, CandidateEvidence]
) -> None:
    if assessment.status != Status.SUPPORTED:
        return
    sources = [evidence[key] for key in assessment.evidence_ids]
    claims = " ".join(item.claim for item in sources).lower()
    skills = set(detect_skills(claims)).union(*(item.skill_tags for item in sources))
    duration = DURATION.search(row.text)
    if (
        (set(row.normalized_skills) - skills and " or " not in row.text.lower())
        or (
            duration
            and not any(int(years) >= int(duration[1]) for years in DURATION.findall(claims))
        )
        or (
            "production" in row.text.lower() and "prototyp" in claims and "production" not in claims
        )
    ):
        assessment.status = Status.ADJACENT
        assessment.explanation = (
            "The citations cover only part of the requested skills, scope or duration."
        )


def synthesize(
    rows: list[JobRequirement],
    assessments: list[RequirementAssessment],
    sections: list[JobSection],
    corpus: list[CandidateEvidence],
    direction: str,
    attendance: str,
) -> FitDecision:
    evidence = {item.id: item for item in corpus}
    by_id = {item.requirement_id: item for item in assessments}
    duties = {s.id for s in sections if s.section_type == JobSectionType.RESPONSIBILITIES}
    for row in rows:
        check_scope(row, by_id[row.id], evidence)
    work = [
        r for r in rows if r.requirement_type not in CONSTRAINT_TYPES and r.category != "preferred"
    ]
    work.sort(key=lambda r: (r.section_id not in duties, r.importance != "high"))
    core = [r for r in work if r.section_id in duties] or work
    unknowns = ["salary", "location", "work_authorization"]
    unknowns.extend(
        sorted(
            {
                r.requirement_type.value
                for r in rows
                if by_id[r.id].status == Status.UNKNOWN
                and r.requirement_type.value not in {"compensation", *unknowns}
            }
        )
    )

    def finding(text: str, selected: list[JobRequirement]) -> Finding:
        return Finding(
            explanation=text,
            requirement_texts=[r.text for r in selected],
            evidence_ids=list(
                dict.fromkeys(key for r in selected for key in by_id[r.id].evidence_ids)
            ),
        )

    supported = [r for r in core if by_id[r.id].status == Status.SUPPORTED]
    related = [r for r in core if by_id[r.id].status == Status.ADJACENT]
    gaps = [r for r in work if by_id[r.id].status != Status.SUPPORTED]
    gaps.sort(key=lambda r: (r.importance != "high", by_id[r.id].status != Status.MISSING))
    gap = (
        finding("The evidence does not fully establish this requirement.", gaps[:1])
        if gaps
        else None
    )
    prompt = "Confirm pay, work location and authorization with the employer."
    if not core or not corpus or all(by_id[r.id].status == Status.UNKNOWN for r in core):
        signal = FitSignal.INSUFFICIENT
        unknowns.append("core_work" if not core else "candidate_evidence")
        reason = finding("There is too little information to compare the central work.", [])
        prompt = "Clarify the main duties and provide relevant experience."
        gap = None
    elif not supported and not related:
        signal = FitSignal.POOR
        reason = finding("The profile lacks evidence for the central work.", core[:1])
    elif not supported and any(
        r.importance == "high" and by_id[r.id].status == Status.MISSING for r in gaps
    ):
        signal = FitSignal.POOR
        reason = finding(
            "Related work does not establish a mandatory qualification.", related[:1] + gaps[:1]
        )
    elif not supported and any(r.importance == "high" and r.category == "required" for r in gaps):
        signal = FitSignal.STRETCH
        reason = finding("Transferable experience leaves a substantial required gap.", related[:1])
    elif gaps:
        signal = FitSignal.PLAUSIBLE
        reason = finding(
            "Relevant experience supports part of the work.", (supported or related)[:1]
        )
    else:
        signal = FitSignal.STRONG
        reason = finding(
            "The cited experience covers the central work and required qualifications.",
            supported[:2],
        )
    if gap:
        prompt = "Provide a concrete example covering the gap or clarify whether it is mandatory."
    if direction == "outside" and signal != FitSignal.INSUFFICIENT:
        signal = FitSignal.POOR
        reason = finding("You marked this work as outside your career goals.", core[:1])
        prompt = "Revisit whether these duties align with your goals."
    locations = [r for r in rows if r.requirement_type == "location"]
    if locations and attendance != "unknown":
        unknowns.remove("location")
        if attendance == "blocked":
            signal = FitSignal.POOR
            reason = finding(
                "You confirmed you cannot meet the location requirement.", locations[:1]
            )
            reason.context_keys = ["onsite_availability"]
            gap = reason
            prompt = "Ask whether an alternative work arrangement is available."
        else:
            prompt = "Check the pay range and relocation support before deciding."
            reason.context_keys = ["onsite_availability"]
            reason.requirement_texts.append(locations[0].text)
            if not gap:
                gap = finding("Relocation depends on the compensation package.", locations[:1])
                gap.context_keys = ["onsite_availability"]
    elif any("remote" in r.text.lower() for r in locations) and any(
        re.search(r"on-?site", r.text, re.I) for r in locations
    ):
        prompt = (
            "The posting mentions both remote and onsite work. Confirm attendance expectations."
        )
    return FitDecision(
        signal=signal,
        decisive_reason=reason,
        top_gap=gap,
        unknowns=unknowns,
        needs_review=True,
        what_would_change=prompt,
    )
