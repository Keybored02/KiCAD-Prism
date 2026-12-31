/**
 * Plugins whose package in KiCad's repository declares no command, and KiKit's has none at all. The one on PyPI
 * has the command that a workflow needs, so Prism installs that one.
 */
const ON_PYPI: Record<string, { package: string; plugin: string }> = {
    "com.github.yaqwsx.kikit": { package: "KiKit", plugin: "kikit" },
    "org.openscopeproject.InteractiveHtmlBom": { package: "InteractiveHtmlBom", plugin: "interactivehtmlbom" },
};

export const onPypi = (identifier: string) => ON_PYPI[identifier] ?? null;
