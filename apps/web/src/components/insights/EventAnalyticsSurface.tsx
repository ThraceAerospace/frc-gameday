"use client";

import { useCallback, useEffect, useState } from "react";
import type { FieldViewEventState } from "@fieldview/domain";
import type { CanonicalAnalyticsPublication } from "@/lib/insights/analytics-publication";
import EventAnalyticsDashboard from "./EventAnalyticsDashboard";

function pendingPublication(eventKey: string): CanonicalAnalyticsPublication {
  return {
    event_key: eventKey,
    revision: 0,
    status: "pending",
    due_at: null,
    calculated_at: null,
    source_revision: null,
    publication: null,
  };
}

export default function EventAnalyticsSurface({
  eventKey,
  eventName,
  initialSnapshot,
}: {
  eventKey: string;
  eventName: string;
  initialSnapshot: FieldViewEventState;
}) {
  const [eventState, setEventState] = useState(initialSnapshot);
  const [analyticsPublication, setAnalyticsPublication] = useState<CanonicalAnalyticsPublication>();
  const [refreshing, setRefreshing] = useState(true);

  const load = useCallback(async () => {
    setRefreshing(true);
    const runtimeOrigin = process.env.NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL;
    if (!runtimeOrigin) {
      setAnalyticsPublication({
        ...pendingPublication(eventKey),
        status: "failed",
      });
      setRefreshing(false);
      return;
    }

    try {
      const [snapshotResponse, analyticsResponse] = await Promise.all([
        fetch(new URL(`/events/${encodeURIComponent(eventKey)}/snapshot`, runtimeOrigin), {
          cache: "no-store",
        }),
        fetch(new URL(`/events/${encodeURIComponent(eventKey)}/analytics`, runtimeOrigin), {
          cache: "no-store",
        }),
      ]);

      if (snapshotResponse.ok) {
        const snapshot = await snapshotResponse.json() as FieldViewEventState;
        if (snapshot.event_key === eventKey) setEventState(snapshot);
      }

      if (analyticsResponse.status === 404) {
        setAnalyticsPublication(pendingPublication(eventKey));
      } else if (analyticsResponse.ok) {
        const publication = await analyticsResponse.json() as CanonicalAnalyticsPublication;
        if (publication.event_key === eventKey && Number.isSafeInteger(publication.revision)) {
          setAnalyticsPublication(publication);
        }
      } else {
        setAnalyticsPublication({
          ...pendingPublication(eventKey),
          status: "failed",
        });
      }
    } catch {
      setAnalyticsPublication({
        ...pendingPublication(eventKey),
        status: "failed",
      });
    } finally {
      setRefreshing(false);
    }
  }, [eventKey]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <EventAnalyticsDashboard
      eventKey={eventKey}
      eventName={eventName}
      eventState={eventState}
      analyticsPublication={analyticsPublication}
      refreshing={refreshing}
      onRefresh={load}
    />
  );
}
