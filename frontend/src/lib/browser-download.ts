/**
 * Save a file of this site under `filename`, also one the browser could show.
 *
 * It stays in the tab of the click. A download from a new `noreferrer` tab looks
 * like one nobody asked for, and browsers are quicker to hold it back.
 */
export function startBrowserDownload(url: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
