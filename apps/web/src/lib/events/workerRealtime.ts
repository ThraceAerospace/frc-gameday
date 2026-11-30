"use strict";

import type {
  FieldViewEventState,
  FieldViewEventAnalytics,
  FieldViewTeamEventState,
  FieldViewMatchAnalysis,
  FieldViewMatchFlags,
} from "@fieldview/domain";
export type EventWebSocketStatus = "connecting" | "connected" | "disconnected";
type StatusHandler = (status: EventWebSocketStatus) => void;
export type CanonicalEventSnapshotData = {
  /** Event-owned state remains distinct from independently owned team-event states. */
  state: FieldViewEventState;
  team_states: FieldViewTeamEventState[];
};
export type CanonicalSnapshot = {
  version: number;
  snapshot: CanonicalEventSnapshotData;
  /** True when the canonical EventState includes its event and team roster. */
  complete?: boolean;
  etag?: string;
};
export type CanonicalAnalyticsPublicationPayload = {
  sourceRevision: number;
  calculatedAt: number;
  analyticsRevision?: number;
  matches: Array<{
    key: string;
    analysis?: FieldViewMatchAnalysis;
    flags?: FieldViewMatchFlags;
  }>;
  eventAnalytics?: FieldViewEventAnalytics;
};

export type CanonicalAnalyticsPublication = {
  event_key: string;
  revision: number;
  status: string;
  due_at: number | null;
  pending_invalidation?: Record<string, unknown> | null;
  calculated_at: number | null;
  source_revision: number | null;
  publication: CanonicalAnalyticsPublicationPayload | null;
  etag?: string;
};
type AnalyticsHandler = (value: CanonicalAnalyticsPublication) => void;
type SnapshotHandler = (value: CanonicalSnapshot) => vo¶»§q«^