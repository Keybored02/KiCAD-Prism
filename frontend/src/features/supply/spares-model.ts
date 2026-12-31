/** Spares as the server writes them: a percent, "auto" (by package at the usual percents) or "auto:2:0.5". */
export type Spares = { kind: "every"; percent: number } | { kind: "package"; small: number; others: number };

export const BY_PACKAGE: Spares = { kind: "package", small: 2, others: 0 };

export function readSpares(text: string): Spares {
  const [kind, small, others] = text.split(":");
  if (kind !== "auto") return { kind: "every", percent: Number(kind) || 0 };
  return small === undefined ? BY_PACKAGE : { kind: "package", small: Number(small) || 0, others: Number(others) || 0 };
}

export function sparesText(spares: Spares): string {
  if (spares.kind === "every") return String(spares.percent);
  return spares.small === 2 && spares.others === 0 ? "auto" : `auto:${spares.small}:${spares.others}`;
}
