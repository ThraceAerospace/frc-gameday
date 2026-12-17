import { redirect } from "next/navigation";

export default async function LegacyMatchPage({ params }: { params: Promise<{ event: string; match: string }> }) {
  const { event, match } = await params;
  redirect(`/events/${encodeURIComponent(event)}/match/${encodeURIComponent(match)}`);
}
