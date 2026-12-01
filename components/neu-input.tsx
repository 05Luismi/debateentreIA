import * as React from "react"

import { cn } from "@/lib/utils"

function NeuInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "bg-neu shadow-neu-inset h-12 w-full rounded-2xl px-5 text-sm text-foreground outline-none transition-shadow",
        "placeholder:text-muted-foreground",
        "focus-visible:ring-2 focus-visible:ring-ring/40",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { NeuInput }
