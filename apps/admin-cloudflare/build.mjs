import { spawnSync } from "node:child_process";

for (const [cmd, args] of [
  ["npx", ["--yes", "@tailwindcss/cli@4.1.14", "-i", "apps/admin-cloudflare/src/style.css", "-o", "apps/admin-cloudflare/src/generated.css"]],
  ["npx", ["--yes", "vite@7.1.12", "build", "--config", "apps/admin-cloudflare/vite.config.ts"]],
]) {
  const result = spawnSync(cmd, args, {
    stdio: "inherit",
    // Windows exposes npm executables as .cmd shims; cmd.exe is required
    // to launch those shims. Linux executes npx directly without a shell.
    shell: process.platform === "win32",
  });

  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
