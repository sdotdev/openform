/*
  The sample desk arm, in millimetres, as flat 2D shapes seen from the front.
  The overlap test is real arithmetic on these sample sizes. It is not the
  simulator: no firmware, physics or exact solid check runs in this prototype.
*/
export const PIVOT = { x: 0, y: 30 }
export const ARM = { length: 110, width: 12 }
export const LID = {
  right: 122,
  y: 96,
  height: 8,
  longLength: 82,
  shortLength: 20,
}

export function armTouchesLid(angle: number, lidLength: number): boolean {
  const rad = (angle * Math.PI) / 180
  const left = LID.right - lidLength
  for (let s = 0; s <= ARM.length; s += 0.5) {
    for (const side of [-ARM.width / 2, ARM.width / 2]) {
      const x = PIVOT.x + s * Math.cos(rad) - side * Math.sin(rad)
      const y = PIVOT.y + s * Math.sin(rad) + side * Math.cos(rad)
      if (
        x >= left &&
        x <= LID.right &&
        y >= LID.y - LID.height / 2 &&
        y <= LID.y + LID.height / 2
      )
        return true
    }
  }
  return false
}

/** First whole degree, from 0 to 90, at which the arm reaches the lid. */
export function firstContact(lidLength: number): number | null {
  for (let a = 0; a <= 90; a++) if (armTouchesLid(a, lidLength)) return a
  return null
}
