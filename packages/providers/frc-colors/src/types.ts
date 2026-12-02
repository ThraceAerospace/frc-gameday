/** Public FRC Colors types derived from the upstream OpenAPI document. */
export type * from "./generated.js";
import type { paths } from "./generated.js";

type JsonResponse<Operation> = Operation extends {
  responses: { 200: { content: { "application/json": infer Body } } };
} ? Body : never;

export type FRCColorsTeam = JsonResponse<paths["/v1/team/{team}"]["get"]>;
