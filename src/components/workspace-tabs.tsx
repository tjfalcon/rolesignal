"use client";

import dynamic from "next/dynamic";
import { KeyboardEvent, ReactNode, useEffect, useRef, useState } from "react";
import type { ArchitectureDiagrams } from "@/lib/architecture-source";

const ArchitecturePanel = dynamic(() => import("@/components/architecture-panel"), {
  ssr: false,
  loading: () => <p className="architectureLoading" role="status">Loading architecture…</p>,
});

const tabs = ["analyze", "architecture"] as const;
type Tab = typeof tabs[number];

export default function WorkspaceTabs({ children, diagrams }: {
  children: ReactNode;
  diagrams: ArchitectureDiagrams;
}) {
  const [active, setActive] = useState<Tab>("analyze");
  const [architectureVisited, setArchitectureVisited] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const restore = () => {
      const architecture = window.location.hash.startsWith("#architecture");
      setActive(architecture ? "architecture" : "analyze");
      if (architecture) setArchitectureVisited(true);
    };
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);

  function select(tab: Tab) {
    setActive(tab);
    if (tab === "architecture") setArchitectureVisited(true);
    window.history.replaceState(null, "", `#${tab}`);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    select(tabs[next]);
    tabRefs.current[next]?.focus();
  }

  return <>
    <div className="workspaceTabs" role="tablist" aria-label="RoleSignal workspace">
      {tabs.map((tab, index) => <button key={tab} id={`tab-${tab}`} role="tab" type="button"
        aria-selected={active === tab} aria-controls={`panel-${tab}`} tabIndex={active === tab ? 0 : -1}
        ref={element => { tabRefs.current[index] = element; }}
        onClick={() => select(tab)} onKeyDown={event => navigate(event, index)}>
        <span aria-hidden="true">0{index + 1}</span>{tab === "analyze" ? "Analyze a role" : "Architecture"}
      </button>)}
    </div>
    <div id="panel-analyze" role="tabpanel" aria-labelledby="tab-analyze" hidden={active !== "analyze"}>
      {children}
    </div>
    <div id="panel-architecture" role="tabpanel" aria-labelledby="tab-architecture" hidden={active !== "architecture"}>
      {architectureVisited && <ArchitecturePanel diagrams={diagrams} active={active === "architecture"} />}
    </div>
  </>;
}
