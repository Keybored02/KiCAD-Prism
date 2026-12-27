import { CircleQuestionMark, ListTodo, MessageSquare, StickyNote, type LucideIcon } from "lucide-react";

import { commentClassLabel, type CommentClass } from "@/types/comments";

const ICONS: Record<CommentClass, LucideIcon> = {
    general: MessageSquare,
    observation: StickyNote,
    question: CircleQuestionMark,
    task: ListTodo,
};

/** The icon of a comment's class. `labelled` when no text beside it names the class. */
export function CommentClassIcon({ value, labelled = false }: { value: CommentClass; labelled?: boolean }) {
    const Icon = ICONS[value];
    return labelled ? <Icon role="img" aria-label={commentClassLabel(value)} /> : <Icon aria-hidden="true" />;
}
