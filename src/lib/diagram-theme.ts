/** Semantic diagram classes keep their meaning when the site's palette changes. */
export interface DiagramColors {
  ink: string;
  muted: string;
  paper: string;
  surface: string;
  blue: string;
  plannedBg: string;
  plannedBorder: string;
  plannedInk: string;
  partialBg: string;
  partialInk: string;
  workingBg: string;
  workingBorder: string;
  workingInk: string;
  closedBg: string;
  closedInk: string;
}

export function themedDiagram(code: string, colors: DiagramColors): string {
  const source = code.replace(/^\s*classDef\s+(?:planned|partial|working|closed|boundary)\s+[^\n]*(?:\n|$)/gm, "");
  return [source,
    `classDef planned fill:${colors.plannedBg},stroke:${colors.plannedBorder},stroke-width:2px,stroke-dasharray:6 4,color:${colors.plannedInk}`,
    `classDef partial fill:${colors.partialBg},stroke:${colors.blue},color:${colors.partialInk}`,
    `classDef working fill:${colors.workingBg},stroke:${colors.workingBorder},stroke-width:3px,color:${colors.workingInk}`,
    `classDef closed fill:${colors.closedBg},stroke:${colors.muted},color:${colors.closedInk}`,
    `classDef boundary fill:${colors.partialBg},stroke:${colors.blue},color:${colors.ink}`,
  ].join("\n");
}
