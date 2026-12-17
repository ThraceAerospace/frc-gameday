import { redirect } from "next/navigation";

export default async function LegacyEventPage({ params }: { params: Promise<{ event: string }> }) {
  const { event } = await params;
  redirect(`/events/${encodeURIComponent(event)}`);
}
