import * as React from "react"

export interface RestingMouse {
  /** The page is about to move under the mouse: what comes to lie there was not pointed at. */
  rest: () => void
  /** Whether someone points here with the mouse, for `pointerenter`. */
  points: (e: React.PointerEvent) => boolean
  /** Whether the mouse just moved again after a rest, for `pointermove`: it may be inside already. */
  wakes: (e: React.PointerEvent) => boolean
}

/** Tells a mouse that points at something from one that only lies there after the page has scrolled. */
export function useRestingMouse(): RestingMouse {
  const last = React.useRef({ x: -1, y: -1 })
  const resting = React.useRef(false)
  React.useEffect(() => {
    // after the handlers in the page, which want to know whether this is the move that ends the rest
    const on = (e: PointerEvent) => {
      if (e.clientX === last.current.x && e.clientY === last.current.y) return
      last.current = { x: e.clientX, y: e.clientY }
      resting.current = false
    }
    window.addEventListener("pointermove", on, { passive: true })
    window.addEventListener("pointerdown", on, { passive: true })
    return () => {
      window.removeEventListener("pointermove", on)
      window.removeEventListener("pointerdown", on)
    }
  }, [])
  return React.useMemo(() => {
    const moved = (e: React.PointerEvent) => e.clientX !== last.current.x || e.clientY !== last.current.y
    return {
      rest: () => {
        resting.current = true
      },
      points: (e) => e.pointerType === "mouse" && (!resting.current || moved(e)),
      wakes: (e) => e.pointerType === "mouse" && resting.current && moved(e),
    }
  }, [])
}
