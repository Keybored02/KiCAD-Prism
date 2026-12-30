import type { ComponentType } from "react";
import { BookOpen, Box, FileText, FlaskConical, FolderOpen, History, MessagesSquare, PlayCircle, ShieldCheck } from "lucide-react";

import { SupplyNavIcon } from "@/features/supply/supply-nav-icon";
import { canOpenSupply } from "@/lib/roles";
import type { UserRole } from "@/types/auth";

/**
 * Which revision of the project a section works on: the branch or commit
 * selected on the page, Prism's checkout, or one of its own.
 */
export type SectionRevision = "selected" | "checkout" | "own";

type SectionDescriptor = {
    id: string;
    label: string;
    icon: ComponentType<{ className?: string }>;
    revision: SectionRevision;
    /** For a section with its own revision: the end of "<label> ...", said while another one is selected. */
    uses?: string;
    /** The section wants the room: the sidebar starts as an icon rail. */
    rail?: boolean;
    /** Who has the section. Everybody without it. */
    available?: (role: UserRole | null | undefined, simStudio: boolean) => boolean;
};

/** The project's sections, in the order of the sidebar. What a section shows is in `ProjectDetailPage`. */
const SECTIONS = [
    { id: "overview", label: "Overview", icon: FileText, revision: "selected" },
    { id: "history", label: "History", icon: History, revision: "selected" },
    { id: "visualizers", label: "Visualizers", icon: Box, revision: "selected", rail: true },
    { id: "review", label: "Review", icon: MessagesSquare, revision: "own", uses: "shows the threads of every revision" },
    { id: "workflows", label: "Workflows", icon: PlayCircle, revision: "checkout" },
    {
        id: "release-studio",
        label: "Release Studio",
        icon: ShieldCheck,
        revision: "own",
        uses: "builds the commit chosen in its Source step",
    },
    {
        id: "simulation-studio",
        label: "Simulation Studio",
        icon: FlaskConical,
        revision: "own",
        uses: "uses the revision of each simulation",
        rail: true,
        // Only when the backend serves it.
        available: (_role, simStudio) => simStudio,
    },
    {
        id: "supply",
        label: "Supply",
        icon: SupplyNavIcon,
        revision: "own",
        uses: "uses the project's latest BOM",
        available: canOpenSupply,
    },
    { id: "assets", label: "Assets Portal", icon: FolderOpen, revision: "selected" },
    { id: "documentation", label: "Documentation", icon: BookOpen, revision: "selected" },
] as const satisfies readonly SectionDescriptor[];

export type ProjectSection = (typeof SECTIONS)[number]["id"];
export type ProjectSectionInfo = SectionDescriptor & { id: ProjectSection };

const PROJECT_SECTIONS: readonly ProjectSectionInfo[] = SECTIONS;

/** The section a link names, and Overview for one that does not exist. */
export function projectSection(id: string | null): ProjectSectionInfo {
    return PROJECT_SECTIONS.find((section) => section.id === id) ?? PROJECT_SECTIONS[0];
}

/** The sections this user has, in order. */
export function availableSections(role: UserRole | null | undefined, simStudio: boolean): ProjectSectionInfo[] {
    return PROJECT_SECTIONS.filter((section) => section.available?.(role, simStudio) ?? true);
}
