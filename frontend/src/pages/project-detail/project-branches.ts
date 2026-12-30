/** The read of a project's branches, shared by the page and by what moves a branch. */
export const projectBranchesKey = (projectId: string) => ["project", projectId, "branches"] as const;
