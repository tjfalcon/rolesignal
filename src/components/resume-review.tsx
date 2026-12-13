"use client";

import { useState } from "react";
import { extractDocument } from "@/lib/documents";
import { proposeResume, resumeFact, reviewedVersion, type Kind, type Proposal } from "@/lib/resume";
import { detectSkills } from "@/lib/skills";
import { readSession, saveSession } from "@/lib/session";

type Version = ReturnType<typeof reviewedVersion>;
const sample = ["Software Engineer · 2022–2024", "Project Atlas", "Deployed React applications.",
  "Built 3 dashboards.", "Built 4 dashboards.", "Deployed React applications.", "Kubernetes"];

export default function ResumeReview({local, origin, draft, existing, apply, disabled}: {
  local: boolean; origin: string; draft: string[]; existing: string[];
  apply: (facts:string[]) => void; disabled: boolean;
}) {
  const [rows, setRows] = useState<Proposal[]>([]);
  const [versions, setVersions] = useState<Version[]>(() => local ? readSession<Version[]>("resume-versions") ?? [] : []);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState("");
  function review(blocks: {locator:string; text:string}[], source:string) {
    const previous = [...existing,...draft.map(f => f.split("\n").at(-1)!)];
    if (!blocks.length || blocks.length > 1500) throw new Error("Use 1–1500 readable lines.");
    setRows(proposeResume(blocks,source,previous,detectSkills));
    setMessage("Check each source and select only verified rows.");
    setPaste("");
  }
  async function read(file: File) {
    setBusy(true); setRows([]); setMessage("");
    try {
      review(await extractDocument(file,origin,true), file.name.replace(/[\r\n]/g," "));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Choose another file."); }
    finally { setBusy(false); }
  }
  function update(index:number, patch:Partial<Proposal>) {
    setRows(rows.map((row,i) => i === index ? {...row,...patch} : row));
  }
  function save() {
    if (!local) return;
    try {
      const version = reviewedVersion(rows,draft);
      const snapshots = [version,...versions].slice(0,10);
      saveSession("resume-versions",snapshots);
      setVersions(snapshots);
      apply(version.facts);
      setRows([]);
      setMessage("Saved a local draft. Analyze with the draft to check its effect. Your active profile is unchanged.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Check your selections."); }
  }
  return <details className="resumeReview">
    <summary>{local ? "Upload or paste a résumé" : "Preview résumé review with sample data"}</summary>
    <fieldset className="localDraft" disabled={disabled || busy}>
      <legend>{local ? "Private local draft" : "Fictional example"}</legend>
      {local ? <>
        <p>Only checked excerpts enter browser session storage. Original files are discarded. AI review is turned off when you save.</p>
        <label>Résumé · TXT, DOCX or text-based PDF · 2 MB
          <input type="file" accept=".txt,.docx,.pdf" onChange={e => {
            const file=e.target.files?.[0]; e.target.value=""; if(file) void read(file);
          }} />
        </label>
        <label>Or paste résumé text<textarea maxLength={30000} value={paste} onChange={e=>setPaste(e.target.value)} /></label>
        <button className="discussButton" type="button" disabled={!paste.trim()} onClick={() =>
          read(new File([paste],"Pasted résumé.txt"))}>Review pasted text</button>
      </> : <>
        <p>Private imports and saving are available only in the local workspace.</p>
        <button type="button" className="discussButton" onClick={() =>
          review(sample.map((text,i)=>({text,locator:"Line "+(i+1)})),"Example.txt")}>Review sample</button>
      </>}
      <p role="status">{busy ? "Extracting text…" : message}</p>
      {rows.length > 0 && <>
        <p>Roles and projects provide context only. A skill mention alone never counts as experience.</p>
        <div className="proposalList">{rows.map((row,i) =>
          <article key={row.locator}>
            <small>{row.source} · {row.locator}</small>
            <p>{row.text}</p>
            <select aria-label={"Type for "+row.locator} value={row.kind} onChange={e=>update(i,{kind:e.target.value as Kind,selected:false})}>
              {["Role","Project","Claim","Skill use","Reference"].map(kind=><option key={kind}>{kind}</option>)}
            </select>
            {row.dates && <p>Dates in source · {row.dates}</p>}
            {row.skills.length > 0 && <p>Mentions · {row.skills.join(", ")}</p>}
            {row.conflict && <label><input type="checkbox" checked={row.confirmed} onChange={e=>update(i,{confirmed:e.target.checked,selected:false})} />
              Numbers differ. I verified this version.</label>}
            {row.duplicate ? <strong>Duplicate · excluded</strong> :
              (row.kind==="Role" || row.kind==="Project" || resumeFact(row)) ?
                <label><input type="checkbox" checked={row.selected} disabled={row.conflict&&!row.confirmed}
                  onChange={e=>update(i,{selected:e.target.checked})}/> Include {row.locator}</label> :
                <small>Reference only · excluded</small>}
          </article>)}</div>
        <button type="button" className="analyze" disabled={!local || !rows.some(r=>r.selected)}
          onClick={save}>Save selected rows to draft</button>
        <button type="button" className="discussButton" onClick={()=>{setRows([]);setMessage("");}}>Discard import</button>
      </>}
      {versions.map((v,i)=><details key={i}>
        <summary>{i===0?"Latest":"Earlier"} snapshot · {v.items.length} reviewed rows</summary>
        {v.items.map(item=><p key={item.locator}>{item.kind} · {item.source} · {item.locator} — {item.text}</p>)}
        <button type="button" className="discussButton" onClick={()=>apply([...v.facts])}>Load as draft</button>
      </details>)}
    </fieldset>
  </details>;
}
