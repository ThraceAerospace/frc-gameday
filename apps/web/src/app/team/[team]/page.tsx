import { redirect } from "next/navigation";

export default async function LegacyTeamPage({ params, searchParams }: { params: Promise<{ team: string }>; searchParams: Promise<{ year?: string }> }) {
  const [{ team }, search] = await Promise.all([params, searchParams]);
  const query = search.year ? `?year=${encodeURIComponent(search.year)}` : "";
  redirect(`/teams/${encodeURIComponent(team)}${query}`);
}
