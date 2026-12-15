import * as React from "react"
import { cnMerge as cn } from "@/lib/cn-merge"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-[52px] w-full min-w-0 rounded-[18px] border-0 bg-[var(--tile)] px-[18px] text-base font-medium outline-none transition-shadow duration-150 placeholder:font-normal placeholder:text-[var(--text2)] focus-visible:shadow-[0_0_0_2px_var(--text)] disabled:pointer-events-none disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Input }
