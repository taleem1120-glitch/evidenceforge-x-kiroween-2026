import { normalizeTime } from "./engine.mjs";

const time = value => Date.parse(normalizeTime(value));

/**
 * Estimate drift from two externally matched reference observations.
 * Uncertainty covers the stated anchor errors under a linear clock assumption.
 * Results are limited to the anchor span. The original timestamp is retained.
 */
export function reconcileTimestamp(timestamp, anchors) {
  if (!Array.isArray(anchors) || anchors.length !== 2) {
    throw Error("Exactly two time calibration anchors are required");
  }
  const points = anchors.map(({ source_time, reference_time, uncertainty_ms }) => {
    if (!Number.isSafeInteger(uncertainty_ms) || uncertainty_ms < 0) {
      throw Error("Anchor uncertainty must be a nonnegative integer in milliseconds");
    }
    return { source: time(source_time), reference: time(reference_time), uncertainty_ms };
  }).sort((a, b) => a.source - b.source);
  const [first, last] = points;
  const span = last.source - first.source;
  const referenceSpan = last.reference - first.reference;
  if (span <= 0 || referenceSpan <= 0) throw Error("Calibration anchors must progress on both clocks");
  const observed = time(timestamp);
  if (observed < first.source || observed > last.source) {
    throw Error("Timestamp lies outside the calibrated span");
  }
  const fraction = (observed - first.source) / span;
  const corrected = Math.round(first.reference + fraction * referenceSpan);
  const uncertainty = Math.ceil((1 - fraction) * first.uncertainty_ms +
    fraction * last.uncertainty_ms + 0.5);
  return {
    timestamp_as_recorded: timestamp,
    estimated_timestamp_utc: new Date(corrected).toISOString(),
    correction_ms: corrected - observed,
    uncertainty_ms: uncertainty,
    estimated_drift_ppm: 1_000_000 * (span / referenceSpan - 1),
    method: "linear_interpolation_between_two_reference_anchors"
  };
}

export function classifyTimeWindow(first, second, windowMs = 60_000) {
  for (const value of [first.uncertainty_ms, second.uncertainty_ms, windowMs]) {
    if (!Number.isSafeInteger(value) || value < 0) throw Error("Invalid time window or uncertainty");
  }
  const gap = Math.abs(time(first.estimated_timestamp_utc) - time(second.estimated_timestamp_utc));
  const uncertainty = first.uncertainty_ms + second.uncertainty_ms;
  if (gap + uncertainty <= windowMs) return "within";
  if (gap - uncertainty > windowMs) return "outside";
  return "uncertain";
}
