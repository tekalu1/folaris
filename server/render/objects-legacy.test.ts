import { Path2D } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { OLD_PALETTE, objectOf } from "../../shared/objects";
import { baseTokens } from "../../web/src/design/tokens";
import { objectBox } from "../../video/objects";


const BOXES: Record<string, number[]> = {
  star: [-0.426, -0.44, 0.426, 0.372],
  circle: [-0.42, -0.42, 0.42, 0.42],
  heart: [-0.442, -0.432, 0.442, 0.38],
  arrow: [-0.44, -0.34, 0.44, 0.34],
};
const BUILTIN: Record<string, string> = { orb: "builtin:orb", cube: "builtin:cube", ring: "builtin:ring", cone: "builtin:cone" };

describe("legacy shapes and colors", () => {
  it("resolves old palette names", () => {
    for (const [name, hex] of Object.entries(OLD_PALETTE))
      expect(hex).toBe(baseTokens[`art-${name}` as keyof typeof baseTokens]);
  });

  for (const shape of ["orb", "cube", "ring", "cone"]) {
    it(`3D  of  ${shape}  is , xinema  built-in shape (${BUILTIN[shape]}) maps to `, () => {
      const o = objectOf("object3d", { shape, color: "ochre" });
      expect("model" in o && o.model.src).toBe(BUILTIN[shape]);
      expect("model" in o && o.model.color).toBe(OLD_PALETTE.ochre);
      expect("parts" in o).toBe(false);
    });
  }

  for (const shape of ["star", "circle", "heart", "arrow"]) {
    it(`2D  of  ${shape}: Same outline, Hit area Skia  matches`, () => {
      const o = objectOf("object2d", { shape, color: "teal" });
      if (!("paths" in o)) throw new Error("2D  shape paths  becomes");
      expect(o.paths).toHaveLength(1);
      expect(o.paths[0]!.fill).toBe(OLD_PALETTE.teal);
      const box = objectBox(o);
      const want = BOXES[shape]!;
      [box.left, box.top, box.right, box.bottom].forEach((v, i) =>
        expect(Math.abs(v - want[i]!)).toBeLessThan(0.006),
      );
      const tight = (() => {
        const [l, t, r, b] = new Path2D(o.paths[0]!.d).computeTightBounds();
        return { left: l, top: t, right: r, bottom: b };
      })();
      expect(Math.abs(box.left - (tight.left / 100 - 0.5))).toBeLessThan(0.006);
      expect(Math.abs(box.bottom - (tight.bottom / 100 - 0.5))).toBeLessThan(
        0.006,
      );
    });
  }

  it("matches 3D hit regions to xinema", () => {
    for (const shape of ["orb", "cube", "ring", "cone"]) {
      const box = objectBox(objectOf("object3d", { shape, color: "ochre" }));
      expect([box.left, box.top, box.right, box.bottom]).toEqual([
        -0.5, -0.5, 0.5, 0.5,
      ]);
      expect(box.grab).toEqual({ d: "M0 0H100V100H0Z", view: "0 0 100 100" });
    }
  });

  it("defaults unknown shapes and colors", () => {
    expect(objectOf("object2d", { shape: "orb", color: "nope" })).toEqual(
      objectOf("object2d", undefined),
    );
    const o = objectOf("object2d", { shape: "circle", color: "nope" });
    expect("paths" in o && o.paths[0]!.fill).toBe(OLD_PALETTE.ochre);
  });
});