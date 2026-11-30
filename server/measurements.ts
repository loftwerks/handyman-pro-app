/**
 * Phase 9 — measurement math (PURE, no DB, no network).
 *
 * - Rectangle area: lengthFt × widthFt (sq ft).
 * - Perimeter: explicit perimeterFt, or 2 × (lengthFt + widthFt) when
 *   both are given (linear ft).
 * - Slope-adjusted roof area: lengthFt × widthFt × slopeFactor
 *   (slopeFactor defaults to 1; must be >= 1 — a factor below 1 would
 *   shrink a roof, which is physically meaningless).
 * - Fence: linear ft (perimeter, or length when only a run is given).
 * - Lawn / driveway: sq ft (rectangle area).
 * - Other: sq ft when an area is computable, else a count (each).
 *
 * Every supplied dimension must be > 0. Results are rounded to 2
 * decimals. `computedAreaSqFt` is null for linear-only measurements.
 * Throws Error with a plain message on invalid input; the router maps
 * that to BAD_REQUEST.
 */
export type MeasurementKind = "fence" | "roof" | "lawn" | "driveway" | "other";
export type MeasurementUnit = "sq_ft" | "linear_ft" | "each";

export interface MeasurementInputs {
  lengthFt?: number;
  widthFt?: number;
  heightFt?: number;
  perimeterFt?: number;
  slopeFactor?: number;
  referenceObjectLengthFt?: number;
}

export interface ComputedMeasurement {
  computedAreaSqFt: number | null;
  computedQuantity: number;
  unit: MeasurementUnit;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function requirePositive(name: string, value: number | undefined): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a number greater than 0`);
  }
  return value;
}

export function computeMeasurement(kind: MeasurementKind, rawInputs: MeasurementInputs): ComputedMeasurement {
  const lengthFt = requirePositive("lengthFt", rawInputs.lengthFt);
  const widthFt = requirePositive("widthFt", rawInputs.widthFt);
  // heightFt is accepted (stored) but never priced — no kind uses it yet.
  requirePositive("heightFt", rawInputs.heightFt);
  const perimeterFt = requirePositive("perimeterFt", rawInputs.perimeterFt);
  const slopeFactor = rawInputs.slopeFactor;
  if (slopeFactor !== undefined && slopeFactor !== null) {
    if (typeof slopeFactor !== "number" || !Number.isFinite(slopeFactor) || slopeFactor < 1) {
      throw new Error("slopeFactor must be a number >= 1");
    }
  }
  if (rawInputs.referenceObjectLengthFt !== undefined) {
    requirePositive("referenceObjectLengthFt", rawInputs.referenceObjectLengthFt);
  }

  switch (kind) {
    case "fence": {
      // Linear feet: explicit perimeter wins, else 2 × (length + width),
      // else a single straight run (lengthFt).
      if (perimeterFt !== undefined) {
        return { computedAreaSqFt: null, computedQuantity: round2(perimeterFt), unit: "linear_ft" };
      }
      if (lengthFt !== undefined && widthFt !== undefined) {
        return { computedAreaSqFt: null, computedQuantity: round2(2 * (lengthFt + widthFt)), unit: "linear_ft" };
      }
      if (lengthFt !== undefined) {
        return { computedAreaSqFt: null, computedQuantity: round2(lengthFt), unit: "linear_ft" };
      }
      throw new Error("fence measurement needs perimeterFt, or lengthFt + widthFt, or lengthFt");
    }
    case "roof": {
      if (lengthFt === undefined || widthFt === undefined) {
        throw new Error("roof measurement needs lengthFt and widthFt");
      }
      const area = round2(lengthFt * widthFt * (slopeFactor ?? 1));
      return { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" };
    }
    case "lawn":
    case "driveway": {
      if (lengthFt === undefined || widthFt === undefined) {
        throw new Error(`${kind} measurement needs lengthFt and widthFt`);
      }
      const area = round2(lengthFt * widthFt);
      return { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" };
    }
    case "other": {
      if (lengthFt !== undefined && widthFt !== undefined) {
        const area = round2(lengthFt * widthFt);
        return { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" };
      }
      if (perimeterFt !== undefined) {
        return { computedAreaSqFt: null, computedQuantity: round2(perimeterFt), unit: "linear_ft" };
      }
      // A count with no dimensions: quantity 1, unit each.
      return { computedAreaSqFt: null, computedQuantity: 1, unit: "each" };
    }
  }
}
