import { useEffect, useState } from "react"
import { Canvas, useThree } from "@react-three/fiber"

import { useTheme } from "@/components/theme-provider"
import { ARM, LID, PIVOT, armTouchesLid } from "./geometry"

const TOKENS = [
  "stage",
  "grid",
  "body",
  "servo",
  "arm",
  "lid",
  "clash",
] as const
type Palette = Record<(typeof TOKENS)[number], string>

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement)
  return Object.fromEntries(
    TOKENS.map((t) => [t, css.getPropertyValue(`--twin-${t}`).trim()])
  ) as Palette
}

/** Colours come from the CSS variables, so the 3D view follows the theme. */
function usePalette() {
  const { theme } = useTheme()
  const [palette, setPalette] = useState(readPalette)
  useEffect(() => {
    // The theme class is applied in the provider's effect, which runs after this one.
    const update = () => setPalette(readPalette())
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    })
    update()
    return () => observer.disconnect()
  }, [theme])
  return palette
}

function Camera({ turn, zoom }: { turn: number; zoom: number }) {
  const get = useThree((s) => s.get)
  const size = useThree((s) => s.size)
  useEffect(() => {
    const { camera, invalidate } = get()
    const rad = (turn * Math.PI) / 180
    const distance = 560
    camera.position.set(
      Math.sin(rad) * distance + 20,
      190,
      Math.cos(rad) * distance
    )
    camera.lookAt(20, 58, 0)
    // Fit the 230 by 180 mm model into whatever space the panel has.
    camera.zoom = Math.min(size.width / 250, size.height / 210) * zoom
    camera.updateProjectionMatrix()
    invalidate()
  }, [get, size, turn, zoom])
  return null
}

function Block({
  size,
  position,
  color,
  opacity = 1,
}: {
  size: [number, number, number]
  position: [number, number, number]
  color: string
  opacity?: number
}) {
  return (
    <mesh position={position}>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  )
}

export default function TwinScene({
  angle,
  lidLength,
  turn,
  zoom,
  ghostLidLength,
}: {
  angle: number
  lidLength: number
  turn: number
  zoom: number
  ghostLidLength?: number
}) {
  const p = usePalette()
  const clash = armTouchesLid(angle, lidLength)
  return (
    <Canvas
      orthographic
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ near: 1, far: 2000 }}
      aria-hidden
    >
      <color attach="background" args={[p.stage]} />
      <Camera turn={turn} zoom={zoom} />
      <ambientLight intensity={1.4} />
      <directionalLight position={[120, 260, 200]} intensity={1.8} />
      <gridHelper args={[320, 16, p.grid, p.grid]} position={[20, -12, 0]} />
      {/* base and lid post */}
      <Block size={[190, 18, 80]} position={[35, -2, 0]} color={p.body} />
      <Block
        size={[8, 92, 34]}
        position={[LID.right + 4, 53, 0]}
        color={p.body}
      />
      {/* lid */}
      <Block
        size={[lidLength, LID.height, 46]}
        position={[LID.right - lidLength / 2, LID.y, 0]}
        color={clash ? p.clash : p.lid}
      />
      {ghostLidLength !== undefined && (
        <Block
          size={[ghostLidLength, LID.height + 1, 47]}
          position={[LID.right - ghostLidLength / 2, LID.y, 0]}
          color={p.servo}
          opacity={0.55}
        />
      )}
      {/* servo */}
      <Block size={[28, 24, 30]} position={[PIVOT.x, 19, -6]} color={p.servo} />
      {/* arm */}
      <group
        position={[PIVOT.x, PIVOT.y, 14]}
        rotation={[0, 0, (angle * Math.PI) / 180]}
      >
        <Block
          size={[ARM.length, ARM.width, 12]}
          position={[ARM.length / 2, 0, 0]}
          color={p.arm}
        />
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[9, 9, 15, 24]} />
          <meshStandardMaterial color={p.arm} />
        </mesh>
      </group>
    </Canvas>
  )
}
