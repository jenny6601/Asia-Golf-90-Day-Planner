const MODEL_IDS = Object.freeze(["ecmwf_ec46", "ecmwf_seas5"]);
const DEFAULT_URL = model => "https://api.open-meteo.com/data/" + model + "/static/meta.json";

function toIso(value) {
  return Number.isFinite(value) ? new Date(value * 1000).toISOString() : null;
}

export async function fetchModelMetadataWithRetry(model, options = {}) {
  if (!MODEL_IDS.includes(model)) throw new Error("Unsupported model metadata endpoint: " + model);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const wait = options.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? (() => new Date().toISOString());
  const maxAttempts = Math.min(3, Math.max(1, Number.isInteger(options.maxAttempts) ? options.maxAttempts : 3));
  const delaysMs = options.delaysMs ?? [500, 1000];
  const metadataUrl = DEFAULT_URL(model);
  const attempts = [];
  let payload = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = now();
    try {
      const response = await fetchImpl(metadataUrl, {
        signal: AbortSignal.timeout(options.timeoutMs ?? 10000)
      });
      const fetchedAt = now();
      if (!response.ok) {
        attempts.push({
          attempt, startedAt, fetchedAt, status: "http-error",
          httpStatus: response.status, error: "HTTP " + response.status
        });
        if (attempt < maxAttempts) {
          await wait(delaysMs[attempt - 1] ?? delaysMs.at(-1) ?? 1000);
          continue;
        }
        break;
      }
      const body = await response.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        attempts.push({
          attempt, startedAt, fetchedAt: now(), status: "invalid-response",
          httpStatus: response.status, error: "Metadata response is not a JSON object"
        });
        if (attempt < maxAttempts) {
          await wait(delaysMs[attempt - 1] ?? delaysMs.at(-1) ?? 1000);
          continue;
        }
        break;
      }
      payload = body;
      attempts.push({ attempt, startedAt, fetchedAt: now(), status: "success", httpStatus: response.status });
      break;
    } catch (error) {
      attempts.push({
        attempt, startedAt, fetchedAt: now(), status: "network-error",
        httpStatus: null, error: error instanceof Error ? error.message : String(error)
      });
      if (attempt < maxAttempts) {
        await wait(delaysMs[attempt - 1] ?? delaysMs.at(-1) ?? 1000);
      }
    }
  }

  const successful = payload !== null;
  const successfulAttempt = attempts.find(row => row.status === "success");
  return {
    model,
    metadataUrl,
    status: successful ? "available" : "unavailable",
    fetchedAt: successfulAttempt?.fetchedAt ?? attempts.at(-1)?.fetchedAt ?? now(),
    attempts,
    attemptCount: attempts.length,
    lastRunInitialisationTime: successful ? toIso(payload.last_run_initialisation_time) : null,
    lastRunModificationTime: successful ? toIso(payload.last_run_modification_time) : null,
    lastRunAvailabilityTime: successful ? toIso(payload.last_run_availability_time) : null,
    temporalResolutionSeconds: successful ? payload.temporal_resolution_seconds ?? null : null,
    updateIntervalSeconds: successful ? payload.update_interval_seconds ?? null : null,
    fallbackUsed: false
  };
}

export async function fetchBothModelMetadata(options = {}) {
  const [ec46, seas5] = await Promise.all([
    fetchModelMetadataWithRetry("ecmwf_ec46", options),
    fetchModelMetadataWithRetry("ecmwf_seas5", options)
  ]);
  return {
    fetchedAt: options.now?.() ?? new Date().toISOString(),
    ec46,
    seas5,
    status: ec46.status === "available" && seas5.status === "available" ? "available" : "review-required",
    fallbackUsed: false
  };
}
