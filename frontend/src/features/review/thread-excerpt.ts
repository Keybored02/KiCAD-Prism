import type { Comment } from "@/types/comments";

/** A thread's first line of text, without the marks of its formatting. */
export function threadExcerpt(thread: Pick<Comment, "content" | "contentFormat">): string {
    const lines = thread.content.split("\n");
    if (thread.contentFormat !== "md") return lines.find((line) => line.trim())?.trim() ?? "Attachment";
    for (const line of lines) {
        const text = line
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/^\s*(?:>\s*|#{1,6}\s+|[-*+]\s+|\d+\.\s+|`{3}.*$)+/, "")
            .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
            .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
            .replace(/\\([\\`*_{}[\]()#+.!~>-])/g, "$1")
            .trim();
        if (text) return text;
    }
    return "Attachment";
}
