import { describe, expect, it } from "vitest";
import { ALL_CIRCLES, resolveActiveCircle, type PickableCircle } from "../../shared/active-circle";

const circle = (id: string, over: Partial<PickableCircle> = {}): PickableCircle => ({ id, active: true, primaryTeacherId: null, assistantTeacherId: null, ...over });
const two = [circle("a", { primaryTeacherId: "other" }), circle("b", { primaryTeacherId: "me" })];

describe("resolveActiveCircle", () => {
  it("prefers a valid URL circle, then the stored one", () => {
    expect(resolveActiveCircle({ url: "a", stored: "b", circles: two, userId: "me" })).toBe("a");
    expect(resolveActiveCircle({ url: "", stored: "a", circles: two, userId: "me" })).toBe("a");
  });
  it("falls back to the user's own circle, then the first active one", () => {
    expect(resolveActiveCircle({ url: "", stored: "", circles: two, userId: "me" })).toBe("b");
    expect(resolveActiveCircle({ url: "", stored: "", circles: two, userId: "nobody" })).toBe("a");
    expect(resolveActiveCircle({ url: "", stored: "", circles: [circle("x", { assistantTeacherId: "me" }), circle("y")], userId: "me" })).toBe("x");
  });
  it("ignores unknown or inactive circles instead of showing an empty screen", () => {
    expect(resolveActiveCircle({ url: "gone", stored: "old", circles: two, userId: "me" })).toBe("b");
    const withOff = [circle("a", { active: false }), circle("b")];
    expect(resolveActiveCircle({ url: "a", stored: "a", circles: withOff, userId: "me" })).toBe("b");
  });
  it("accepts «all» only for list screens, and defaults to it when there are several circles", () => {
    expect(resolveActiveCircle({ url: ALL_CIRCLES, stored: "a", circles: two, userId: "me", allowAll: true })).toBe(ALL_CIRCLES);
    expect(resolveActiveCircle({ url: ALL_CIRCLES, stored: "a", circles: two, userId: "me" })).toBe("a");
    expect(resolveActiveCircle({ url: "", stored: "", circles: two, userId: "me", allowAll: true })).toBe(ALL_CIRCLES);
    expect(resolveActiveCircle({ url: "", stored: "", circles: [circle("solo")], userId: "me", allowAll: true })).toBe("solo");
  });
  it("returns an empty id when there is no active circle", () => {
    expect(resolveActiveCircle({ url: "a", stored: "a", circles: [], userId: "me" })).toBe("");
    expect(resolveActiveCircle({ url: "", stored: "", circles: [circle("a", { active: false })], userId: "me", allowAll: true })).toBe("");
  });
});
