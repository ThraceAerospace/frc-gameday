import { TBAApiClient } from "../../../../packages/providers/tba/src/client.ts";
import { FRCColorsApiClient } from "../../../../packages/providers/frc-colors/src/client.ts";
import { createEndpointState, type EndpointState } from "../runtime/endpoint-state.ts";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import type { RuntimeBootstrapBundle, RuntimeBootstrapKind } from "../runtime/bootstrap.ts";

type Provider = "tba" | "frc-colors";
type Resource = { provider: Provider; endpoint: string; acquire: () => Promise<Response> };

function eventResources(eventKey: string, tba: TBAApiClient): Resource[] {
  return [
    { provider: "tba", endpoint: TBAApiClient.eventPath(eventKey), acquire: () => tba.getEvent(eventKey) },
    { provider: "tba", endpoint: TBAApiClient.eventTeamsPath(eventKey), acquire: () => tba.getEventTeams(eventKey) },
  ];
}

function teamResources(teamKey: string, year: number, tba: TBAApiClient, colors: FRCColorsApiClient): Resource[] {
  const teamNumber = Number(teamKey.replace(/^frc/i, ""));
  return [
    { provider: "tba", endpoint: TBAApiClient.teamPath(teamKey), acquire: () => tba.getTeam(teamKey) },
    { provider: "tba", endpoint: TBAApiClient.teamEventsPath(teamKey, year), acquire: () => tba.getTeamEvents(teamKey, year) },
    { provider: "frc-colors", endpoint: FRCColorsApiClient.teamPath(teamNumber), acquire: () => colors.getTeam(teamNumber) },
  ];
}

function cacheMaxAge(value: string | null): number | null {
  const directive = value?.split(",").map((part) => part.trim())
    .find((part) => part.toLowerCase().startsWith("max-age="));
  if (!directive) return null;
  const seconds = Number(directive.slice(8).replace(/"/g, ""));
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}

export async function acquireRuntimeBootstrap(
  env: RuntimeEnvironment,
  kind: RuntimeBootstrapKind,
  key: string,
  year: number,
  bootstrapId: string,
): Promise<RuntimeBootstrapBundle> {
  const tba = new TBAApiClient({ apiKey: env.TBA_API_KEY, baseUrl: env.TBA_API_BASE_URL, ...(env.fetcher ? { fetch: env.fetcher } : {}) });
  const colors = new FRCColorsApiClient({ baseUrl: env.FRC_COLORS_API_BASE_URL, ...(env.fetcher ? { fetch: env.fetcher } : {}) });
  const resources = kind === "event" ? eventResources(key, tba) : teamResources(key, year, tba, colors);

  const states: EndpointState<unknown>[] = [];
  // Minimal baseline seed only: EventRuntime gets event + roster; TeamRuntime
  // gets team + season events + optional FRC-Colors. Competition resources are
  // acquired later by the active polling coordinator. Keep requests sequential.
  for (const resource of resources) {
    const state = createEndpointState<unknown>(resource.endpoint);
    const now = Date.now();
    try {
      const response = await resource.acquire();
      const expiresAt = cacheMaxAge(response.headers.get("Cache-Control"));
      if (response.status === 404) {
        states.push({ ...state, status: "unavailable", lastAttemptAt: now });
      } else if (!response.ok) {
        console.warn("[runtime-bootstrap] provider request failed", JSON.stringify({
          kind, key, provider: resource.provider, endpoint: resource.endpoint, status: response.status,
        }));
        states.push({ ...state, status: "failed", lastAttemptAt: now });
      } else {
        const data: unknown = await response.json();
        states.push({
          ...state, status: "available", data, providerData: data,
          etag: response.headers.get("ETag"),
          lastFetchedAt: now,
          expiresAt: expiresAt === null ? null : now + expiresAt * 1000,
          revision: 1, validatorRevision: 1, lastAttemptAt: now,
        });
      }
    } catch (error) {
      console.warn("[runtime-bootstrap] provider request threw", JSON.stringify({
        kind, key, provider: resource.provider, endpoint: resource.endpoint,
        error: error instanceof Error ? error.message : String(error),
      }));
      states.push({ ...state, status: "failed", lastAttemptAt: now });
    }
  }

  return {
    version: 1, bootstrap_id: bootstrapId, kind, key, year,
    acquired_at: Date.now(), resources: states,
  };
}
