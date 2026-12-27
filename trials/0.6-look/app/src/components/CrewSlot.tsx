/*
  The labelled space for Crew visuals (trials/0.6-look/crew).
  Once that package is merged, render its components here. It takes its
  colours from the variables in src/tokens.css.
*/
import { cn } from "cn"

export function CrewSlot({
  title,
  children,
  className,
}: {
  title: string
  children?: React.ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={title}
      data-crew-slot
      className={cn(
        "flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input p-4 text-center",
        className
      )}
    >
      <h2 className="font-medium">{title}</h2>
      <p className="max-w-[48ch] text-muted-foreground">
        {children ??
          "Space reserved. The Crew visuals package is not connected yet."}
      </p>
    </section>
  )
}
