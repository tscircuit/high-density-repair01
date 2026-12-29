import { expect, test } from "bun:test"
import { collectProjectionSegments } from "lib/utils/force-improve-segment-helpers"
import { visitProjectionSegmentPairs } from "lib/utils/visitProjectionSegmentPairs"

test("projection sees a moved endpoint in a previously distant block", (): void => {
  const segments = collectProjectionSegments([
    {
      connectionName: "fixed",
      traceThickness: 0.1,
      viaDiameter: 0.3,
      vias: [],
      route: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 2, y: 0, z: 0 },
      ],
    },
    {
      connectionName: "moving",
      traceThickness: 0.1,
      viaDiameter: 0.3,
      vias: [],
      route: Array.from({ length: 33 }, (_, i) => ({
        x: 0.79,
        y: 0.1 + Math.abs(i - 16) * 0.2,
        z: 0,
      })),
    },
  ])
  const visits: number[][] = []
  visitProjectionSegmentPairs(
    segments,
    new Set([1]),
    { traceClearance: 0.1, slack: 0 },
    (i, j, _, leftMovable, rightMovable): boolean => {
      expect(leftMovable).toBe(false)
      expect(rightMovable).toBe(true)
      visits.push([i, j])
      if (i !== 0 || j !== 18) return false
      // Both blocks have already been read. The shared point now lies
      // within clearance of the second fixed segment.
      segments[j]!.start.x += 0.02
      return true
    },
  )
  expect(visits).toEqual([
    [0, 17],
    [0, 18],
    [1, 17],
    [1, 18],
  ])
})
