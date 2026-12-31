/** How the release looks among the workflows. */
export const RELEASE = {
    name: "Release",
    description: "Who makes each file of a release, and its manufacturing details",
    icon: "rocket",
    save_to: "manufacturing",
} as const;

/** Opens it on the Workflows page, as `?workflow=release`. */
export const RELEASE_PARAM = "release";
