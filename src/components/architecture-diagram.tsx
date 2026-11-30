"use client";

import { useEffect, useId, useState } from "react";
import type { Mermaid } from "mermaid";
import { themedDiagram, type DiagramColors } from "@/lib/diagram-theme";

let renderer: Promise<Mermaid> | undefined;
let renderSequence = 0;
let renderQueue: Promise<void> = Promise.resolve();

function loadRenderer() {
  renderer ??= import("mermaid").then(({ default: mermaid }) => mermaid)
    .catch(error => { renderer = undefined; throw error; });
  return renderer;
}

function diagramColors(): DiagramColors {
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string) => styles.getPropertyValue(`--${name}`).trim();
  return {
    ink: color("ink"), muted: color("muted"), paper: color("paper"), surface: color("surface"), blue: color("blue"),
    plannedBg: color("planned-bg"), plannedBorder: color("planned-border"), plannedInk: color("planned-ink"),
    partialBg: color("partial-bg"), partialInk: color("partial-ink"), workingBg: color("working-bg"),
    workingBorder: color("working-border"), workingInk: color("working-ink"),
    closedBg: color("closed-bg"), closedInk: color("closed-ink"),
  };
}

function renderDiagram(id: string, code: string) {
  // Mermaid has global configuration; serialize configure+render so simultaneous theme changes agree.
  const task = renderQueue.then(async () => {
    const mermaid = await loadRenderer();
    const colors = diagramColors();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      themeVariables: {
        darkMode: document.documentElement.dataset.theme === "dark",
        primaryColor: colors.surface, primaryTextColor: colors.ink, primaryBorderColor: colors.muted,
        secondaryColor: colors.partialBg, secondaryTextColor: colors.ink,
        tertiaryColor: colors.paper, tertiaryTextColor: colors.ink,
        textColor: colors.ink, titleColor: colors.ink, lineColor: colors.muted,
        clusterBkg: colors.paper, clusterBorder: colors.muted, edgeLabelBackground: colors.surface,
      },
      flowchart: { htmlLabels: false, curve: "linear", nodeSpacing: 30, rankSpacing: 40 },
    });
    return mermaid.render(id, themedDiagram(code, colors));
  });
  renderQueue = task.then(() => undefined, () => undefined);
  return task;
}

export default function ArchitectureDiagram({ title, description, code, minCanvasWidth }: {
  title: string;
  description: string;
  code: string;
  minCanvasWidth?: number;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [theme, setTheme] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const update = () => setTheme(root.dataset.theme ?? "light");
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (theme === null) return;
    setError(false);
    async function render() {
      try {
        const result = await renderDiagram(`architecture-${id}-${++renderSequence}`, code);
        if (!cancelled) setSvg(result.svg);
      } catch {
        if (!cancelled) setError(true);
      }
    }
    void render();
    return () => { cancelled = true; };
  }, [code, id, theme]);

  return <figure className="architectureDiagram" aria-labelledby={`diagram-title-${id}`}>
    <figcaption>
      <div><h3 id={`diagram-title-${id}`}>{title}</h3><p>{description}</p></div>
      <div className="diagramControls" role="group" aria-label={`${title} zoom`}>
        <button type="button" disabled={zoom <= 75} onClick={() => setZoom(value => Math.max(75, value - 25))}
          aria-label={`Zoom out ${title}`}>−</button>
        <button type="button" onClick={() => setZoom(100)} aria-label={`Reset ${title} zoom`}>{zoom}%</button>
        <button type="button" disabled={zoom >= 200} onClick={() => setZoom(value => Math.min(200, value + 25))}
          aria-label={`Zoom in ${title}`}>+</button>
      </div>
    </figcaption>
    {error ? <p className="diagramNotice" role="status">The diagram could not render. Its readable source is available below.</p>
      : !svg ? <p className="diagramNotice" role="status">Rendering diagram…</p>
      : <div className="diagramViewport" tabIndex={0} role="region" aria-label={`${title}. Scroll to explore at larger zoom.`}>
        <div className="diagramCanvas" style={{ width: `${zoom}%`, minWidth: minCanvasWidth ? minCanvasWidth * zoom / 100 : undefined }}
          role="img" aria-label={`${title}. ${description}`} dangerouslySetInnerHTML={{ __html: svg }} />
      </div>}
    <details className="diagramSource"><summary>Read Mermaid source</summary><pre>{code}</pre></details>
  </figure>;
}
