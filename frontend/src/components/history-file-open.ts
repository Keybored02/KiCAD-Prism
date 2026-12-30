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
/** A circuit of another program than KiCad. Other files use the name too, so one that is not a circuit opens as text. */
export const isCircuit = (name: string) => /\.(sch|asc)$/i.test(name);
/** STEP files, which only the server can convert for the 3D viewer. */
export const isStep = (name: string) => /\.(step|stp|stpz|step\.gz|stp\.gz)$/i.test(name);
export const isGlb = (name: string) => /\.glb$/i.test(name);
export const isModel = (name: string) => isStep(name) || isGlb(name) || /\.(stl|wrl|wrz|obj|ply|3mf)$/i.test(name);
export const isTable = (name: string) => /\.(csv|tsv)$/i.test(name);
/** Whether the file opens over the page, in `FileDialog`. */
export const opensInDialog = (name: string) =>
  isMarkdown(name) || isTable(name) || isSchematic(name) || isCircuit(name) || isModel(name) || TEXT_FILE.test(name);

/** Whether two versions of the file are compared as text or side by side. A sheet and a board have Design Comparison. */
export const comparesAsDocument = (name: string) =>
  (opensInDialog(name) && !isSchematic(name) && !isModel(name)) || isPdf(name) || isImage(name);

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

/** Where the Visualizers show a file: the tab, and the sheet for a schematic. */
export interface VisualizerPlace {
    action: "visualizer";
    tab: "pcb" | "sch";
    page?: string;
}

/** The name the Visualizers give the first sheet, whatever its file is called. */
const FIRST_SHEET = "root.kicad_sch";

/** The file that a view of the Visualizers shows: the layout, or a sheet by the name it has there. */
export function visualizerFile(projectFile: string, view: "pcb" | "sch", page = FIRST_SHEET): string {
    const stem = projectFile.replace(/\.[^./]+$/, "");
    if (view === "pcb") return `${stem}.kicad_pcb`;
    if (page === FIRST_SHEET) return `${stem}.kicad_sch`;
    const folders = projectFile.split("/").slice(0, -1);
    for (const part of page.split("/")) {
        if (part === "..") folders.pop();
        else folders.push(part);
    }
    return folders.join("/");
}

/**
 * How to show exactly this file. Paths start from the top of the repository.
 * `projectFile` is null when it is not known, and undefined when the project
 * cannot be opened. The Visualizers show only the layout with the project's name.
 */
export function wayToOpen(
    path: string, projectFile: string | null | undefined, outsideDesign = false,
): VisualizerPlace | { action: "dialog" | "browser" | "download" } {
    const stem = projectFile?.replace(/\.kicad_pro$/, "");
    if (projectFile !== undefined && path.endsWith(".kicad_pcb") && (!stem || path === `${stem}.kicad_pcb`)) {
        return { action: "visualizer", tab: "pcb" };
    }
    if (projectFile !== undefined && isSchematic(path) && !outsideDesign) {
        const folder = projectFile ? projectFile.slice(0, projectFile.lastIndexOf("/") + 1) : "";
        const page = path.startsWith(folder) ? path.slice(folder.length) : path;
        return { action: "visualizer", tab: "sch", page: path === `${stem}.kicad_sch` ? FIRST_SHEET : page };
    }
    const action = historyFileOpenAction(path, true);
    return { action: action === "dialog" || action === "browser" ? action : "download" };
}
