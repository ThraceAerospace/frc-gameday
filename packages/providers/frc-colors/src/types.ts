/**
 * Generated public FRC Colors type surface.
 *
 * Run `npm run generate:frc-colors-types` to refresh this file and generated.ts
 * from the provider's published OpenAPI document.
 */
export type * from "./generated.js";
import type { paths } from "./generated.js";

type JsonResponse<Operation> = Operation extends {
  responses: { 200: { content: { "application/json": infer Body } } };
} ? Body : never;

export type FRCColorsTeam = JsonResponse<paths["/v1/team/{teamNumber}"]["get"]>;
