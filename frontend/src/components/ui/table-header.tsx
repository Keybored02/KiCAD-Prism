import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const tableHeaderVariants = cva("text-left text-xs text-muted-foreground", {
  variants: {
    variant: {
      plain: "",
      /** For a table with a border around it. */
      framed: "border-b bg-muted/30",
      /**
       * Stays at the top of the scrolling parent. The cells stick, not the thead: WebKit lets rows show above a
       * sticky thead in a table of many tbodies.
       */
      sticky:
        "[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted [&_th]:shadow-[inset_0_-1px_0_hsl(var(--border))]",
    },
  },
  defaultVariants: { variant: "plain" },
})

/** The row of column names of a table. */
function TableHeader({
  variant,
  className,
  children,
  ...props
}: React.ComponentProps<"thead"> & VariantProps<typeof tableHeaderVariants>) {
  return (
    <thead className={cn(tableHeaderVariants({ variant }), className)} {...props}>
      <tr>{children}</tr>
    </thead>
  )
}

/** A column name, with the padding of the cells under it. Numbers line up at the right, so their name does too. */
function TableHead({ numeric = false, className, ...props }: React.ComponentProps<"th"> & { numeric?: boolean }) {
  return <th scope="col" className={cn("font-medium", numeric && "text-right", className)} {...props} />
}

export { TableHead, TableHeader }
