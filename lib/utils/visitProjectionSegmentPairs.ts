import type { ProjectionSegment } from "./force-improve-segment-helpers"

type SegmentBlock = {
  start: number
  end: number
  movable: boolean
  revision: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

type PairCheck =
  | "crossing"
  | "contact"
  | { traceClearance: number; slack: number }

type PairVisitor = (
  leftIndex: number,
  rightIndex: number,
  requiredDistance: number,
  leftMovable: boolean,
  rightMovable: boolean,
) => boolean | void

// Adjacent grid segments usually occupy a very small part of a long trace.
const BLOCK_SIZE = 16

/**
 * Visit close pairs in the original segment order. Projection moves points
 * in place, so querying a static spatial index once per pass is insufficient.
 * The visitor returns true if it moved the right route. A left route cannot
 * appear on the right again: segments are grouped by route, then point index.
 */
export const visitProjectionSegmentPairs = (
  segments: ProjectionSegment[],
  movableRoutes: ReadonlySet<number> | undefined,
  check: PairCheck,
  visit: PairVisitor,
): void => {
  if (segments.length < 2) return
  const revisions = new Uint32Array(
    segments[segments.length - 1]!.routeIndex + 1,
  )
  // Clearance projection excludes exact tangencies. The two read-only
  // checks include them in the narrow phase.
  const separated = (max: number, min: number): boolean =>
    typeof check === "object" ? max <= min : max < min
  const blocks: SegmentBlock[] = []
  for (let start = 0; start < segments.length; ) {
    const first = segments[start]!
    let end = start + 1
    while (
      end < segments.length &&
      end < start + BLOCK_SIZE &&
      segments[end]!.routeIndex === first.routeIndex &&
      segments[end]!.z === first.z
    ) {
      end++
    }
    blocks.push({
      start,
      end,
      movable: !movableRoutes || movableRoutes.has(first.routeIndex),
      revision: -1,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    })
    start = end
  }
  const movableBlocks = movableRoutes ? blocks.filter((b) => b.movable) : blocks

  for (let i = 0; i < segments.length; i++) {
    const left = segments[i]!
    const leftMovable = !movableRoutes || movableRoutes.has(left.routeIndex)
    for (const block of leftMovable ? blocks : movableBlocks) {
      const first = segments[block.start]!
      if (
        first.routeIndex <= left.routeIndex ||
        first.z !== left.z ||
        first.rootConnectionName === left.rootConnectionName
      ) {
        continue
      }

      // Moving a shared endpoint can also move coincident vertices on the
      // other side of a block or layer boundary. Refresh by route, lazily.
      if (block.revision !== revisions[first.routeIndex]) {
        block.minX = block.maxX = first.start.x
        block.minY = block.maxY = first.start.y
        for (let j = block.start; j < block.end; j++) {
          const { start, end } = segments[j]!
          block.minX = Math.min(block.minX, start.x, end.x)
          block.minY = Math.min(block.minY, start.y, end.y)
          block.maxX = Math.max(block.maxX, start.x, end.x)
          block.maxY = Math.max(block.maxY, start.y, end.y)
        }
        block.revision = revisions[first.routeIndex]!
      }
      let distance = 0
      if (check !== "crossing") {
        distance = left.traceRadius + first.traceRadius
        if (check !== "contact") {
          distance = distance + check.traceClearance + check.slack
        }
      }
      if (
        Math.max(left.start.x, left.end.x) + distance < block.minX ||
        block.maxX + distance < Math.min(left.start.x, left.end.x) ||
        Math.max(left.start.y, left.end.y) + distance < block.minY ||
        block.maxY + distance < Math.min(left.start.y, left.end.y)
      ) {
        continue
      }
      for (let j = block.start; j < block.end; j++) {
        const right = segments[j]!
        if (
          separated(
            Math.max(left.start.x, left.end.x) + distance,
            Math.min(right.start.x, right.end.x),
          ) ||
          separated(
            Math.max(right.start.x, right.end.x) + distance,
            Math.min(left.start.x, left.end.x),
          ) ||
          separated(
            Math.max(left.start.y, left.end.y) + distance,
            Math.min(right.start.y, right.end.y),
          ) ||
          separated(
            Math.max(right.start.y, right.end.y) + distance,
            Math.min(left.start.y, left.end.y),
          )
        ) {
          continue
        }
        if (visit(i, j, distance, leftMovable, block.movable)) {
          revisions[first.routeIndex]++
        }
      }
    }
  }
}
