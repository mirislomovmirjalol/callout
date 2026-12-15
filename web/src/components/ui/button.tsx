import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cnMerge as cn } from "@/lib/cn-merge"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-[background-color,color,opacity,transform] duration-150 ease-out outline-none active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--text)] disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-[var(--btn)] text-[var(--btn-t)]",
        destructive: "bg-[var(--red)] text-white",
        outline: "bg-[var(--tile)] text-[var(--text)] hover:bg-[var(--tile-p)]",
        secondary: "bg-[var(--tile)] text-[var(--text)] hover:bg-[var(--tile-p)]",
        ghost: "text-[var(--text2)] hover:bg-[var(--tile)] hover:text-[var(--text)]",
        link: "text-[var(--text)] underline underline-offset-4",
      },
      size: {
        default: "h-12 px-6 text-base",
        xs: "h-8 gap-1 px-3 text-xs",
        sm: "h-10 gap-1.5 px-4 text-sm",
        lg: "h-12 px-7 text-base",
        icon: "size-11",
        "icon-xs": "size-8",
        "icon-sm": "size-10",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
