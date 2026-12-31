import { useCallback, useState } from "react";
import { Download, FileText, Package } from "lucide-react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Skeleton } from "@/components/ui/skeleton";
import { OptionSelect } from "@/components/ui/option-select";
import { EmptyState } from "@/components/ui/empty-state";
import { CreateComponentDialog } from "@/components/workspace/create-component-dialog";
import { canOpenSupply, canWriteCatalog } from "@/lib/roles";
import type { User } from "@/types/auth";
import type { ProjectSupply, ProjectSupplyPart } from "@/types/supply";
import { LoadError } from "./load-error";
import { ProjectBuildFields } from "./project-build-fields";
import { ProjectCostCards, ProjectCostHistory } from "./project-cost-cards";
import { ProjectHeadline } from "./project-headline";
import { OpenPartSheet } from "./open-part-sheet";
import { ProjectSupplyNotes, ProjectSupplyReleases } from "./project-supply-lists";
import { ProjectPartsList } from "./project-parts-list";
import { ProjectReadNow } from "./project-read-now";
import { getProjectSupply } from "./supply-api";
import { keepUsualBuild } from "./tracking-api";
import { SettleBadge } from "./settle-badge";
import { PurchasePlans } from "./purchase-plans";
import { TrackProjectButton } from "./track-project-dialog";
import { useLoaded } from "./use-loaded";
import { OutOfDateChip } from "./out-of-date-chip";

/** The boards and spares a page is worked out for. */
interface Build { boards: number; spares: string }

function costingUrl(projectId: string, variant: string, { boards, spares }: Build): string {
  const query = new URLSearchParams({ build_quantity: String(boards), spares });
  if (variant) query.set("variant", variant);
  return `/api/supply/projects/${encodeURIComponent(projectId)}/costing.zip?${query.toString()}`;
}

/** The costing for the tab's build as a zip: the whole costing, the costing by distributor, the compliance draft and the trade classification, each a CSV. */
function CostingButton({ projectId, variant, build }: { projectId: string; variant: string; build: Build }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={costingUrl(projectId, variant, build)} title="Download the costing as a zip">
        <Download className="h-4 w-4" />Costing
      </a>
    </Button>
  );
}

/** How one product stands in supply: what a build costs and what stops it, its parts, releases and line notes. Reads the stored BOM, not a checked-out commit. */
export function ProjectSupplyTab({ projectId, user, actionsSlot }: { projectId: string; user: User | null; actionsSlot?: HTMLElement | null }) {
  const allowed = canOpenSupply(user?.role);
  const [variant, setVariant] = useState("");
  // What a person set; until then the page is for the project's own boards and spares (100 boards and none when it has none).
  const [boardsChoice, setBoards] = useState<number | null>(null);
  const [sparesChoice, setSpares] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [adding, setAdding] = useState<ProjectSupplyPart | null>(null);
  const fetcher = useCallback(
    (signal: AbortSignal) => getProjectSupply(projectId, variant, boardsChoice ?? undefined, sparesChoice ?? "", signal),
    [projectId, variant, boardsChoice, sparesChoice],
  );
  const loaded = useLoaded<ProjectSupply>(allowed ? `projects/${projectId}/supply/${variant}|${boardsChoice ?? "usual"}|${sparesChoice ?? "usual"}` : null, fetcher, "Could not load the project's supply");
  // The controls stay while a change reloads the page, so a person can go on typing.
  const [last, setLast] = useState<ProjectSupply | null>(null);
  if (loaded.data && loaded.data !== last) setLast(loaded.data);
  const boards = boardsChoice ?? loaded.data?.build_quantity ?? last?.build_quantity ?? 100;
  const spares = sparesChoice ?? loaded.data?.spares ?? last?.spares ?? "0";
  const build = { boards, spares };
  if (!allowed) return <p className="text-sm text-muted-foreground">No access</p>;
  if (loaded.status === "error" && !loaded.data) {
    return (
      <LoadError error={loaded.error} onRetry={loaded.retry} />
    );
  }
  const supply = loaded.data ?? last;
  if (!supply) return <Skeleton className="h-48 w-full" aria-label="Loading the project's supply" />;
  // A part opens its sheet over the page, with `part` in the address so Back closes it.
  const open = (partId: string) => setSearchParams((current) => { const next = new URLSearchParams(current); next.set("part", partId); return next; });
  // The buttons sit on the page's title row when the page gives a place for them, else at the end of this row.
  const actions = (
    <>
      <OutOfDateChip />
      <SettleBadge projectId={projectId} onChanged={loaded.retry} />
      {supply.available ? <CostingButton projectId={projectId} variant={variant} build={build} /> : null}
      <TrackProjectButton projectId={projectId} build={build} onChanged={loaded.retry} />
    </>
  );
  const own = supply.usual_build == null || (supply.usual_build === boards && supply.usual_spares === spares);
  const save = () => void keepUsualBuild(projectId, boards, spares).then(() => loaded.refresh(), (error: unknown) => {
    toast.error(error instanceof Error ? error.message : "Could not save the build");
  });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {supply.variants.length > 0 ? (
          <OptionSelect
            size="sm" label="Design variant" value={variant} onChange={setVariant}
            options={[{ value: "", label: "Base design" }, ...supply.variants.map((name) => ({ value: name, label: name }))]}
          />
        ) : null}
        {supply.available ? <ProjectBuildFields boards={boards} spares={spares} onBoards={setBoards} onSpares={setSpares} onSave={own ? undefined : save} /> : null}
        {actionsSlot === undefined ? <span className="ml-auto flex flex-wrap items-center gap-2">{actions}</span> : null}
      </div>
      {actionsSlot ? createPortal(actions, actionsSlot) : null}
      {supply.available ? (
        // A change of boards reloads the page: the old figures stay, dimmed, so the filters keep their place.
        <div className={`space-y-6 transition-opacity ${loaded.status === "loading" ? "opacity-50" : ""}`} aria-busy={loaded.status === "loading"}>
          <ProjectHeadline supply={supply} boards={boards} onOpenPart={open} />
          <ProjectCostCards supply={supply} boards={boards} onOpenPart={open} />
          <ProjectCostHistory supply={supply} />
          <PurchasePlans projectId={projectId} variant={variant} boards={boards} spares={spares} parts={supply.parts ?? []} canSetDelivery={user?.role === "admin"} />
        </div>
      ) : null}
      {supply.available ? null : supply.has_schematic === false ? (
        <EmptyState icon={FileText} title="No schematic" className="border border-dashed" />
      ) : supply.has_usage ? (
        <EmptyState icon={Package} title="No fitted parts" className="border border-dashed" />
      ) : <ProjectReadNow projectId={projectId} onRead={loaded.retry} />}
      <ProjectSupplyReleases projectId={projectId} releases={supply.releases} />
      <ProjectSupplyNotes supply={supply} />
      {supply.available ? (
        <section aria-label="Parts" className="space-y-2">
          <Heading level="block">Parts</Heading>
          <ProjectPartsList
            projectId={projectId} variant={variant} boards={boardsChoice ?? undefined} spares={sparesChoice ?? undefined} currency={supply.rollup?.currency ?? ""} selectedId={searchParams.get("part")} onOpen={open}
            onAddToLibrary={canWriteCatalog(user?.role) ? setAdding : undefined}
          />
        </section>
      ) : null}
      <OpenPartSheet user={user} />
      {adding ? (
        <CreateComponentDialog
          key={adding.key}
          open
          onOpenChange={(next) => { if (!next) setAdding(null); }}
          initial={{ value: "", manufacturer: adding.manufacturer, manufacturerPartNumber: adding.mpn }}
          onCreated={() => loaded.refresh()}
        />
      ) : null}
    </div>
  );
}
