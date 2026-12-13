"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { detectSkills } from "@/lib/skills";
import { forgetSession, readSession, saveSession } from "@/lib/session";

interface Evidence {
  id: string;
  claim: string;
  skill_tags: string[];
  source: string;
  source_locator: string;
  visibility: string;
  approved: boolean;
}

interface VersionSummary {
  id: string;
  version_number: number;
  label: string;
  status: string;
  source_name: string;
  evidence_count: number;
}

interface Profile {
  id: string;
  display_name: string;
  headline: string;
  active_resume_version_id: string | null;
  versions: VersionSummary[];
}

interface Version extends VersionSummary {
  profile_id: string;
  evidence: Evidence[];
}

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL
  ?? (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

const emptyEvidence = {
  claim: "",
  tags: "",
  source: "Manual entry",
  locator: "",
};

export default function ProfileManager() {
  const [token, setToken] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [version, setVersion] = useState<Version | null>(null);
  const [label, setLabel] = useState("Applied AI resume");
  const [evidenceForm, setEvidenceForm] = useState(emptyEvidence);
  const [excludedTags, setExcludedTags] = useState<string[]>([]);
  const detectedTags = detectSkills(evidenceForm.claim);
  const selectedTags = [...new Set([
    ...detectedTags,
    ...evidenceForm.tags.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean),
  ])].filter((tag) => !excludedTags.includes(tag));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const connection = useRef(0);

  useEffect(() => {
    const saved = readSession<string>("profile-admin");
    if (typeof saved === "string" && saved) {
      setToken(saved);
      void connect(saved);
    }
    setRestored(true);
    const timer = window.setInterval(() => {
      if (!readSession<string>("profile-admin")) {
        connection.current++;
        setToken(""); setProfile(null); setVersion(null);
        setBusy(false);
      }
    }, 60_000);
    return () => { window.clearInterval(timer); connection.current++; };
  }, []);

  useEffect(() => {
    if (!restored) return;
    if (token) saveSession("profile-admin", token);
    else forgetSession("profile-admin");
  }, [token, restored]);

  async function api<T>(path: string, init?: RequestInit, adminToken = token): Promise<T> {
    const response = await fetch(`${API_ORIGIN}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-Profile-Admin-Token": adminToken,
        ...init?.headers,
      },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ detail: "Request failed" })) as { detail?: string };
      throw new Error(payload.detail ?? `Request failed (${response.status})`);
    }
    return await response.json() as T;
  }

  async function connect(adminToken = token) {
    const attempt = ++connection.current;
    setBusy(true);
    setMessage("");
    try {
      const loaded = await api<Profile>("/v1/profiles/demo-thomas", undefined, adminToken);
      const selected = loaded.versions.find((item) => item.id === loaded.active_resume_version_id);
      const loadedVersion = selected
        ? await api<Version>(`/v1/resume-versions/${selected.id}`, undefined, adminToken) : null;
      if (attempt !== connection.current) return;
      setProfile(loaded); setVersion(loadedVersion);
      setEditingId(null); setEvidenceForm(emptyEvidence); setExcludedTags([]);
      setMessage("Profile loaded. This browser session expires after eight hours of inactivity.");
    } catch (error) {
      if (attempt === connection.current)
        setMessage(error instanceof Error ? error.message : "Unable to load profile");
    } finally {
      if (attempt === connection.current) setBusy(false);
    }
  }

  async function loadVersion(id: string, adminToken = token) {
    const loaded = await api<Version>(`/v1/resume-versions/${id}`, undefined, adminToken);
    setVersion(loaded);
    setEditingId(null);
    setEvidenceForm(emptyEvidence);
    setExcludedTags([]);
  }

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const created = await api<Version>("/v1/profiles/demo-thomas/resume-versions", {
        method: "POST",
        body: JSON.stringify({ label, source_name: "Manual sanitized profile", copy_active_evidence: true }),
      });
      setVersion(created);
      setProfile(await api<Profile>("/v1/profiles/demo-thomas"));
      setMessage(`Draft v${created.version_number} created from the active version.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to create draft");
    } finally {
      setBusy(false);
    }
  }

  function edit(item: Evidence) {
    setEditingId(item.id);
    setExcludedTags(detectSkills(item.claim).filter((tag) => !item.skill_tags.includes(tag)));
    setEvidenceForm({
      claim: item.claim,
      tags: item.skill_tags.join(", "),
      source: item.source,
      locator: item.source_locator,
    });
  }

  async function saveEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!version) return;
    setBusy(true);
    setMessage("");
    const payload = {
      claim: evidenceForm.claim,
      skill_tags: selectedTags,
      source: evidenceForm.source,
      source_locator: evidenceForm.locator,
      visibility: "public",
    };
    try {
      if (editingId) {
        await api(`/v1/resume-versions/${version.id}/evidence/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await api(`/v1/resume-versions/${version.id}/evidence`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      await loadVersion(version.id);
      setMessage(editingId ? "Experience updated." : "Experience added to the draft.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save evidence");
    } finally {
      setBusy(false);
    }
  }

  async function toggleApproval(item: Evidence) {
    if (!version) return;
    setBusy(true);
    try {
      await api(`/v1/resume-versions/${version.id}/evidence/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ approved: !item.approved }),
      });
      await loadVersion(version.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update review status");
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    if (!version || !window.confirm(`Activate ${version.label}? The current version will be archived.`)) return;
    setBusy(true);
    try {
      const updated = await api<Profile>(`/v1/resume-versions/${version.id}/activate`, { method: "POST" });
      setProfile(updated);
      await loadVersion(version.id);
      setMessage("Version activated. New analyses now use this evidence set.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to activate version");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profileManager" aria-labelledby="profile-manager-title">
      <div className="panelHead">
        <div><span>03</span><h2 id="profile-manager-title">Sanitized profile versions</h2></div>
        <small>Administrator workspace</small>
      </div>
      <p className="profileIntro">
        Create a draft from the active evidence set, review every claim, then activate it atomically.
        Use sanitized information only. Private résumé imports belong in the local analysis workspace.
      </p>

      {!profile ? (
        <div className="adminConnect">
          <label htmlFor="admin-token">Profile administrator token</label>
          <input
            id="admin-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <button className="analyze" type="button" disabled={busy || !token} onClick={() => void connect()}>Open editor</button>
        </div>
      ) : (
        <div className="profileGrid">
          <aside className="versionRail">
            <strong>{profile.display_name}</strong>
            <p>{profile.headline}</p>
            <form onSubmit={createDraft}>
              <label htmlFor="version-label">New version label</label>
              <input id="version-label" value={label} onChange={(event) => setLabel(event.target.value)} required />
              <button type="submit" disabled={busy}>Clone active version</button>
            </form>
            <div className="versionList">
              {profile.versions.map((item) => (
                <button
                  key={item.id}
                  className={version?.id === item.id ? "selected" : ""}
                  type="button"
                  onClick={() => loadVersion(item.id)}
                >
                  <b>v{item.version_number} · {item.label}</b>
                  <span>{item.status} · {item.evidence_count} claims</span>
                </button>
              ))}
            </div>
          </aside>

          <div className="evidenceEditor">
            {version && (
              <>
                <div className="editorHead">
                  <div><strong>v{version.version_number} · {version.label}</strong><span>{version.status}</span></div>
                  {version.status === "draft" && <button type="button" disabled={busy} onClick={activate}>Activate version</button>}
                </div>
                {version.status === "draft" && (
                  <form className="evidenceForm" onSubmit={saveEvidence}>
                    <label>What did you do?
                      <textarea value={evidenceForm.claim} onChange={(event) => setEvidenceForm({ ...evidenceForm, claim: event.target.value })} required minLength={10} maxLength={2000} aria-describedby="experience-help" placeholder="Paste a resume excerpt, a work story, or a short code example. Describe your contribution." />
                    </label>
                    <p id="experience-help" className="captureHelp">Add one experience at a time. Your words are saved as entered. {evidenceForm.claim.length}/2,000 characters.</p>
                    <fieldset className="captureSkills">
                      <legend>Skills mentioned</legend>
                      <p className="captureHelp">Matched from your text. Remove technologies you only mentioned, rather than used. Saving accepts the remaining skills.</p>
                      <div className="skillChips" aria-live="polite">
                        {selectedTags.map((tag) => <button key={tag} type="button" aria-label={`Remove ${tag}`} onClick={() => {
                          setExcludedTags([...excludedTags, tag]);
                          setEvidenceForm({ ...evidenceForm, tags: evidenceForm.tags.split(",").filter((value) => value.trim().toLowerCase() !== tag).join(", ") });
                        }}>{tag} ×</button>)}
                        {!selectedTags.length && <span>No skills selected. You can still save this experience.</span>}
                      </div>
                      <label>Add skills (optional, comma separated)<input value={evidenceForm.tags} onChange={(event) => {
                        setEvidenceForm({ ...evidenceForm, tags: event.target.value });
                        const added = event.target.value.split(",").map((tag) => tag.trim().toLowerCase());
                        setExcludedTags(excludedTags.filter((tag) => !added.includes(tag)));
                      }} placeholder="Any skills the dictionary missed" /></label>
                      {excludedTags.length > 0 && <button type="button" onClick={() => setExcludedTags([])}>Restore detected skills</button>}
                    </fieldset>
                    <label>Reference (optional)
                      <input value={evidenceForm.locator} onChange={(event) => setEvidenceForm({ ...evidenceForm, locator: event.target.value })} maxLength={500} placeholder="Resume section, project name, or link—whatever helps you find it later" />
                    </label>
                    {editingId && evidenceForm.source !== "Manual entry" && <p className="captureHelp">Original source: {evidenceForm.source}</p>}
                    <button type="submit" disabled={busy}>{editingId ? "Save experience" : "Add experience"}</button>
                    {editingId && <button type="button" onClick={() => { setEditingId(null); setEvidenceForm(emptyEvidence); setExcludedTags([]); }}>Cancel edit</button>}
                  </form>
                )}
                <div className="managedEvidence">
                  {version.evidence.map((item) => (
                    <article key={item.id} className={item.approved ? "" : "unapproved"}>
                      <p>{item.claim}</p>
                      <small>{item.skill_tags.join(" · ")}</small>
                      <cite>{item.source}{item.source_locator ? ` · ${item.source_locator}` : ""}</cite>
                      {version.status === "draft" && <div><button type="button" onClick={() => edit(item)}>Edit</button><button type="button" onClick={() => toggleApproval(item)}>{item.approved ? "Exclude" : "Approve"}</button></div>}
                    </article>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {token && <button type="button" className="discussButton" onClick={() => {
        connection.current++; setBusy(false);
        forgetSession("profile-admin"); setToken(""); setProfile(null); setVersion(null);
        setMessage("Administrator token forgotten in this browser.");
      }}>Forget administrator token</button>}
      {message && <p className="adminMessage" role="status">{message}</p>}
    </section>
  );
}
