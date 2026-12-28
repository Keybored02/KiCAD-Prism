/** Save a response as a file, under the name the server gave it. For a download that can fail with a reason to show. */
export async function saveResponse(response: Response, fallbackName: string): Promise<void> {
    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name ?? fallbackName;
    link.click();
    URL.revokeObjectURL(url);
}
