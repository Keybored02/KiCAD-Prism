import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Boxes, FileSpreadsheet, FolderKanban, LayoutDashboard, LineChart, ListChecks, Plug, Settings, ShieldAlert, type LucideIcon } from "lucide-react";

import { Heading } from "@/components/ui/heading";
import { Button } from "@/components/ui/button";
import { StudioTabsList, StudioTabsTrigger } from "@/components/ui/studio-tabs";
import { Tabs } from "@/components/ui/tabs";
import { LoadingState } from "@/components/ui/loading-state";
import { canOpenSupply } from "@/lib/roles";
import type { User } from "@/types/auth";
import { getLibraryComponentOf } from "./supply-api";
import { useReviewWaiting } from "./review-page";
import { resolvePlace, type SupplyTab } from "./supply-views";
import { OutOfDateChip } from "./out-of-date-chip";

const DashboardView = lazy(() => import("./dashboard-view").then((module) => ({ default: module.DashboardView })));
const BomFileView = lazy(() => import("./bom-file-view").then((module) => ({ default: module.BomFileView })));
const SavedBomCheckView = lazy(() => import("./saved-bom-check-view").then((module) => ({ default: module.SavedBomCheckView })));
const PartsView = lazy(() => import("./parts-view").then((module) => ({ default: module.PartsView })));
const InsightsView = lazy(() => import("./insights-view").then((module) => ({ default: module.InsightsView })));
const ProjectsView = lazy(() => import("./projects-view").then((module) => ({ default: module.ProjectsView })));
const ReviewPage = lazy(() => import("./review-page").then((module) => ({ default: module.ReviewPage })));
const SourcesView = lazy(() => import("./sources-view").then((module) => ({ default: module.SourcesView })));

const SettingsDialog = lazy(() => import("./settings-view").then((module) => ({ default: module.SettingsDialog })));

const VIEWS: ReadonlyArray<{ id: SupplyTab; label: string; title: string; icon: LucideIcon }> = [
  { id: "dashboard", label: "Dashboard", title: "Dashboard", icon: LayoutDashboard },
  { id: "tracking", label: "Tracking", title: "Tracking", icon: Boxes },
  { id: "projects", label: "Projects", title: "Projects", icon: FolderKanban },
  { id: "insights", label: "Insights", title: "Insights", icon: LineChart },
  { id: "review", label: "Review", title: "Review", icon: ListChecks },
  { id: "sources", label: "Sources", title: "Sources", icon: Plug },
];

/** The BOM file tool has a page of its own under Tracking. */
const BOM_FILE = { title: "BOM File", icon: FileSpreadsheet };

function isSupplyView(value: string): value is SupplyTab {
  return VIEWS.some((view) => view.id === value);
}

/** The Supply section: stock, matching and sourcing. Tabs are added as they ship. */
export function SupplyWorkspace({ user }: { user: User | null }) {
  const [searchParams, setSearchParams] = useSearchParams();
  // Old addresses (overview, inbox, market, planning, bom-file) lead to the tab that took them over.
  const place = resolvePlace(searchParams.get("supplyView"), searchParams.get("tool"));
  const view = place.tab;
  const bomFile = place.tool === "bom-file";
  const savedCheck = bomFile ? searchParams.get("check") : null;
  const current = bomFile ? BOM_FILE : (VIEWS.find((item) => item.id === view) ?? VIEWS[0]);
  // The Parts tab puts its buttons here, on the right of the page title.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Counted again whenever the tab changes, so a decision made on Review shows when leaving it.
  const reviewWaiting = useReviewWaiting(canOpenSupply(user?.role));
  // A link to one part opens the component it counts for, on its Supply tab; a part the library has no component for opens its
  // sheet on Tracking.
  const linkedPart = searchParams.get("supplyView") === "part" ? searchParams.get("part") : null;
  const navigate = useNavigate();
  useEffect(() => {
    if (!linkedPart) return undefined;
    const controller = new AbortController();
    const toTracking = () => setSearchParams((current) => {
      const updated = new URLSearchParams(current);
      updated.set("supplyView", "tracking");
      return updated;
    }, { replace: true });
    getLibraryComponentOf(linkedPart, controller.signal).then(({ component_id: componentId }) => {
      if (componentId) navigate(`/?section=library-manager&libraryView=catalog&component=${encodeURIComponent(componentId)}&componentTab=sourcing`, { replace: true });
      else toTracking();
    }, () => { if (!controller.signal.aborted) toTracking(); });
    return () => controller.abort();
  }, [linkedPart, navigate, setSearchParams]);

  if (!canOpenSupply(user?.role)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <ShieldAlert className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm font-medium">Supply data is not available to your role</p>
      </div>
    );
  }

  const setView = (next: SupplyTab) => {
    setSearchParams((current) => {
      const updated = new URLSearchParams(current);
      updated.set("section", "supply");
      updated.set("supplyView", next);
      // The open part is drawn by whichever tab is shown; the search and scope stay with the Parts tab, which keeps them.
      updated.delete("part");
      updated.delete("tool");
      updated.delete("check");
      updated.delete("reading");
      return updated;
    });
  };
  // The BOM File page itself, or one saved check on it, as its last reading or an earlier one.
  const openCheck = (check: string | null, reading: string | null = null) => {
    setSearchParams((current) => {
      const updated = new URLSearchParams(current);
      for (const [key, value] of Object.entries({ check, reading })) {
        if (value) updated.set(key, value);
        else updated.delete(key);
      }
      return updated;
    });
  };
  const back = savedCheck ? "Back to BOM File" : "Back to Tracking";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b bg-card pr-3">
      <Tabs
        value={view}
        onValueChange={(next) => { if (isSupplyView(next)) setView(next); }}
        className="gap-0 px-3 py-1.5"
      >
        <StudioTabsList aria-label="Supply sections">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <StudioTabsTrigger key={id} value={id} className="gap-1.5">
              <Icon className="h-4 w-4" />
              {label}
              {id === "review" && reviewWaiting ? <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground" aria-label={`${reviewWaiting} waiting`}>{reviewWaiting}</span> : null}
            </StudioTabsTrigger>
          ))}
        </StudioTabsList>
      </Tabs>
      </div>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          {bomFile ? (
            <Button variant="ghost" size="icon-sm" aria-label={back} title={back} onClick={() => { if (savedCheck) openCheck(null); else setView("tracking"); }}><ArrowLeft /></Button>
          ) : null}
          <current.icon className="h-5 w-5 text-primary" />
          <Heading as="h2" level="section">{current.title}</Heading>
        </div>
        <div className="flex items-center gap-2">
          <OutOfDateChip />
          <div ref={setHeaderSlot} className="flex items-center gap-2" />
          <Button variant="outline" size="icon" aria-label="Supply settings" title="Supply settings" onClick={() => setSettingsOpen(true)}><Settings className="h-4 w-4" /></Button>
        </div>
      </header>
      <Suspense fallback={<LoadingState label="Loading" className="h-full" />}>
        <div className="min-h-0 flex-1 overflow-hidden">
          {/* Only the shown tab is mounted; a return to a tab starts from what the store kept and reads again behind it. */}
          <div key={bomFile ? `bom-file/${savedCheck ?? ""}` : view} className="h-full">
            {view === "dashboard" && <DashboardView user={user} />}
            {view === "tracking" && !bomFile && <PartsView user={user} headerSlot={headerSlot} />}
            {bomFile && !savedCheck && <BomFileView user={user} headerSlot={headerSlot} onOpenCheck={(id) => openCheck(id)} />}
            {savedCheck ? <SavedBomCheckView id={savedCheck} reading={searchParams.get("reading")} user={user} headerSlot={headerSlot} onReading={(reading) => openCheck(savedCheck, reading)} onDeleted={() => openCheck(null)} /> : null}
            {view === "projects" && <ProjectsView user={user} />}
            {view === "insights" && <InsightsView user={user} />}
            {view === "review" && <ReviewPage user={user} />}
            {view === "sources" && <SourcesView user={user} headerSlot={headerSlot} />}
          </div>
        </div>
      </Suspense>
      {settingsOpen ? <Suspense fallback={null}><SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} user={user} /></Suspense> : null}
    </div>
  );
}
