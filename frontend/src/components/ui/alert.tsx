import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg px-3 py-2.5 text-xs/relaxed ring-1 has-[>svg]:grid-cols-[1rem_1fr] has-[>svg]:gap-x-2.5 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground ring-foreground/10",
        info: "bg-primary/5 text-foreground ring-primary/30 [&>svg]:text-primary",
        warning: "bg-warning/10 text-foreground ring-warning/40 [&>svg]:text-warning [&_[data-slot=alert-description]]:text-foreground",
        destructive: "bg-destructive/10 text-destructive ring-destructive/30 [&>svg]:text-destructive [&_[data-slot=alert-description]]:text-foreground",
        success: "bg-success/10 text-foreground ring-success/40 [&>svg]:text-success",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const STRIP_BORDER = {
  default: "border-border",
  info: "border-primary/30",
  warning: "border-warning/40",
  destructive: "border-destructive/30",
  success: "border-success/40",
}

function Alert({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" role="alert" className={cn(alertVariants({ variant }), className)} {...props} />
}

/** A message across the whole width of a view, under its header. */
function AlertStrip({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert-strip"
      role="alert"
      className={cn(alertVariants({ variant }), "flex min-h-9 shrink-0 items-center gap-2 rounded-none border-b px-4 py-1 ring-0 has-[>svg]:gap-x-2 [&>svg]:shrink-0 [&>svg]:translate-y-0", STRIP_BORDER[variant ?? "default"], className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight", className)}
      {...props}
    />
  )
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("text-muted-foreground col-start-2 grid justify-items-start gap-1 [&_p]:leading-relaxed", className)}
      {...props}
    />
  )
}

export { Alert, AlertStrip, AlertTitle, AlertDescription }
