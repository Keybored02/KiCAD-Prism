/** The rows of a CSV or TSV file. Quoted cells may hold the delimiter, line ends and doubled quotes. */
function parseRows(text: string, delimiter: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (quoted) {
            if (char !== '"') cell += char;
            else if (text[index + 1] === '"') {
                cell += '"';
                index += 1;
            } else quoted = false;
        } else if (char === '"' && cell === "") quoted = true;
        else if (char === delimiter) {
            row.push(cell);
            cell = "";
        } else if (char === "\n") {
            rows.push([...row, cell]);
            row = [];
            cell = "";
        } else cell += char;
    }
    if (cell || row.length > 0) rows.push([...row, cell]);
    return rows.filter((cells) => cells.some((value) => value.trim()));
}

/** The delimiter the first line has most of. Spreadsheets write `;` where the comma is the decimal sign. */
function delimiterOf(text: string): string {
    const line = text.slice(0, text.indexOf("\n") + 1 || undefined).replace(/"[^"]*"/g, "");
    const count = (delimiter: string) => line.split(delimiter).length;
    return [",", ";", "\t"].reduce((best, next) => count(next) > count(best) ? next : best);
}

/** The table in a CSV or TSV file, or null when the text has a single column. */
export function parseTable(text: string): string[][] | null {
    const lines = text.replace(/\r\n?/g, "\n").trimStart();
    const rows = parseRows(lines, delimiterOf(lines));
    return rows.length > 0 && rows[0].length > 1 ? rows : null;
}
