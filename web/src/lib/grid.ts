const STEPS: Record<string, readonly [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
}

/**
 * Where an arrow key goes from a cell in a table that has the same names in its rows and columns: over the
 * dot where one meets itself. It may be past the edge. Nothing for other keys.
 */
export function stepFrom(key: string, i: number, j: number): [row: number, col: number] | undefined {
  const step = STEPS[key]
  if (!step) return
  const [r, c] = [i + step[0], j + step[1]]
  return r === c ? [r + step[0], c + step[1]] : [r, c]
}

/** The one cell that Tab stops at, also after the table got smaller. */
export const tabStop = ([i, j]: readonly [number, number], size: number): readonly [number, number] =>
  i < size && j < size && i !== j ? [i, j] : [0, 1]
