import type { Drawing } from "./drawing";

/** A program whose circuits can be drawn. */
export interface CircuitFormat {
    /** Whether `content` is a circuit of this program. Several of them name their files `.sch`. */
    matches: (content: string) => boolean;
    /** The symbol files the circuit names. */
    symbols: (content: string) => string[];
    /** A file beside the circuit that says where its symbols are. */
    settings?: string;
    /** The folders to look for symbols in, in order, from the circuit's own folder. */
    folders: (settings: string) => string[];
    /** Draws the circuit with the symbols found, by the name `symbols` gave. */
    draw: (content: string, files: ReadonlyMap<string, string>) => Drawing;
}
