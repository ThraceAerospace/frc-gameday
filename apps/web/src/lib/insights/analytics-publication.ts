import type {
  FieldViewEventAnalytics,
  FieldViewMatchAnalysis,
  FieldViewMatchFlags,
} from "@fieldview/domain";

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
