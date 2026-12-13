"use client";

import { useState } from "react";
import { parseTable, technologyFacts, type Technology } from "@/lib/technology";
import { readSession, saveSession } from "@/lib/session";

const example = "Category\tTechnology or skill\tYears of experience\tLevel\tNotes\nWeb\tReact\t3+\t\tCreated interactive dashboards\nCloud\tKubernetes\t<1\t\t";
const fields = {skill:"Technology or skill", years:"Years or qualifier", level:"Level (optional)", project:"Project or role", notes:"Source note and contribution"};

export default function TechnologyReview({local,draft,apply,disabled}:{
  local:boolean; draft:string[]; apply:(facts:string[])=>void; disabled:boolean;
}) {
  const [input,setInput] = useState("");
  const [rows,setRows] = useState<Technology[]>(() => local ? readSession<Technology[]>("reviewed-skills") ?? [] : []);
  const [message,setMessage] = useState("");
  function load(text:string) {
    try {
      setRows(parseTable(text));
      setMessage("Select only skills you used. Confirm the project and contribution for each one.");
      setInput("");
    } catch (error) { setMessage((error as Error).message); }
  }
  function save() {
    if (!local) return;
    try {
      const facts = technologyFacts(rows,draft);
      saveSession("reviewed-skills",rows.filter(r=>r.selected));
      apply(facts);
      setMessage("Saved reviewed experience to the local draft. Rerun a job to see its effect.");
    } catch (error) { setMessage((error as Error).message); }
  }
  function change(index:number, patch:Partial<Technology>) {
    setRows(rows.map((r,i)=>index===i?{...r,...patch}:r));
  }
  return <details className="resumeReview">
    <summary>{local ? "Import Technology Experience" : "Preview technology experience"}</summary>
    <fieldset className="localDraft" disabled={disabled}>
      <legend>{local ? "Technology Experience" : "Fictional example"}</legend>
      {local ? <>
        <label>Paste columns A–E including headers from technology-experience
          <textarea maxLength={200000} value={input} onChange={e=>setInput(e.target.value)} /></label>
        <button className="discussButton" type="button" disabled={!input.trim()} onClick={()=>load(input)}>Preview rows</button>
        <label>Or import a CSV or TSV export
          <input type="file" accept=".csv,.tsv" onChange={async e=>{
            const file=e.target.files?.[0]; e.target.value="";
            if (!file) return;
            if (file.size>800000) return setMessage("Choose a smaller export.");
            try {load(await file.text());} catch {setMessage("Could not read this file.");}
          }}/>
        </label>
      </> : <button type="button" className="discussButton" onClick={()=>load(example)}>Preview sample skills</button>}
      <p role="status">{message}</p>
      {rows.length>0 && <>
        <p>{rows.length} skills · {rows.filter(r=>r.selected).length} selected</p>
        <div className="proposalList">{rows.map((r,index)=><article key={r.row}>
          <label><input type="checkbox" checked={r.selected} onChange={e=>change(index,{selected:e.target.checked})}/>
            {r.skill} · {r.category} · Row {r.row}</label>
          <small>{r.years || "Unknown"} years · {r.level || "Level unknown"}</small>
          <p>{r.notes}</p>
          <details>
            <summary>Edit experience for row {r.row}</summary>
            {Object.entries(fields).map(([field,label])=><label key={field}>{label}
              <textarea rows={1} value={r[field as keyof typeof fields]} onChange={e=>change(index,{[field]:e.target.value})}/>
            </label>)}
          </details>
        </article>)}</div>
        <button className="analyze" type="button" disabled={!local||!rows.some(r=>r.selected)} onClick={save}>Save selected skills to draft</button>
        <button className="discussButton" type="button" onClick={()=>{setRows([]);setMessage("");}}>Close preview</button>
      </>}
    </fieldset>
  </details>;
}
