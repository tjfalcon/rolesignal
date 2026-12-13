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
    gaps.sort(
        key=lambda r: (
            r.importance != "high",
            by_id[r.id].status != Status.MISSING,
            r.category != "required",
        )
    )
    for row in gaps:
        if DURATION.search(row.text):
            scope = ["production"] if "production" in row.text.lower() else []
            skills = [re.sub(r"\W+", "_", s).strip("_") for s in row.normalized_skills]
            key = "_".join([*scope, *skills, "years"])
            if key not in unknowns:
                unknowns.append(key)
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
        gap = finding("The central responsibility has no supporting evidence.", core[:1])
        signal = FitSignal.POOR
        secondary = [r for r in work if r not in core and by_id[r.id].status == Status.SUPPORTED]
        if secondary:
            reason = finding(
                "The cited qualification matches, but the central work remains unsupported.",
                core[:1] + secondary[:1],
            )
            if re.search(r"high[- ]traffic|at scale|large[- ]scale", secondary[0].text, re.I):
                scaled = [key for key in reason.evidence_ids if "scale" in evidence[key].skill_tags]
                if scaled:
                    reason.evidence_ids = scaled
        else:
            reason = finding("The profile lacks evidence for the central work.", work[:2])
    elif not supported and any(
        r.importance == "high" and by_id[r.id].status == Status.MISSING for r in gaps
    ):
        signal = FitSignal.POOR
        reason = finding(
            "Related work does not establish a mandatory qualification.", related[:1] + gaps[:1]
        )
        gap = finding(
            "The required scope is unverified across these responsibilities.",
            related[:1] + gaps[:1],
        )
    elif not supported and any(r.importance == "high" and r.category == "required" for r in gaps):
        signal = FitSignal.STRETCH
        reason = finding("Transferable experience leaves a substantial required gap.", gaps[:1])
    elif gaps:
        signal = FitSignal.PLAUSIBLE
        reason = finding(
            "Relevant experience supports part of the work.", (related or supported)[:1]
        )
    else:
        signal = FitSignal.STRONG
        reason = finding(
            "The cited experience covers the central work and required qualifications.",
            supported[:2],
        )
    if gap:
        # A partial citation supports the reason for transferability, never the missing claim.
        gap.evidence_ids = []
        prompt = "Provide a concrete example covering the gap or clarify whether it is mandatory."
    elif signal == FitSignal.STRONG:
        optional = [
            r for r in rows if r.category == "preferred" and by_id[r.id].status != Status.SUPPORTED
        ]
        if optional:
            gap = finding(
                "This preference is unverified and does not lower the core fit.", optional[:1]
            )
            gap.evidence_ids = []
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
        reason.requirement_texts.extend(r.text for r in locations)
        if signal == FitSignal.STRONG:
            gap = finding("Work location needs clarification.", locations)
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
