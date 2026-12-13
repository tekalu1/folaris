import { Path2D } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { MESH_LIMITS, MESH_RADIUS, fitMesh, readMeshParts } from "./mesh-art";
import { OBJECT_PROMPT_MAX, fitArt, objectOf, startObject } from "./objects";
import {
  FIT_SIZE,
  MAX_SEGS,
  boundsOfPath,
  fitPaths,
  parsePath,
} from "./svg-path";


const HEART =
  "M50 88 C10 56 6 28 28 20 C40 16 48 24 50 32 C52 24 60 16 72 20 C94 28 90 56 50 88 Z";
const STAR =
  "M50 6 L61 38 L95 38 L67 58 L78 92 L50 71 L22 92 L33 58 L5 38 L39 38 Z";
const CIRCLE = "M50 10 A40 40 0 1 1 49.9 10 Z";
const MIXED =
  "M10 10 H90 V40 Q50 70 10 40 Z M20 60 l10 0 l0 20 l-10 0 z M60 60 a15 10 30 1 0 25 5 z M5 95 s20 -10 40 0 t40 0";

const tetra = (color = "#d9a441") => ({
  color,
  verts: [
    [0, 0, 0],
    [2, 0, 0],
    [0, 2, 0],
    [0, 0, 2],
  ],
  faces: [
    [0, 1, 2],
    [0, 1, 3],
    [0, 2, 3],
    [1, 2, 3],
  ],
});

describe("SVG paths", () => {
  it("reads relative and absolute commands", () => {
    expect(parsePath(MIXED)).not.toBeNull();
    for (const bad of [
      "",
      "hello",
      "M 10",
      "M10 10 L",
      "M10 10 X 5 5",
      "M10 10 L 5 NaN",
      "M10 10 A 5 5 0 2 0 20 20",
    ])
      expect(parsePath(bad), bad).toBeNull();
    expect(parsePath(`M0 0${" L1 1".repeat(MAX_SEGS + 5)}`)).toBeNull();
  });

  it("matches Skia bounds", () => {
    for (const d of [HEART, STAR, CIRCLE, MIXED]) {
      const want = new Path2D(d).computeTightBounds();
      const got = boundsOfPath(d)!;
      [got.minX, got.minY, got.maxX, got.maxY].forEach((v, i) =>
        expect(Math.abs(v - want[i]!), d).toBeLessThan(0.2),
      );
    }
  });

  it("fits the longest edge", () => {
    const [a, b] = fitPaths([HEART, STAR])!;
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    const boxes = [boundsOfPath(a!)!, boundsOfPath(b!)!];
    const all = {
      minX: Math.min(...boxes.map((x) => x.minX)),
      minY: Math.min(...boxes.map((x) => x.minY)),
      maxX: Math.max(...boxes.map((x) => x.maxX)),
      maxY: Math.max(...boxes.map((x) => x.maxY)),
    };
    expect(Math.max(all.maxX - all.minX, all.maxY - all.minY)).toBeCloseTo(
      FIT_SIZE,
      0,
    );
    expect((all.minX + all.maxX) / 2).toBeCloseTo(50, 0);
    expect((all.minY + all.maxY) / 2).toBeCloseTo(50, 0);
    expect(boxes[1]!.maxX - boxes[1]!.minX).toBeGreaterThan(
      boxes[0]!.maxX - boxes[0]!.minX,
    );
  });

  it("rejects degenerate shapes", () => {
    expect(fitPaths(["M10 10 Z"])).toBeNull();
    expect(fitPaths(["M0 0 L100 0.1 L0 0.2 Z"])).toBeNull();
    expect(fitPaths([HEART, "nope"])).toBeNull();
    expect(fitPaths([])).toBeNull();
  });
});

describe("mesh faces", () => {
  it("centers vertices", () => {
    const [part] = fitMesh({ parts: [tetra()] })!;
    const verts: number[][] = [];
    for (let i = 0; i < part!.verts.length; i += 3)
      verts.push(part!.verts.slice(i, i + 3));
    expect(
      Math.max(...verts.map((v) => Math.hypot(v[0]!, v[1]!, v[2]!))),
    ).toBeCloseTo(MESH_RADIUS, 3);
    for (const f of part!.faces) {
      const [a, b, c] = f.map((i) => verts[i]!) as [
        number[],
        number[],
        number[],
      ];
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [
        u[1]! * v[2]! - u[2]! * v[1]!,
        u[2]! * v[0]! - u[0]! * v[2]!,
        u[0]! * v[1]! - u[1]! * v[0]!,
      ];
      const inside = [0, 1, 2].map(
        (k) => verts.reduce((s, p) => s + p[k]!, 0) / verts.length,
      );
      const mid = [
        (a[0]! + b[0]! + c[0]!) / 3,
        (a[1]! + b[1]! + c[1]!) / 3,
        (a[2]! + b[2]! + c[2]!) / 3,
      ];
      expect(
        n[0]! * (mid[0]! - inside[0]!) +
          n[1]! * (mid[1]! - inside[1]!) +
          n[2]! * (mid[2]! - inside[2]!),
      ).toBeGreaterThan(0);
    }
  });

  it("handles reversed winding", () => {
    const flipped = {
      parts: [
        { ...tetra(), faces: tetra().faces.map((f) => [...f].reverse()) },
      ],
    };
    expect(fitMesh(flipped)).toEqual(fitMesh({ parts: [tetra()] }));
    const pent = fitMesh({
      parts: [
        {
          color: "#3f6f73",
          verts: [
            [0, 0, 0],
            [2, 0, 0],
            [3, 1, 0],
            [1, 2, 0],
            [-1, 1, 0],
            [1, 1, 2],
          ],
          faces: [
            [0, 1, 2, 3, 4],
            [0, 1, 5],
            [1, 2, 5],
            [2, 3, 5],
            [3, 4, 5],
            [4, 0, 5],
          ],
        },
      ],
    })!;
    expect(pent[0]!.faces.every((f) => f.length <= 4)).toBe(true);
    expect(pent[0]!.faces.length).toBeGreaterThanOrEqual(8);
  });

  it("rejects malformed geometry", () => {
    expect(fitMesh(null)).toBeNull();
    expect(fitMesh({ parts: [] })).toBeNull();
    expect(fitMesh({ parts: [{ ...tetra(), color: "red" }] })).toBeNull();
    expect(fitMesh({ parts: [{ ...tetra(), faces: [[0, 1, 9]] }] })).toBeNull();
    expect(fitMesh({ parts: [{ ...tetra(), verts: [[0, 0]] }] })).toBeNull();
    expect(fitMesh({ parts: [{ ...tetra(), faces: [[0, 1, 2]] }] })).toBeNull();
    expect(
      fitMesh({
        parts: Array.from({ length: MESH_LIMITS.parts + 1 }, () => tetra()),
      }),
    ).toBeNull();
    expect(
      fitMesh({
        parts: [
          {
            ...tetra(),
            verts: [
              [0, 0, 0],
              [0, 0, 0],
              [0, 0, 0],
              [0, 0, 0],
            ],
          },
        ],
      }),
    ).toBeNull();
  });

  it("round trips normalized meshes", () => {
    const parts = fitMesh({ parts: [tetra(), tetra("#E2542F")] })!;
    expect(readMeshParts(JSON.parse(JSON.stringify(parts)))).toEqual(parts);
    expect(readMeshParts([{ ...parts[0]!, faces: [[0, 1, 999]] }])).toBeNull();
    expect(readMeshParts("x")).toBeNull();
  });
});

describe("saved shapes", () => {
  it("loads paths and solids", () => {
    const paths = [{ d: HEART, fill: "#e2542f" }];
    expect(objectOf("object2d", { paths })).toMatchObject({ paths });
    const parts = fitMesh({ parts: [tetra()] })!;
    expect(
      objectOf("object3d", { parts, prompt: "a".repeat(500) }),
    ).toMatchObject({
      model: { src: expect.stringMatching(/^data:model\/gltf-binary;base64,/) },
      prompt: "a".repeat(400),
    });
    expect(
      "paths" in objectOf("object2d", { shape: "heart", color: "rose" }),
    ).toBe(true);
    expect(
      "model" in objectOf("object3d", { shape: "cone", color: "sage" }),
    ).toBe(true);
  });

  it("handles invalid kinds", () => {
    expect(objectOf("object2d", undefined)).toEqual(startObject("object2d"));
    expect(
      objectOf("object2d", { paths: [{ d: "nope", fill: "#fff" }] }),
    ).toEqual(startObject("object2d"));
    expect(
      objectOf("object2d", { paths: [{ d: HEART, fill: "red" }] }),
    ).toEqual(startObject("object2d"));
    expect(
      objectOf("object3d", { paths: [{ d: HEART, fill: "#E2542F" }] }),
    ).toEqual(startObject("object3d"));
    expect(objectOf("object2d", { parts: [] })).toEqual(
      startObject("object2d"),
    );
  });

  it("reads legacy SVG", () => {
    const paths = Array.from({ length: 100 }, () => ({ d: HEART, fill: "#336699" }));
    expect(objectOf("object2d", { paths })).toMatchObject({ paths });
  });

  it("reuses parsed values", () => {
    const raw = { paths: [{ d: HEART, fill: "#E2542F" }] };
    expect(objectOf("object2d", raw)).toBe(objectOf("object2d", raw));
    expect(startObject("object3d")).toBe(startObject("object3d"));
  });

  it("fits generated outlines", () => {
    const art = fitArt("object2d", { paths: [{ d: STAR, fill: "#d9a441" }] });
    expect(art && "paths" in art && art.paths[0]!.fill).toBe("#d9a441");
    expect(
      fitArt("object2d", { paths: [{ d: STAR, fill: "gold" }] }),
    ).toBeNull();
    expect(
      fitArt("object2d", {
        paths: Array.from({ length: 9 }, () => ({ d: STAR, fill: "#d9a441" })),
      }),
    ).toBeNull();
    expect(fitArt("object2d", { paths: [] })).toBeNull();
    expect(fitArt("object2d", { parts: [tetra()] })).toBeNull();
    expect(
      fitArt("object3d", { paths: [{ d: STAR, fill: "#d9a441" }] }),
    ).toBeNull();
    expect(fitArt("object3d", { parts: [tetra()] })).not.toBeNull();
    expect(OBJECT_PROMPT_MAX).toBe(200);
  });

  it("rotates generated solids", () => {
    const made = fitArt("object3d", { parts: [tetra()] });
    expect(made && "model" in made ? made.model : null).toMatchObject({ clip: "turn", loop: true, clips: ["turn"] });

    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" } }));
    const pad = (4 - (json.byteLength % 4)) % 4;
    const glb = new Uint8Array(12 + 8 + json.byteLength + pad);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, glb.byteLength, true);
    view.setUint32(12, json.byteLength + pad, true);
    view.setUint32(16, 0x4e4f534a, true);
    glb.set(json, 20);
    glb.fill(0x20, 20 + json.byteLength);
    const src = `data:model/gltf-binary;base64,${Buffer.from(glb).toString("base64")}`;
    const read = objectOf("object3d", { model: { src, clip: "turn", loop: true } });
    expect("model" in read ? read.model : null).toMatchObject({ clips: [] });
    expect("model" in read ? read.model.clip : "turn").toBeUndefined();
  });
});
