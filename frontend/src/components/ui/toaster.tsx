import type { CSSProperties } from "react";
import { Toaster as Sonner } from "sonner";

/** Sonner's colours for one kind of toast, from the same tokens as `Alert`. */
const tint = (kind: string, token: string) => ({
  [`--${kind}-bg`]: `color-mix(in srgb, hsl(var(--${token})) 10%, hsl(var(--popover)))`,
  [`--${kind}-border`]: `hsl(var(--${token}) / 0.4)`,
  [`--${kind}-text`]: "hsl(var(--popover-foreground))",
});

const COLOURS = {
  "--normal-bg": "hsl(var(--popover))",
  "--normal-border": "hsl(var(--border))",
  "--normal-text": "hsl(var(--popover-foreground))",
  ...tint("success", "success"),
  ...tint("info", "primary"),
  ...tint("warning", "warning"),
  ...tint("error", "destructive"),
  "--border-radius": "var(--radius)",
} as CSSProperties;

/** The results of actions, in the app's own colours for both themes. */
export function Toaster() {
  return (
    <Sonner
      richColors
      position="top-right"
      style={COLOURS}
      toastOptions={{
        classNames: {
          description: "!text-muted-foreground",
          success: "[&_[data-icon]]:text-success",
          info: "[&_[data-icon]]:text-primary",
          warning: "[&_[data-icon]]:text-warning",
          error: "[&_[data-icon]]:text-destructive",
        },
      }}
    />
  );
}
