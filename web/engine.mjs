import { reconcileTimestamp, classifyTimeWindow } from "./clock-reconciliation.mjs";
/*
 * EvidenceForge X
 * Provenance-aware Case Review Engine
 * Local, deterministic, explainable.
 */

const RELATIONS = new Set([
  "observed_on",
  "references",
  "transferred_to",
  "derived_from",
  "corroborates",
  "contradicts"
]);

const record = x =>
  x !== null &&
  typeof x === "object" &&
  !Array.isArray(x);

const text = (x, max) =>
  typeof x === "string" &&
  x.trim().length > 0 &&
  x.length <= max;

const sortText = (a, b) => a.localeCompare(b);

export function normalizeTime(input) {
  if (typeof input !== "string") {
    throw Error("ISO timestamp string required");
  }

  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/
      .exec(input);

  if (!m) {
    throw Error(
      "Strict ISO timestamp with explicit timezone required"
    );
  }

  const [y, mo, d, h, mi, s] =
    m.slice(1, 7).map(Number);

  const frac =
    Number((m[7] || "").padEnd(3, "0"));

  const oh = Number(m[10] || 0);
  const om = Number(m[11] || 0);

  if (
    y < 1 ||
    mo < 1 || mo > 12 ||
    h > 23 || mi > 59 || s > 59 ||
    oh > 23 || om > 59
  ) {
    throw Error("Invalid timestamp components");
  }

  const leap =
    y % 4 === 0 &&
    (y % 100 !== 0 || y % 400 === 0);

  const days = [
    31, leap ? 29 : 28, 31, 30,
    31, 30, 31, 31, 30, 31, 30, 31
  ];

  if (d < 1 || d > days[mo - 1]) {
    throw Error("Nonexistent calendar date");
  }

  const dt = new Date(0);

  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, s, frac);

  const sign = m[9] === "-" ? -1 : 1;

  const offset =
    m[8] === "Z"
      ? 0
      : sign * (oh * 60 + om);

  const out = new Date(
    dt.getTime() - offset * 60000
  );

  if (!Number.isFinite(out.getTime())) {
    throw Error("Unrepresentable timestamp");
  }

  return out.toISOString().replace(".000Z", "Z");
}

const effectiveTime = event => Date.parse(event.clock?.estimated_timestamp_utc ?? event.timestamp_utc);

export function reviewCase(doc, calibration = null) {
  if (
    !record(doc) ||
    !text(doc.case_id, 200)
  ) {
    throw Error("case_id required");
  }

  const { evidence, events, links } = doc;

  if (![evidence, events, links].every(Array.isArray)) {
    throw Error(
      "evidence/events/links must be arrays"
    );
  }

  if (
    evidence.length > 2000 ||
    events.length > 5000 ||
    links.length > 10000
  ) {
    throw Error(
      "Case exceeds interactive preview limits"
    );
  }

  const byId = new Map();

  for (const e of evidence) {
    if (
      !record(e) ||
      !text(e.id, 200) ||
      !text(e.source, 500)
    ) {
      throw Error("Evidence needs ID and source");
    }

    if (byId.has(e.id)) {
      throw Error("Duplicate evidence ID");
    }

    if (
      e.derived_from != null &&
      !text(e.derived_from, 200)
    ) {
      throw Error("Invalid derived_from");
    }

    if (
      e.sha256 != null &&
      (
        typeof e.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(e.sha256)
      )
    ) {
      throw Error("Invalid evidence SHA-256");
    }

    byId.set(e.id, e);
  }

  const roots = new Map();

  for (const id of byId.keys()) {
    if (roots.has(id)) continue;

    const path = [];
    const seen = new Set();

    let cur = id;

    while (!roots.has(cur)) {
      if (!byId.has(cur)) {
        throw Error("Unknown evidence parent");
      }

      if (seen.has(cur)) {
        throw Error("Derivation cycle");
      }

      seen.add(cur);
      path.push(cur);

      const parent = byId.get(cur).derived_from;

      if (!parent) break;

      cur = parent;
    }

    const origin = roots.get(cur) || cur;

    for (const step of path) {
      roots.set(step, origin);
    }
  }

  const anchorsByEvidence = new Map();
  if (calibration !== null) {
    if (!Array.isArray(calibration) || !calibration.length || calibration.length > 16) {
      throw Error("Submit 1–16 clock calibration entries");
    }
    for (const item of calibration) {
      if (!record(item) || !byId.has(item.evidence_id) || anchorsByEvidence.has(item.evidence_id)) {
        throw Error("Each calibration must name one unique evidence ID in this review");
      }
      anchorsByEvidence.set(item.evidence_id, item.anchors);
    }
  }
  const calibratedEvidence = new Set();

  const eventIds = new Set();
  const observed = new Map();

  const timeline = events.map(e => {
    if (
      !record(e) ||
      !text(e.id, 200) ||
      eventIds.has(e.id)
    ) {
      throw Error("Invalid or duplicate event ID");
    }

    eventIds.add(e.id);

    if (
      !text(e.description, 4000) ||
      !Array.isArray(e.evidence_ids) ||
      e.evidence_ids.length < 1 ||
      e.evidence_ids.length > 2000 ||
      e.evidence_ids.some(id => !byId.has(id))
    ) {
      throw Error(
        "Event needs description and valid evidence IDs"
      );
    }

    if (e.observation != null) {
      const o = e.observation;
      if (!record(o) || !text(o.entity_id, 200) || !text(o.site_id, 200)) {
        throw Error("Observation requires entity_id and site_id");
      }
      observed.set(e.id, { entity_id: o.entity_id, site_id: o.site_id });
    }

    const sourceIds = new Set(e.evidence_ids);
    const selected = [...sourceIds].filter(id => anchorsByEvidence.has(id));
    let clock;
    if (selected.length) {
      if (sourceIds.size !== 1) throw Error("Cannot calibrate an event linked to multiple evidence items");
      const id = selected[0];
      clock = reconcileTimestamp(e.timestamp, anchorsByEvidence.get(id));
      calibratedEvidence.add(id);
    }

    return {
      id: e.id,
      timestamp_utc: normalizeTime(e.timestamp),
      ...(clock ? { clock } : {}),
      description: e.description,
      evidence_ids: [...e.evidence_ids]
    };
  }).sort(
    (a, b) =>
      effectiveTime(a) - effectiveTime(b) ||
      sortText(a.id, b.id)
  );

  if (calibratedEvidence.size !== anchorsByEvidence.size) {
    throw Error("Each calibration must apply to at least one event");
  }

  for (const l of links) {
    if (
      !record(l) ||
      !RELATIONS.has(l.type) ||
      !byId.has(l.from) ||
      !byId.has(l.to) ||
      l.from === l.to
    ) {
      throw Error("Invalid evidence relationship");
    }
  }

  // Group by actual provenance roots,
  // never by matching source labels alone.
  const groups = new Map();

  for (const e of evidence) {
    const origin = roots.get(e.id);

    if (!groups.has(origin)) {
      groups.set(origin, []);
    }

    groups.get(origin).push(e.id);
  }

  const source_groups = [...groups]
    .map(([root_evidence_id, ids]) => ({
      root_evidence_id,
      source: byId.get(root_evidence_id).source,
      evidence_ids: ids.sort(sortText)
    }))
    .sort(
      (a, b) =>
        sortText(a.source, b.source) ||
        sortText(
          a.root_evidence_id,
          b.root_evidence_id
        )
    );

  // Compare only the two most recent observations from distinct single roots.
  // Each new observation has at most one nearest cross-root predecessor.
  const latest = new Map();
  const correlations = [];
  const uncertain_time_matches = [];
  for (const event of timeline) {
    const observation = observed.get(event.id);
    if (!observation) continue;
    const eventRoots = new Set(event.evidence_ids.map(id => roots.get(id)));
    if (eventRoots.size !== 1) continue;
    const root = eventRoots.values().next().value;
    const prior = latest.get(observation.entity_id) ?? [];
    const match = prior.find(item => item.root !== root);
    if (match) {
      const deltaMs = effectiveTime(event) - effectiveTime(match.event);
      const calibrated = event.clock || match.event.clock;
      // An uncalibrated source has no documented uncertainty bound.
      const status = calibrated
        ? (event.clock && match.event.clock
          ? classifyTimeWindow(event.clock, match.event.clock)
          : "uncertain")
        : (deltaMs <= 60_000 ? "within" : "outside");
      if (status === "uncertain" && (event.clock && match.event.clock || deltaMs <= 60_000)) {
        uncertain_time_matches.push({ event_ids: [match.event.id, event.id], delta_ms: deltaMs,
          reason: event.clock && match.event.clock ? "uncertainty_crosses_window" : "missing_calibration" });
      }
      if (status === "within") {
        correlations.push({
          kind: observation.site_id === match.observation.site_id
            ? "nearby_same_site"
            : "nearby_different_sites",
          entity_id: observation.entity_id,
          event_ids: [match.event.id, event.id],
          site_ids: [match.observation.site_id, observation.site_id],
          evidence_ids: [match.event.evidence_ids, event.evidence_ids],
          root_evidence_ids: [match.root, root],
          delta_ms: deltaMs
        });
      }
    }
    latest.set(observation.entity_id, [
      { root, observation, event },
      ...prior.filter(item => item.root !== root).slice(0, 1)
    ]);
  }

  return {
    schema: "evidenceforge.browser-review.v2",
    case_id: doc.case_id,
    timeline,
    correlations,
    ...(calibration ? { clock_calibration: structuredClone(calibration), uncertain_time_matches } : {}),
    evidence: evidence.map(e => ({ ...e })),
    links: links.map(l => ({ ...l })),
    contradictions: links
      .filter(l => l.type === "contradicts")
      .map(l => ({ ...l })),
    source_groups,
    cautions: [
      "Connections are evidence associations, not proof of identity or guilt.",
      "Contradictions are declared relationships requiring human review.",
      "Distinct provenance roots are not proof of statistical independence.",
      "Correlation uses exact supplied entity/site IDs and a 60-second window. Different sites are a review lead requiring clock and location validation."
    ],
    generated_at_utc: new Date().toISOString()
  };
}
