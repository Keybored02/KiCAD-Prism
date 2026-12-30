import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/** The look of a title, for an element that cannot be a `Heading`, such as the `summary` of a folded block. */
const headingVariants = cva("font-semibold", {
  variants: {
    level: {
      section: "text-lg",
      group: "text-sm",
      block: "text-xs uppercase tracking-wider text-muted-foreground",
    },
  },
})

/** The title of a section of the app, of a group on a page, or of a block in a sheet or panel. */
function Heading({
  as: Tag = "h3",
  level,
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement> &
  Required<VariantProps<typeof headingVariants>> & { as?: "h2" | "h3" | "h4" | "p" }) {
  return <Tag data-slot="heading" className={cn(headingVariants({ level }), className)} {...props} />
}

export { Heading, headingVariants }
