import { describe, expect, it } from "vitest"

import { stepFrom, tabStop } from "@/lib/grid"

describe("stepFrom", () => {
  it("goes one cell on, and over the dot", () => {
    expect(stepFrom("ArrowRight", 0, 1)).toEqual([0, 2])
    expect(stepFrom("ArrowDown", 0, 1)).toEqual([2, 1])
    expect(stepFrom("ArrowLeft", 1, 2)).toEqual([1, 0])
    expect(stepFrom("ArrowUp", 2, 0)).toEqual([1, 0])
  })
  it("leaves other keys alone", () => {
    expect(stepFrom("Tab", 0, 1)).toBeUndefined()
    expect(stepFrom(" ", 0, 1)).toBeUndefined()
  })
})

describe("tabStop", () => {
  it("starts again when its cell is gone", () => {
    expect(tabStop([2, 1], 3)).toEqual([2, 1])
    expect(tabStop([2, 1], 2)).toEqual([0, 1])
  })
})
