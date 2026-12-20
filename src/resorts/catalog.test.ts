import { describe, expect, it } from "vitest";
import sample from "./__fixtures__/ski-areas-sample.json";
import { buildIndex, catalogResortId, fold, placeLabel, resortFromEntry, searchIndex } from "./catalog";

describe("OpenSkiMap ski-area index", () => {
  const index = buildIndex(sample, 123);

  it("keeps named, operating downhill areas with elevations", () => {
    expect(index.fetchedAt).toBe(123);
    const names = index.areas.map((a) => a.name).sort();
    expect(names).toEqual(["Lake Louise Ski Area", "Méribel", "Revelstoke Mountain Resort", "Whistler Blackcomb"]);
  });

  it("reads place, elevations and lift count", () => {
    const ll = index.areas.find((a) => a.name.startsWith("Lake Louise"))!;
    expect(ll).toMatchObject({ region: "Alberta", subdivision: "CA-AB", countryCode: "CA", country: "Canada", minM: 1647, maxM: 2643, lifts: 13 });
    expect(ll.center[0]).toBeCloseTo(-116.13, 1);
    expect(ll.center[1]).toBeCloseTo(51.46, 1);
    expect(placeLabel(ll)).toBe("Alberta · Canada");
  });

  it("searches by name prefix, accents and region words", () => {
    expect(searchIndex(index.areas, "lake lou").map((a) => a.name)).toEqual(["Lake Louise Ski Area"]);
    expect(searchIndex(index.areas, "meribel").map((a) => a.name)).toEqual(["Méribel"]);
    expect(searchIndex(index.areas, "british columbia").map((a) => a.name).sort()).toEqual([
      "Revelstoke Mountain Resort",
      "Whistler Blackcomb",
    ]);
    expect(searchIndex(index.areas, "   ")).toEqual([]);
    expect(fold("Les Ménuires")).toBe("les menuires");
  });

  it("turns an entry into a resort with base and summit elevations", () => {
    const rv = index.areas.find((a) => a.name.startsWith("Revelstoke"))!;
    const r = resortFromEntry(rv, "America/Vancouver");
    expect(r.id).toBe(catalogResortId(rv));
    expect(r.timezone).toBe("America/Vancouver");
    expect(r.base.elevationM).toBeLessThan(r.summit.elevationM);
    expect(r.openSkiMapId).toBe(rv.id);
  });
});
