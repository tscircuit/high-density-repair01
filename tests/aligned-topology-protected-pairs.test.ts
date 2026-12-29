import { expect, test } from "bun:test"
import type { HighDensityRoute } from "lib/types/high-density-types"
import { findAlignedTopologyCandidate } from "lib/utils/high-density-force-improve-topology"

test("only project neighbours when they can clear every protected crossing", (): void => {
  const wire = (
    name: string,
    points: [number, number][],
  ): HighDensityRoute => ({
    connectionName: name,
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [],
    route: points.map(([x, y]) => ({ x, y, z: 0 })),
  })
  const guardedRoutes = [
    wire("horizontal", [
      [-3, 0],
      [-1, 0],
      [1, 0],
      [3, 0],
    ]),
    wire("vertical", [
      [0, -3],
      [0, -1],
      [0, 1],
      [0, 3],
    ]),
    wire("neighbour", [
      [3.53, -1],
      [3.53, 1],
    ]),
    wire("remote-x", [
      [-7, -6],
      [-5, -6],
    ]),
    wire("remote-y", [
      [-6, -7],
      [-6, -5],
    ]),
  ]
  const originalRoutes = structuredClone(guardedRoutes)
  for (const point of originalRoutes[1]!.route) point.x = 2
  const crossing = {
    leftRouteIndex: 0,
    rightRouteIndex: 1,
    leftStartPointIndex: 1,
    rightStartPointIndex: 1,
  }
  const remote = {
    leftRouteIndex: 3,
    rightRouteIndex: 4,
    leftStartPointIndex: 0,
    rightStartPointIndex: 0,
  }
  const input = {
    originalRoutes,
    guardedRoutes,
    node: {
      capacityMeshNodeId: "node",
      center: { x: 0, y: 0 },
      width: 20,
      height: 20,
      portPoints: [],
    },
    crossingSelectors: [crossing],
    protectedSelectors: [crossing, remote],
  }
  let projections = 0
  const project: Parameters<typeof findAlignedTopologyCandidate>[1] = (
    _node,
    routes,
    movable,
  ) => {
    projections++
    expect([...movable]).toEqual([2])
    for (const point of routes[2]!.route) point.x += 1
    return routes
  }
  expect(findAlignedTopologyCandidate(input, project)).toBeUndefined()
  expect(projections).toBe(0)

  // With the remote crossing unprotected, moving the new neighbour resolves
  // one violation. The untouched remote violation must still be counted.
  const accepted = findAlignedTopologyCandidate(
    { ...input, protectedSelectors: [crossing] },
    project,
  )
  expect(projections).toBe(1)
  expect(accepted?.[2]?.route[0]?.x).toBeCloseTo(4.53)
  expect(accepted?.slice(3)).toEqual(guardedRoutes.slice(3))
})
