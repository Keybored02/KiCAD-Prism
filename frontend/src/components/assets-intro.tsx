import { Link, useSearchParams } from "react-router-dom";

import { LatestRelease } from "@/components/latest-release";
import { countOutdated, type OutputOrigins } from "@/components/output-provenance";

/** What the files in Assets Portal are: working files, with the release to use instead when there is one. */
export function AssetsIntro({ projectId, commit, origins }: {
    projectId: string;
    commit: string | null;
    origins: (OutputOrigins | undefined)[];
}) {
    const [searchParams] = useSearchParams();
    const outdated = origins.reduce((sum, each) => sum + countOutdated(each), 0);
    const workflows = new URLSearchParams(searchParams);
    workflows.set("section", "workflows");
    return (
        <div className="space-y-1 text-sm text-muted-foreground lg:col-span-2">
            <p>
                These are working files, not a release. <LatestRelease projectId={projectId} commit={commit} />
            </p>
            {outdated > 0 && (
                <p>
                    {outdated === 1 ? "1 file is" : `${outdated} files are`} older than the last change to the design.
                    {/* Workflows run on the checkout: they do not change what an older commit shows. */}
                    {!searchParams.has("commit") && (
                        <>
                            {" "}
                            <Link to={`?${workflows}`} className="text-foreground hover:underline">
                                Generate them again in Workflows
                            </Link>
                        </>
                    )}
                </p>
            )}
        </div>
    );
}
