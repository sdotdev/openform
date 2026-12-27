import { lazy, Suspense, useRef, useState } from "react"
import {
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  RotateCwIcon,
  ScanIcon,
} from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { armTouchesLid } from "./geometry"

// Three.js is large, so it loads only when a screen shows the twin.
const TwinScene = lazy(() => import("./TwinScene"))

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v))

export function TwinView({
  angle,
  lidLength,
  ghostLidLength,
  className,
}: {
  angle: number
  lidLength: number
  ghostLidLength?: number
  className?: string
}) {
  const [turn, setTurn] = useState(18)
  const [zoom, setZoom] = useState(1)
  const drag = useRef<number | null>(null)
  const clash = armTouchesLid(angle, lidLength)

  const rotate = (by: number) => setTurn((t) => clamp(t + by, -70, 70))
  const scale = (by: number) => setZoom((z) => clamp(z * by, 0.6, 2))
  const reset = () => {
    setTurn(18)
    setZoom(1)
  }

  return (
    <div
      className={cn(
        "relative min-h-0 overflow-hidden bg-[var(--twin-stage)]",
        className
      )}
    >
      <div
        role="img"
        tabIndex={0}
        aria-label={`3D view of the desk arm at ${angle} degrees. ${clash ? "The arm overlaps the lid." : "The arm is clear of the lid."} Arrow keys turn, plus and minus zoom, zero resets.`}
        className="absolute inset-0 focus-visible:-outline-offset-4"
        onKeyDown={(e) => {
          const actions: Record<string, () => void> = {
            ArrowLeft: () => rotate(-10),
            ArrowRight: () => rotate(10),
            "+": () => scale(1.15),
            "=": () => scale(1.15),
            "-": () => scale(1 / 1.15),
            "0": reset,
          }
          if (actions[e.key]) {
            e.preventDefault()
            actions[e.key]()
          }
        }}
        onPointerDown={(e) => {
          drag.current = e.clientX
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current === null) return
          rotate((drag.current - e.clientX) * 0.4)
          drag.current = e.clientX
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <Suspense
          fallback={
            <p className="p-4 text-muted-foreground">Loading the 3D view…</p>
          }
        >
          <TwinScene
            angle={angle}
            lidLength={lidLength}
            ghostLidLength={ghostLidLength}
            turn={turn}
            zoom={zoom}
          />
        </Suspense>
      </div>
      <div
        role="toolbar"
        aria-label="3D view"
        className="absolute top-2 right-2 flex gap-0.5 rounded-lg border bg-popover p-0.5"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Turn left"
          onClick={() => rotate(-10)}
        >
          <RotateCcwIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Turn right"
          onClick={() => rotate(10)}
        >
          <RotateCwIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom out"
          onClick={() => scale(1 / 1.15)}
        >
          <MinusIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom in"
          onClick={() => scale(1.15)}
        >
          <PlusIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reset view"
          onClick={reset}
        >
          <ScanIcon aria-hidden />
        </Button>
      </div>
    </div>
  )
}
