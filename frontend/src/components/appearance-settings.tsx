import { Monitor, Moon, Sun } from "lucide-react";

import { Heading } from "@/components/ui/heading";
import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { setThemeChoice, useThemeChoice, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";

const THEMES: { value: ThemeChoice; label: string; icon: typeof Moon }[] = [
    { value: "dark", label: "Dark", icon: Moon },
    { value: "light", label: "Light", icon: Sun },
    { value: "system", label: "System", icon: Monitor },
];

/** Settings, Appearance: the theme of this browser. */
export function AppearanceSettings() {
    const choice = useThemeChoice();
    return (
        <div className="space-y-4">
            <Heading level="section">Appearance</Heading>
            <div className="flex items-center justify-between gap-4">
                <span id="theme-label" className="text-sm">Theme in this browser</span>
                <div role="group" aria-labelledby="theme-label" className={SEGMENT_GROUP}>
                    {THEMES.map(({ value, label, icon: Icon }) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={choice === value}
                            className={cn(segmentItem(choice === value), "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                            onClick={() => setThemeChoice(value)}
                        >
                            <Icon className="h-3.5 w-3.5" />
                            {label}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
