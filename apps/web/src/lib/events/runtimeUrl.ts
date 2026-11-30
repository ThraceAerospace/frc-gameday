type RuntimeEnvironment = Record<string, string | undefined>;

const WORKER_NAME = "runtime";
const WORKERS_DEV_DOMAIN = "frc-fieldview.workers.dev";

/**
 * Wrangler names Worker Previews after the current Git branch by default.
 * Cloudflare serves the stable Preview URL as
 * <preview-name>-<worker-name>.<workers.dev-subdomain>.
 */
export function normalizeWorkerPreviewName(branch: string): string {
  return branch
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Resolve the canonical runtime origin at build time.
 *
 * Vercel Preview deployments use their Git branch's Cloudflare Worker Preview.
 * Production keeps the explicitly configured production runtime URL. Local
 * development keeps the configured local/development URL.
 */
export function resolveFieldViewRuntimeUrl(env: RuntimeEnvironment): string | undefined {
  if (env.VERCEL_ENV === "preview") {
    const branch = env.VERCEL_GIT_COMMIT_REF;
    if (!branch) return "";

    const previewName = normalizeWorkerPreviewName(branch);
    if (!previewName) return "";

    return `https://${previewName}-${WORKER_NAME}.${WORKERS_DEV_DOMAIN}`;
  }

  return env.NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL;
}
