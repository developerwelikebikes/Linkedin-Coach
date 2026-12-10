// Shared Apify plumbing for the scrapers (LinkedIn, Luma).
// One place for: auth, starting a run, reading its dataset, and deleting that
// dataset straight after so Apify does not keep a copy of anyone's data.
const API = "https://api.apify.com/v2";

export const hasApify = () => Boolean(process.env.APIFY_TOKEN);

/**
 * Run an actor, return its dataset items, then delete the dataset.
 * @param {string} actor      actor id in tilde form, e.g. "harvestapi~linkedin-profile-scraper"
 * @param {object} input      actor input
 * @param {object} [opts]
 * @param {number} [opts.maxChargeUsd] hard spend cap for this run
 * @param {number} [opts.waitSecs]     seconds to wait for the run to finish
 * @param {boolean} [opts.keepDataset] leave the dataset in place (debugging only)
 * @returns {Promise<object[]>}
 */
export async function runActor(actor, input, opts = {}) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN is not set");
  const { maxChargeUsd = 0.05, waitSecs = 60, keepDataset = false } = opts;
  const auth = { Authorization: `Bearer ${token}` };

  const qs = new URLSearchParams({
    waitForFinish: String(waitSecs),
    maxTotalChargeUsd: String(maxChargeUsd),
  });
  const run = await fetch(`${API}/acts/${actor}/runs?${qs}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).then((r) => r.json());

  const datasetId = run.data?.defaultDatasetId;
  const status = run.data?.status;
  if (status !== "SUCCEEDED" || !datasetId) {
    throw new Error(`${actor} failed: ${run.error?.message ?? status ?? "no response"}`);
  }

  const items = await fetch(`${API}/datasets/${datasetId}/items?clean=true`, { headers: auth })
    .then((r) => r.json());
  if (!keepDataset) {
    await fetch(`${API}/datasets/${datasetId}`, { method: "DELETE", headers: auth }).catch(() => {});
  }
  return Array.isArray(items) ? items : [];
}
