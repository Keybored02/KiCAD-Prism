/** How the release looks among the workflows. */
export const RELEASE = {
    name: "Release",
    description: "Settings for this project's releases",
    icon: "rocket",
    save_to: "manufacturing",
} as const;

/** Opens it on the Workflows page, as `?workflow=release`. */
export const RELEASE_PARAM = "release";
