import type {
  HighDensityRoute,
  NodeWithPortPoints,
} from "../types/high-density-types"
import { deriveVias, getInsetNodeBounds } from "./force-improve-route-helpers"
import {
  collectProjectionSegments,
  getProjectionSegmentDistanceCandidates,
  type ProjectionSegment,
} from "./force-improve-segment-helpers"
import { getVectorLength } from "./getVectorLength"
import { visitProjectionSegmentPairs } from "./visitProjectionSegmentPairs"

type SegmentPairSelector = {
  leftRouteIndex: number
  leftStartPointIndex: number
  rightRouteIndex: number
  rightStartPointIndex: number
}

type ProjectionSegmentIndex = Array<
  Array<ProjectionSegment | undefined> | undefined
>

type RoutePair = readonly [number, number]

type DistributeProjectionSegmentMove = (params: {
  routes: HighDensityRoute[]
  segment: ProjectionSegment
  dx: number
  dy: number
  node: NodeWithPortPoints
  t: number
}) => boolean

type ApplySelectedRouteSegmentClearance = (
  node: NodeWithPortPoints,
  routes: HighDensityRoute[],
  movableRouteIndexes: ReadonlySet<number>,
) => HighDensityRoute[]

const POSITION_EPSILON = 1e-6
const CLEARANCE_SLACK = 0.015
const MAX_TRACE_MOVE_PER_PASS = 0.025

const indexProjectionSegments = (
  segments: ProjectionSegment[],
): ProjectionSegmentIndex => {
  const index: ProjectionSegmentIndex = []
  for (const segment of segments) {
    const routeSegments = index[segment.routeIndex] ?? []
    routeSegments[segment.startIndex] = segment
    index[segment.routeIndex] = routeSegments
  }
  return index
}

const getRoutePair = (
  leftRouteIndex: number,
  rightRouteIndex: number,
): RoutePair =>
  leftRouteIndex < rightRouteIndex
    ? [leftRouteIndex, rightRouteIndex]
    : [rightRouteIndex, leftRouteIndex]

const includesRoutePair = (pairs: RoutePair[], candidate: RoutePair) =>
  pairs.some(
    ([leftRouteIndex, rightRouteIndex]) =>
      leftRouteIndex === candidate[0] && rightRouteIndex === candidate[1],
  )

const findClosestAdjacentProjectionSegment = (
  segments: ProjectionSegment[],
  segment: ProjectionSegment,
  otherSegment: ProjectionSegment,
): ProjectionSegment | undefined => {
  let closestSegment: ProjectionSegment | undefined
  let closestDistance = Number.POSITIVE_INFINITY

  for (const candidate of segments) {
    if (
      candidate.routeIndex !== segment.routeIndex ||
      candidate.z !== segment.z ||
      (candidate.endIndex !== segment.startIndex &&
        candidate.startIndex !== segment.endIndex)
    ) {
      continue
    }

    const [distanceCandidate] = getProjectionSegmentDistanceCandidates(
      candidate,
      otherSegment,
    )
    if (!distanceCandidate) continue
    const distance = getVectorLength(
      distanceCandidate.leftPoint.x - distanceCandidate.rightPoint.x,
      distanceCandidate.leftPoint.y - distanceCandidate.rightPoint.y,
    )
    if (distance >= closestDistance) continue
    closestDistance = distance
    closestSegment = candidate
  }

  return closestSegment
}

export const findNewProperSegmentCrossings = (
  originalRoutes: HighDensityRoute[],
  candidateRoutes: HighDensityRoute[],
): SegmentPairSelector[] => {
  const candidateSegments = collectProjectionSegments(candidateRoutes)
  const originalSegments = collectProjectionSegments(originalRoutes)
  const originalSegmentIndex = indexProjectionSegments(originalSegments)
  const selectors: SegmentPairSelector[] = []

  visitProjectionSegmentPairs(
    candidateSegments,
    undefined,
    "crossing",
    (leftIndex, rightIndex) => {
      const left = candidateSegments[leftIndex]!
      const right = candidateSegments[rightIndex]!
      const [candidate] = getProjectionSegmentDistanceCandidates(left, right)
      if (
        !candidate ||
        getVectorLength(
          candidate.leftPoint.x - candidate.rightPoint.x,
          candidate.leftPoint.y - candidate.rightPoint.y,
        ) > POSITION_EPSILON ||
        candidate.leftT <= POSITION_EPSILON ||
        candidate.leftT >= 1 - POSITION_EPSILON ||
        candidate.rightT <= POSITION_EPSILON ||
        candidate.rightT >= 1 - POSITION_EPSILON
      ) {
        return
      }

      const originalLeft =
        originalSegmentIndex[left.routeIndex]?.[left.startIndex]
      const originalRight =
        originalSegmentIndex[right.routeIndex]?.[right.startIndex]
      if (!originalLeft || !originalRight) return
      const [originalCandidate] = getProjectionSegmentDistanceCandidates(
        originalLeft,
        originalRight,
      )
      if (
        !originalCandidate ||
        getVectorLength(
          originalCandidate.leftPoint.x - originalCandidate.rightPoint.x,
          originalCandidate.leftPoint.y - originalCandidate.rightPoint.y,
        ) <= POSITION_EPSILON
      ) {
        return
      }

      const leftAdjacent = findClosestAdjacentProjectionSegment(
        originalSegments,
        originalLeft,
        originalRight,
      )
      const rightAdjacent = findClosestAdjacentProjectionSegment(
        originalSegments,
        originalRight,
        originalLeft,
      )
      const leftCorridor = leftAdjacent
        ? [originalLeft, leftAdjacent]
        : [originalLeft]
      const rightCorridor = rightAdjacent
        ? [originalRight, rightAdjacent]
        : [originalRight]

      for (const leftSegment of leftCorridor) {
        for (const rightSegment of rightCorridor) {
          const selector = {
            leftRouteIndex: left.routeIndex,
            leftStartPointIndex: leftSegment.startIndex,
            rightRouteIndex: right.routeIndex,
            rightStartPointIndex: rightSegment.startIndex,
          }
          if (
            selectors.some(
              (existing) =>
                existing.leftRouteIndex === selector.leftRouteIndex &&
                existing.leftStartPointIndex === selector.leftStartPointIndex &&
                existing.rightRouteIndex === selector.rightRouteIndex &&
                existing.rightStartPointIndex === selector.rightStartPointIndex,
            )
          ) {
            continue
          }
          selectors.push(selector)
        }
      }
    },
  )

  return selectors
}

const getRoutePairClearanceViolations = (
  routes: HighDensityRoute[],
  previous?: { pairs: RoutePair[]; moved: ReadonlySet<number> },
): RoutePair[] => {
  const segments = collectProjectionSegments(routes)
  // A candidate changes one route, then optionally projects its new neighbours.
  // All pairs outside the changed set have exactly the previous geometry.
  const violatingRoutePairs = previous
    ? previous.pairs.filter(
        ([a, b]) => !previous.moved.has(a) && !previous.moved.has(b),
      )
    : []
  visitProjectionSegmentPairs(
    segments,
    previous?.moved,
    "contact",
    (leftIndex, rightIndex, clearance) => {
      const left = segments[leftIndex]!
      const right = segments[rightIndex]!
      const [candidate] = getProjectionSegmentDistanceCandidates(left, right)
      if (!candidate) return
      const distance = getVectorLength(
        candidate.leftPoint.x - candidate.rightPoint.x,
        candidate.leftPoint.y - candidate.rightPoint.y,
      )
      if (distance + POSITION_EPSILON < clearance) {
        const pair = getRoutePair(left.routeIndex, right.routeIndex)
        if (!includesRoutePair(violatingRoutePairs, pair)) {
          violatingRoutePairs.push(pair)
        }
      }
    },
  )
  return violatingRoutePairs
}

export const findAlignedTopologyCandidate = (
  params: {
    originalRoutes: HighDensityRoute[]
    guardedRoutes: HighDensityRoute[]
    node: NodeWithPortPoints
    crossingSelectors: SegmentPairSelector[]
    protectedSelectors: SegmentPairSelector[]
  },
  applySelectedRouteSegmentClearance: ApplySelectedRouteSegmentClearance,
) => {
  const {
    originalRoutes,
    guardedRoutes,
    node,
    crossingSelectors,
    protectedSelectors,
  } = params
  const originalSegmentIndex = indexProjectionSegments(
    collectProjectionSegments(originalRoutes),
  )
  const guardedSegmentIndex = indexProjectionSegments(
    collectProjectionSegments(guardedRoutes),
  )
  const baselineViolationPairs = getRoutePairClearanceViolations(guardedRoutes)
  const protectedRoutePairs = protectedSelectors.map(
    ({ leftRouteIndex, rightRouteIndex }) =>
      getRoutePair(leftRouteIndex, rightRouteIndex),
  )
  const bounds = getInsetNodeBounds(node, POSITION_EPSILON)

  for (const selector of crossingSelectors) {
    const guardedLeft =
      guardedSegmentIndex[selector.leftRouteIndex]?.[
        selector.leftStartPointIndex
      ]
    const guardedRight =
      guardedSegmentIndex[selector.rightRouteIndex]?.[
        selector.rightStartPointIndex
      ]
    if (!guardedLeft || !guardedRight) continue
    const [guardedCrossing] = getProjectionSegmentDistanceCandidates(
      guardedLeft,
      guardedRight,
    )
    if (
      !guardedCrossing ||
      getVectorLength(
        guardedCrossing.leftPoint.x - guardedCrossing.rightPoint.x,
        guardedCrossing.leftPoint.y - guardedCrossing.rightPoint.y,
      ) > POSITION_EPSILON ||
      guardedCrossing.leftT <= POSITION_EPSILON ||
      guardedCrossing.leftT >= 1 - POSITION_EPSILON ||
      guardedCrossing.rightT <= POSITION_EPSILON ||
      guardedCrossing.rightT >= 1 - POSITION_EPSILON
    ) {
      continue
    }

    for (const movableSide of ["right", "left"] as const) {
      const movableRouteIndex =
        movableSide === "left"
          ? selector.leftRouteIndex
          : selector.rightRouteIndex
      const movableStartIndex =
        movableSide === "left"
          ? selector.leftStartPointIndex
          : selector.rightStartPointIndex
      const fixedRouteIndex =
        movableSide === "left"
          ? selector.rightRouteIndex
          : selector.leftRouteIndex
      const fixedStartIndex =
        movableSide === "left"
          ? selector.rightStartPointIndex
          : selector.leftStartPointIndex
      const originalMovableRoute = originalRoutes[movableRouteIndex]
      const guardedMovableRoute = guardedRoutes[movableRouteIndex]
      const originalFixedSegment =
        originalSegmentIndex[fixedRouteIndex]?.[fixedStartIndex]
      const guardedFixedSegment =
        guardedSegmentIndex[fixedRouteIndex]?.[fixedStartIndex]
      if (
        !originalMovableRoute ||
        !guardedMovableRoute ||
        !originalFixedSegment ||
        !guardedFixedSegment
      ) {
        continue
      }
      const corridorLayer = originalMovableRoute.route[movableStartIndex]?.z

      const corridorPointIndexes: number[] = []
      for (
        let pointIndex = movableStartIndex - 2;
        pointIndex <= movableStartIndex + 3;
        pointIndex += 1
      ) {
        const point = originalMovableRoute.route[pointIndex]
        if (
          !point ||
          pointIndex <= 0 ||
          pointIndex >= originalMovableRoute.route.length - 1 ||
          point.z !== corridorLayer ||
          [
            originalMovableRoute.route[pointIndex - 1],
            originalMovableRoute.route[pointIndex + 1],
          ].some(
            (adjacentPoint) => adjacentPoint && adjacentPoint.z !== point.z,
          )
        ) {
          continue
        }
        corridorPointIndexes.push(pointIndex)
      }
      if (corridorPointIndexes.length === 0) continue

      for (const [originalAnchor, guardedAnchor] of [
        [originalFixedSegment.start, guardedFixedSegment.start],
        [originalFixedSegment.end, guardedFixedSegment.end],
      ] as const) {
        for (const scale of [1.51, 1.25, 1.75, 2]) {
          const candidateRoutes = [...guardedRoutes]
          const candidateRoute = structuredClone(guardedMovableRoute)
          candidateRoutes[movableRouteIndex] = candidateRoute
          let insideBounds = true
          for (const pointIndex of corridorPointIndexes) {
            const originalPoint = originalMovableRoute.route[pointIndex]
            const candidatePoint = candidateRoute.route[pointIndex]
            if (!originalPoint || !candidatePoint) continue
            const x =
              guardedAnchor.x + (originalPoint.x - originalAnchor.x) * scale
            const y =
              guardedAnchor.y + (originalPoint.y - originalAnchor.y) * scale
            if (
              x <= bounds.minX ||
              x >= bounds.maxX ||
              y <= bounds.minY ||
              y >= bounds.maxY
            ) {
              insideBounds = false
              break
            }
            candidatePoint.x = x
            candidatePoint.y = y
          }
          if (!insideBounds) continue
          candidateRoute.vias = deriveVias(candidateRoute)
          let evaluatedRoutes = candidateRoutes
          let candidateViolationPairs = getRoutePairClearanceViolations(
            evaluatedRoutes,
            {
              pairs: baselineViolationPairs,
              moved: new Set([movableRouteIndex]),
            },
          )
          const closureRouteIndexes = new Set<number>()
          for (const [
            leftRouteIndex,
            rightRouteIndex,
          ] of candidateViolationPairs) {
            if (
              includesRoutePair(baselineViolationPairs, [
                leftRouteIndex,
                rightRouteIndex,
              ])
            ) {
              continue
            }
            if (
              leftRouteIndex === movableRouteIndex &&
              rightRouteIndex !== movableRouteIndex
            ) {
              closureRouteIndexes.add(rightRouteIndex)
            } else if (
              rightRouteIndex === movableRouteIndex &&
              leftRouteIndex !== movableRouteIndex
            ) {
              closureRouteIndexes.add(leftRouteIndex)
            }
          }
          if (closureRouteIndexes.size > 0) {
            // Projection can only move new neighbours. If a protected pair
            // still violates clearance and neither route can move, both the
            // candidate and its projection would be rejected.
            if (
              protectedRoutePairs.some(
                (pair) =>
                  !closureRouteIndexes.has(pair[0]) &&
                  !closureRouteIndexes.has(pair[1]) &&
                  includesRoutePair(candidateViolationPairs, pair),
              )
            ) {
              continue
            }
            const projectedRoutes = applySelectedRouteSegmentClearance(
              node,
              structuredClone(candidateRoutes),
              closureRouteIndexes,
            )
            const projectedViolationPairs = getRoutePairClearanceViolations(
              projectedRoutes,
              { pairs: candidateViolationPairs, moved: closureRouteIndexes },
            )
            const projectedPreservesProtectedClearance =
              protectedRoutePairs.every(
                (pair) => !includesRoutePair(projectedViolationPairs, pair),
              )
            if (
              projectedPreservesProtectedClearance &&
              projectedViolationPairs.length < candidateViolationPairs.length
            ) {
              evaluatedRoutes = projectedRoutes
              candidateViolationPairs = projectedViolationPairs
            }
          }
          const preservesProtectedClearance = protectedRoutePairs.every(
            (pair) => !includesRoutePair(candidateViolationPairs, pair),
          )
          if (
            preservesProtectedClearance &&
            candidateViolationPairs.length < baselineViolationPairs.length
          ) {
            return evaluatedRoutes
          }
        }
      }
    }
  }

  return undefined
}

export const preconditionRoutesForNewCrossings = (
  params: {
    routes: HighDensityRoute[]
    node: NodeWithPortPoints
    selectors: SegmentPairSelector[]
  },
  distributeProjectionSegmentMove: DistributeProjectionSegmentMove,
) => {
  const { routes, node, selectors } = params
  const preconditionedRoutes = structuredClone(routes)
  const originalSegments = collectProjectionSegments(routes)
  const originalSegmentIndex = indexProjectionSegments(originalSegments)
  const barriers = selectors.flatMap((selector) => {
    const left =
      originalSegmentIndex[selector.leftRouteIndex]?.[
        selector.leftStartPointIndex
      ]
    const right =
      originalSegmentIndex[selector.rightRouteIndex]?.[
        selector.rightStartPointIndex
      ]
    if (!left || !right) return []
    const [candidate] = getProjectionSegmentDistanceCandidates(left, right)
    if (!candidate) return []
    const separationX = candidate.leftPoint.x - candidate.rightPoint.x
    const separationY = candidate.leftPoint.y - candidate.rightPoint.y
    const distance = getVectorLength(separationX, separationY)
    if (distance <= POSITION_EPSILON) return []
    return [
      {
        selector,
        directionX: separationX / distance,
        directionY: separationY / distance,
        requiredDistance:
          left.traceRadius + right.traceRadius + CLEARANCE_SLACK,
      },
    ]
  })

  for (let pass = 0; pass < 3; pass += 1) {
    const currentSegments = collectProjectionSegments(preconditionedRoutes)
    const currentSegmentIndex = indexProjectionSegments(currentSegments)
    for (const barrier of barriers) {
      const left =
        currentSegmentIndex[barrier.selector.leftRouteIndex]?.[
          barrier.selector.leftStartPointIndex
        ]
      const right =
        currentSegmentIndex[barrier.selector.rightRouteIndex]?.[
          barrier.selector.rightStartPointIndex
        ]
      if (!left || !right) continue
      const [candidate] = getProjectionSegmentDistanceCandidates(left, right)
      if (!candidate) continue
      const signedDistance =
        (candidate.leftPoint.x - candidate.rightPoint.x) * barrier.directionX +
        (candidate.leftPoint.y - candidate.rightPoint.y) * barrier.directionY
      const penetration = barrier.requiredDistance - signedDistance
      if (penetration <= 0) continue
      const move = Math.min(MAX_TRACE_MOVE_PER_PASS, penetration / 2)
      distributeProjectionSegmentMove({
        routes: preconditionedRoutes,
        segment: left,
        dx: barrier.directionX * move,
        dy: barrier.directionY * move,
        node,
        t: candidate.leftT,
      })
      distributeProjectionSegmentMove({
        routes: preconditionedRoutes,
        segment: right,
        dx: -barrier.directionX * move,
        dy: -barrier.directionY * move,
        node,
        t: candidate.rightT,
      })
    }
  }

  for (const route of preconditionedRoutes) route.vias = deriveVias(route)
  return preconditionedRoutes
}
