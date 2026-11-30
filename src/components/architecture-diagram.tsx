"use client";

import { useEffect, useId, useState } from "react";
import type { Mermaid } from "mermaid";

let renderer: Promise<Mermaid> | undefined;
let renderSequence = 0;

function loadRenderer() {
  renderer ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      themeVariables: {
        primaryColor: "#faf8f2", primaryTextColor: "#161915", primaryBorderColor: "#63675f",
        lineColor: "#63675f", secondaryColor: "#e8edff", tertiaryColor: "#f1eee7",
        clusterBkg: "#f1eee7", clusterBorder: "#b7b9b0", edgeLabelBackground: "#faf8f2",
      },
      flowchart: { htmlLabels: false, curve: "linear", nodeSpacing: 30, rankSpacing: 40 },
    });
    return mermaid;
  }).catch(error => { renderer = undefined; throw error; });
  return renderer;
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

  useEffect(() => {
    let cancelled = false;
    setError(false);
    async function render() {
      try {
        const mermaid = await loadRenderer();
        const result = await mermaid.render(`architecture-${id}-${++renderSequence}`, code);
        if (!cancelled) setSvg(result.svg);
      } catch {
        if (!cancelled) setError(true);
      }
    }
    void render();
    return () => { cancelled = true; };
  }, [code, id]);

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
