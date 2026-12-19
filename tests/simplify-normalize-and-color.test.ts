import { expect, test } from "bun:test"
import type {
  HighDensityIntraNodeRoute,
  NodeHdRoute,
  NodeWithPortPoints,
} from "../lib/types/types"
import { transparentizeColor } from "../lib/utils/color-parser"
import { normalizeRoutesToPortAttachments } from "../lib/utils/normalize-routes"
import { simplifyRoute } from "../lib/utils/simplify"

test("simplifyRoute preserves leading and trailing endpoint vias without cross-layer diagonal jumps", () => {
  const route: HighDensityIntraNodeRoute = {
    capacityMeshNodeId: "simplify-via-node",
    connectionName: "conn00",
    rootConnectionName: "root00",
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [
      { x: -3, y: 0 },
      { x: 3, y: 0 },
    ],
    route: [
      { x: -3, y: 0, z: 0 },
      { x: -3, y: 0, z: 1 },
      { x: 0, y: 0, z: 1 },
      { x: 3, y: 0, z: 1 },
      { x: 3, y: 0, z: 0 },
    ],
  }

  const simplified = simplifyRoute(route, 6)

  expect(simplified.route[0]).toEqual({ x: -3, y: 0, z: 0 })
  expect(simplified.route[1]).toEqual({ x: -3, y: 0, z: 1 })
  expect(simplified.route.at(-2)).toEqual({ x: 3, y: 0, z: 1 })
  expect(simplified.route.at(-1)).toEqual({ x: 3, y: 0, z: 0 })
  expect(simplified.vias).toEqual([
    { x: -3, y: 0 },
    { x: 3, y: 0 },
  ])

  for (let i = 0; i < simplified.route.length - 1; i++) {
    const a = simplified.route[i]!
    const b = simplified.route[i + 1]!
    if (a.z !== b.z) {
      expect(a.x).toBe(b.x)
      expect(a.y).toBe(b.y)
    }
  }
})

test("normalizeRoutesToPortAttachments breaks stacked-port ties by matching z layers", () => {
  const nodeWithPortPoints: NodeWithPortPoints = {
    capacityMeshNodeId: "stacked-ports",
    center: { x: 0, y: 0 },
    width: 4,
    height: 4,
    availableZ: [0, 1],
    portPoints: [
      {
        connectionName: "conn00",
        portPointId: "pp0",
        rootConnectionName: "conn00",
        x: 0,
        y: 0,
        z: 0,
      },
      {
        connectionName: "conn00",
        portPointId: "pp1",
        rootConnectionName: "conn00",
        x: 0,
        y: 0,
        z: 1,
      },
    ],
  }

  const routes: NodeHdRoute[] = [
    {
      capacityMeshNodeId: "stacked-ports",
      connectionName: "conn00",
      rootConnectionName: "conn00",
      traceThickness: 0.1,
      viaDiameter: 0.3,
      vias: [{ x: 1, y: 0 }],
      route: [
        { x: 0, y: 0, z: 1 },
        { x: 1, y: 0, z: 1 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 0, z: 0 },
      ],
    },
  ]

  const [normalized] = normalizeRoutesToPortAttachments(
    nodeWithPortPoints,
    routes,
  )
  // Route already starts on z=1 and ends on z=0; orientation should not flip
  expect(normalized!.route[0]!.z).toBe(1)
  expect(normalized!.route.at(-1)!.z).toBe(0)
  expect(normalized!.vias).toEqual([{ x: 1, y: 0 }])
})

test("transparentizeColor handles percentage alpha, rejects trailing garbage, and guards non-finite amount", () => {
  expect(transparentizeColor(0.25, "rgba(255, 0, 0, 50%)")).toBe(
    "rgba(255, 0, 0, 0.25)",
  )
  expect(transparentizeColor(0.2, "rgba(255, 0, 0, 0.5px)")).toBe(
    "rgba(255, 0, 0, 0.5px)",
  )
  expect(transparentizeColor(Number.NaN, "#ff0000")).toBe("#ff0000")
  expect(transparentizeColor(Number.NaN, "rgba(255, 0, 0, 0.5)")).toBe(
    "rgba(255, 0, 0, 0.5)",
  )
})
