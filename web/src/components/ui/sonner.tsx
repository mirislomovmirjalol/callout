import { Toaster as Sonner, type ToasterProps } from "sonner"

/** Toasts share the roster's card look: paper surface, hairline border, soft lift, Inter Tight at 13 px. */
const Toaster = ({ ...props }: ToasterProps) => (
  <Sonner
    className="toaster group"
    style={
      {
        "--normal-bg": "var(--card)",
        "--normal-text": "var(--card-foreground)",
        "--normal-border": "var(--border)",
        "--success-bg": "var(--card)",
        "--success-text": "var(--card-foreground)",
        "--success-border": "var(--border)",
        "--error-bg": "var(--card)",
        "--error-text": "var(--destructive)",
        "--error-border": "var(--border)",
        "--border-radius": "14px",
        "--width": "min(22rem, calc(100vw - 1.5rem))",
      } as React.CSSProperties
    }
    toastOptions={{
      classNames: {
        toast: "!shadow-[0_10px_28px_-14px_rgb(0_0_0/0.35)] !font-sans !text-[13px] !font-medium !tracking-normal",
        title: "!font-medium",
        description: "!text-muted-foreground",
      },
    }}
    {...props}
  />
)

export { Toaster }
