import { importEvtxProjection } from "./evtx-projection.mjs";
import { openEvidenceArchive, sealEvidenceArchive } from "./evidence-archive.mjs";
import { ingestEvidence } from "./ingestion.mjs";
import { reviewCase } from "./engine.mjs";
import { verifyFile } from "./hashing.mjs";

const $ = id => document.getElementById(id);

const demo = {
  case_id: "EFX-DEMO-2026",
  evidence: [
    {
      id: "E001",
      source: "Mobile forensic export",
      sha256: "a".repeat(64)
    },
    {
      id: "E002",
      source: "Bank transaction statement",
      sha256: "b".repeat(64)
    },
    {
      id: "E003",
      source: "Mobile forensic export",
      derived_from: "E001"
    }
  ],
  events: [
    {
      id: "EV001",
      timestamp: "2026-10-30T09:00:00+03:00",
      description: "Synthetic account message recorded.",
      evidence_ids: ["E001"]
    },
    {
      id: "EV002",
      timestamp: "2026-10-30T10:30:00+03:00",
      description: "Synthetic payment event recorded.",
      evidence_ids: ["E002"]
    },
    {
      id: "EV003",
      timestamp: "2026-10-30T11:00:00+03:00",
      description: "Derived screenshot reviewed.",
      evidence_ids: ["E003"]
    }
  ],
  links: [
    {
      from: "E001",
      to: "E002",
      type: "references"
    },
    {
      from: "E001",
      to: "E003",
      type: "derived_from"
    },
    {
      from: "E002",
      to: "E003",
      type: "contradicts"
    }
  ]
};

let result = null;
let activeDocument = null;
let imported = null;
let importInProgress = false;
let currentView = "timeline";

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  if (className) node.className = className;
  return node;
}

function setStatus(message, error = false) {
  const node = $("status");
  node.textContent = message;
  node.dataset.error = String(error);
}

function updateMetrics() {
  const values = {
    eventsCount: result?.timeline.length,
    evidenceCount: result?.evidence.length,
    sourcesCount: result?.source_groups.length,
    conflictsCount: result?.contradictions.length
  };

  for (const [id, value] of Object.entries(values)) {
    $(id).textContent = value ?? "—";
  }
}

function addEntry(container, title, details) {
  const card = element("article", null, "evidence-entry");
  card.appendChild(element("h3", title));

  for (const detail of details) {
    card.appendChild(element("p", detail));
  }

  container.appendChild(card);
}

function showTimeline(container) {
  const textEvents = new Set(result.source_observations
    ?.filter(item => item.parse_confidence === "timestamp_only").map(item => item.id));
  for (const event of result.timeline) {
    addEntry(container, event.description, [
      event.timestamp_utc,
      ...(event.clock ? [`Estimated UTC: ${event.clock.estimated_timestamp_utc} ± ${event.clock.uncertainty_ms} ms`] : []),
      ...(textEvents.has(event.id)
        ? ["Timestamp parsed. Message preserved without entity or site inference."] : []),
      `Event: ${event.id}`,
      `Evidence: ${event.evidence_ids.join(", ")}`
    ]);
  }
}

function showEvidence(container) {
  for (const item of result.evidence) {
    addEntry(container, item.source, [
      `Evidence ID: ${item.id}`,
      `Source: ${item.source}`,
      `Derived from: ${item.derived_from || "Original record"}`,
      `SHA-256: ${item.sha256 || "Not supplied"}`
    ]);
    const original = imported?.originals.get(item.id);
    if (original) {
      const button = element("button", "Download original bytes");
      button.addEventListener("click", () => {
        const url = URL.createObjectURL(original);
        const link = element("a");
        link.href = url;
        link.download = item.source;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      container.lastElementChild.appendChild(button);
    }
  }
}

function showRelationships(container) {
  for (const lead of result.uncertain_time_matches ?? []) {
    addEntry(container, "Timing requires review", [
      lead.event_ids.join(" → "),
      lead.reason === "missing_calibration"
        ? "One source lacks approved clock calibration."
        : "The estimated time interval crosses the correlation window."
    ]);
  }
  for (const match of result.correlations) {
    addEntry(container, match.kind === "nearby_same_site"
      ? "Cross-source agreement candidate"
      : "Cross-source location conflict candidate", [
      `Entity: ${match.entity_id}`,
      `Events: ${match.event_ids.join(" → ")} (${match.delta_ms} ms)`,
      `Sites: ${match.site_ids.join(" / ")}`,
      `Evidence: ${match.evidence_ids.map(ids => ids.join(", ")).join(" / ")}`,
      "Check source clocks and site mappings before drawing a conclusion."
    ]);
  }

  if (!result.links.length) {
    container.appendChild(element("p", "No relationships recorded."));
  }

  for (const link of result.links) {
    addEntry(container, link.type, [
      `${link.from} → ${link.to}`,
      "Relationship supplied by case data; human review required."
    ]);
  }

  container.appendChild(element(
    "h3",
    "Evidence source groups"
  ));

  for (const group of result.source_groups) {
    addEntry(container, group.source, [
      group.evidence_ids.join(", ")
    ]);
  }
}

function showReport(container) {
  container.appendChild(element(
    "h3",
    `Case review: ${result.case_id}`
  ));

  container.appendChild(element(
    "p",
    `Timeline events: ${result.timeline.length}`
  ));

  container.appendChild(element(
    "p",
    `Declared contradictions: ${result.contradictions.length}`
  ));

  for (const caution of result.cautions) {
    container.appendChild(element("p", caution));
  }

  const download = element("button", "Export JSON review");
  download.addEventListener("click", () => {
    const blob = new Blob(
      [JSON.stringify(result, null, 2)],
      { type: "application/json" }
    );

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "evidenceforge-review.json";
    anchor.click();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  container.appendChild(download);
}

function showVerification(container) {
  container.appendChild(element(
    "h3",
    "Local SHA-256 verification"
  ));

  container.appendChild(element(
    "p",
    "Select a local file and enter its reference SHA-256 hash."
  ));

  const reference = element("input");
  reference.placeholder = "64-character reference SHA-256";
  reference.setAttribute("aria-label", "Reference SHA-256");

  const file = element("input");
  file.type = "file";
  file.setAttribute("aria-label", "Evidence file");

  const button = element("button", "Verify file");
  const output = element("pre", "");

  button.addEventListener("click", async () => {
    output.textContent = "Calculating SHA-256...";

    try {
      if (!file.files?.length) {
        throw Error("Select a file first.");
      }

      const verification = await verifyFile(
        file.files[0],
        reference.value.trim()
      );

      output.textContent = JSON.stringify(
        verification,
        null,
        2
      );
    } catch (error) {
      output.textContent = `Verification error: ${error.message}`;
    }
  });

  container.append(reference, file, button, output);
}

function render() {
  updateMetrics();

  const container = $("view");
  container.replaceChildren();

  document.querySelectorAll("[data-view]").forEach(button => {
    const active = button.dataset.view === currentView;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  if (currentView === "verify") {
    showVerification(container);
    return;
  }

  if (!result) {
    container.appendChild(element(
      "p",
      "Load the synthetic demonstration to begin."
    ));
    return;
  }

  switch (currentView) {
    case "timeline":
      showTimeline(container);
      break;
    case "evidence":
      showEvidence(container);
      break;
    case "relationships":
      showRelationships(container);
      break;
    case "report":
      showReport(container);
      break;
  }
}

function showImportedBatch(batch) {
  const reviewed = reviewCase(batch.doc);
  imported = batch;
  activeDocument = batch.doc;
  result = { ...reviewed, custody_events: batch.doc.custody_events,
    source_observations: batch.doc.events.map(({ id, observation, provenance }) =>
      ({ id, ...observation, ...provenance })) };
  $("caseData").value = "";
  resetClockControls();
  currentView = "timeline";
  render();
}

$("saveArchive").addEventListener("click", async () => {
  const passphrase = $("archivePassphrase").value;
  $("archivePassphrase").value = "";
  try {
    if (!imported) throw Error("Import original files before exporting an archive");
    if (imported.doc.evidence.some(item => item.format === "evtx-projection")) {
      throw Error("EVTX projection reviews are not supported by encrypted archive recovery");
    }
    const archive = await sealEvidenceArchive(imported, passphrase);
    const url = URL.createObjectURL(archive);
    const link = element("a");
    link.href = url;
    link.download = "evidenceforge-originals.efx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Encrypted archive exported. Keep the passphrase separate from the archive.");
  } catch (error) {
    setStatus(`Archive export rejected: ${error.message}`, true);
  }
});

$("restoreArchive").addEventListener("change", async event => {
  const input = event.currentTarget;
  if (importInProgress || !input.files.length) return;
  const passphrase = $("archivePassphrase").value;
  $("archivePassphrase").value = "";
  importInProgress = true;
  input.disabled = true;
  try {
    showImportedBatch(await openEvidenceArchive(input.files[0], passphrase));
    setStatus("Archive recovered. Original file hashes verified.");
  } catch (error) {
    setStatus(`Archive recovery rejected: ${error.message}`, true);
  } finally {
    input.value = "";
    input.disabled = false;
    importInProgress = false;
  }
});

function resetClockControls() {
  $("approveClock").checked = false;
  $("clockCalibration").value = "";
}

function reviewDocument(doc, calibration = null) {
  const reviewed = reviewCase(doc, calibration);
  return imported?.doc === doc ? { ...reviewed, custody_events: doc.custody_events,
    source_observations: doc.events.map(({ id, observation, provenance }) =>
      ({ id, ...observation, ...provenance })) } : reviewed;
}

$("applyClock").addEventListener("click", () => {
  try {
    if (!activeDocument) throw Error("Load a case or import originals first");
    if (!$("approveClock").checked) throw Error("Explicit clock calibration approval is required");
    const input = $("clockCalibration").value;
    if (input.length > 32_768) throw Error("Clock calibration input exceeds 32 KiB");
    const calibration = JSON.parse(input);
    if (!Array.isArray(calibration)) throw Error("Expected a JSON array of calibrations");
    result = reviewDocument(activeDocument, calibration);
    $("approveClock").checked = false;
    currentView = "timeline";
    setStatus("Clock calibration applied. Recorded timestamps and original files are preserved.");
    render();
  } catch (error) {
    $("approveClock").checked = false;
    setStatus(`Clock calibration rejected: ${error.message}`, true);
  }
});

$("clearClock").addEventListener("click", () => {
  if (!activeDocument) return;
  result = reviewDocument(activeDocument);
  resetClockControls();
  setStatus("Review restored to recorded timestamps.");
  render();
});

function analyze() {
  imported = null;
  activeDocument = null;
  resetClockControls();
  try {
    const raw = $("caseData").value;

    if (raw.length > 2 * 1024 * 1024) {
      throw Error("JSON exceeds the 2 MB input limit.");
    }

    const parsed = JSON.parse(raw);
    const reviewed = reviewCase(parsed);

    result = reviewed;
    activeDocument = parsed;
    currentView = "timeline";
    setStatus(`Analysis completed: ${result.case_id}`);
    render();
  } catch (error) {
    result = null;
    setStatus(`Analysis failed: ${error.message}`, true);
    render();
  }
}

$("loadDemo").addEventListener("click", () => {
  $("caseData").value = JSON.stringify(demo, null, 2);
  analyze();
});

$("analyze").addEventListener("click", analyze);

$("fileInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;

  if (file.size > 2 * 1024 * 1024) {
    setStatus("File exceeds the 2 MB limit.", true);
    event.target.value = "";
    return;
  }

  try {
    $("caseData").value = await file.text();
    analyze();
  } catch (error) {
    setStatus(`Could not read file: ${error.message}`, true);
  }

  event.target.value = "";
});

$("reviewEvtx").addEventListener("click", async event => {
  if (importInProgress) return;
  const button = event.currentTarget;
  importInProgress = true;
  button.disabled = true;
  try {
    const batch = await importEvtxProjection($("evtxOriginal").files[0], $("evtxProjection").files[0]);
    showImportedBatch(batch);
    setStatus(`Original EVTX SHA-256 matched. Loaded ${batch.doc.events.length} externally extracted events for review.`);
  } catch (error) {
    setStatus(`EVTX review rejected: ${error.message}`, true);
  } finally {
    button.disabled = false;
    importInProgress = false;
  }
});

$("nativeFiles").addEventListener("change", async event => {
  const input = event.currentTarget;
  if (importInProgress || !input.files.length) return;
  importInProgress = true;
  input.disabled = true;
  try {
    const batch = await ingestEvidence([...input.files], { actor: $("acquisitionActor").value });
    showImportedBatch(batch);
    setStatus(`Imported ${result.timeline.length} observations from ${result.evidence.length} originals.`);
  } catch (error) {
    setStatus(`Import rejected: ${error.message}. Previous review, if any, was retained.`, true);
  } finally {
    input.value = "";
    input.disabled = false;
    importInProgress = false;
  }
});

document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => {
    currentView = button.dataset.view;
    render();
  });
});

render();
