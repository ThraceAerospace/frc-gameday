import { existsSync } from "node:fs";
import type { NextConfig } from "next";
import path from "node:path";
import { resolveFieldViewRuntimeUrl } from "./src/lib/events/runtimeUrl";

// Load the single repository-wide file when present; do not require it for builds
// that receive their environment from the hosting platform.
const rootEnvFile = path.resolve(process.cwd(), "../..", ".env");
if (existsSync(rootEnvFile)) {
  process.loadEnvFile(rootEnvFile);
}

const fieldViewRuntimeUrl = resolveFieldViewRuntimeUrl(process.env);

const nextConfig: NextConfig = {
  // Inline the selected runtime origin into both server and browser bundles.
  // On Vercel Preview, this is derived from VERCEL_GIT_COMMIT_REF.
  ...(fieldViewRuntimeUrl !== undefined
    ? { env: { NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL: fieldViewRuntimeUrl } }
    : {}),
  transpilePackages: [
    "@fieldview/domain",
    "@fieldview/provider-tba",
    "@fieldview/provider-statbotics",
    "@fieldview/provider-frc-colors",
    "@fieldview/analytics",
  ],
  allowedDevOrigins: ['192.168.18.6'],
};

export default nextConfig;
