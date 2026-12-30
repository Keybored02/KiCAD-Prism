/** How a file should open when its name is selected. */

const CAD_FILE = /\.(kicad_pcb|kicad_sch|kicad_pro|kicad_sym|kicad_mod)$/i;
const BROWSER_FILE = /\.(pdf|html?|png|jpe?g|gif|webp|bmp|svg)$/i;

// Reports, and the netlists, models and logs of ngspice, LTspice, Xyce and gnucap.
const TEXT_FILE = /\.(txt|log|rpt|cir|ckt|sp|spice|net|lib|mod|mdl|sub|subckt|inc)$/i;

export const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);
export const isPdf = (name: string) => /\.pdf$/i.test(name);
export const isImage = (name: string) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name);
export const isWebPage = (name: string) => /\.html?$/i.test(name);

export const isSchematic = (name: string) => /\.kicad_sch$/i.test(name);
/** STEP files, which only the server can convert for the 3D viewer. */
export const isStep = (name: string) => /\.(step|stp|stpz|step\.gz|stp\.gz)$/i.test(name);
export const isGlb = (name: string) => /\.glb$/i.test(name);
export const isModel = (name: string) => isStep(name) || isGlb(name) || /\.(stl|wrl|wrz|obj|ply|3mf)$/i.test(name);
export const isTable = (name: string) => /\.(csv|tsv)$/i.test(name);
/** Whether the file opens over the page, in `FileDialog`. */
export const opensInDialog = (name: string) =>
  isMarkdown(name) || isTable(name) || isSchematic(name) || isModel(name) || TEXT_FILE.test(name);

export type HistoryFileOpenAction = "visualizer" | "dialog" | "browser" | "none";

/** `outsideDesign`: a schematic the project's design does not use, which the Visualizers cannot show. */
export function historyFileOpenAction(filename: string, outsideDesign = false): HistoryFileOpenAction {
  const name = filename.split(/[/\\]/).pop() || filename;
  if (CAD_FILE.test(name) && !(outsideDesign && isSchematic(name))) return "visualizer";
  if (opensInDialog(name)) return "dialog";
  if (BROWSER_FILE.test(name)) return "browser";
  return "none";
}

export function visualizerTabForFile(filename: string): "pcb" | "sch" | undefined {
  const name = filename.split(/[/\\]/).pop() || filename;
  if (name.endsWith(".kicad_pcb")) return "pcb";
  if (name.endsWith(".kicad_sch")) return "sch";
  return undefined;
}

/** Whether Prism can open the project under the name it had: a KiCad 5 project, a ``.pro``, it cannot. */
export function opensUnderName(earlierName: string | null | undefined): boolean {
    return !earlierName || earlierName.endsWith(".kicad_pro");
}
