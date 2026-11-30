import Link from "next/link";
import { getCanonicalCurrentSeason, getCanonicalTeamDiscovery } from "@/lib/events/serverSnapshot";
import SiteShell from "@/components/navigation/SiteShell";
import PageContainer from "@/components/ui/PageContainer";
import PageHeader from "@/components/ui/PageHeader";
import SurfaceCard from "@/components/ui/SurfaceCard";
import { formatTeamNumber } from "@/lib/tba/formatters";

export default async function TeamsPage() {
  const currentSeason = await getCanonicalCurrentSeason();
  const year = currentSeason?.year ?? null;
  const teams = year === null ? null : await getCanonicalTeamDiscovery(year);

  return (
    <SiteShell>
      <PageContainer>
        <PageHeader eyebrow="Teams" title={`${year ?? "Current season"} teams`} description="Browse teams listed for the current season, then open a team page." />

        {!teams ? (
          <SurfaceCard className="mt-6 border-dashed p-8 text-center">
            <p className="font-semibold text-[var(--fv-text)]">Team directory snapshot unavailable</p>
            <p className="mt-1 text-sm text-[var(--fv-muted)]">The TBA current season or its FieldView team directory is not available yet. Refresh season discovery, then reload this page.</p>
          </SurfaceCard>
        ) : teams.length === 0 ? (
          <SurfaceCard className="mt-6 border-dashed p-8 text-center">
            <p className="font-semibold text-[var(--fv-text)]">No teams were returned for {year}.</p>
            <p className="mt-1 text-sm text-[var(--fv-muted)]">The canonical team directory is currently empty.</p>
          </SurfaceCard>
        ) : (
        <div className="mt-6 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {teams.slice(0, 200).map((team) => (
            <Link
              key={team.key}
              href={`/team/${team.key}`}
              className="min-w-0 rounded-xl border border-[var(--fv-border)] bg-[var(--fv-surface-raised)] p-4 shadow-sm transition-colors hover:border-[var(--fv-brand-border)] hover:bg-[var(--fv-brand-soft)]/40"
            >
              <p className="font-mono text-lg font-bold text-[var(--fv-text)]">
                {formatTeamNumber(team.key)}
              </p>
              <p className="mt-1 truncate text-sm font-semibold text-[var(--fv-text)]">
                {team.nickname || team.name || `Team ${formatTeamNumber(team.key)}`}
              </p>
              <p className="mt-1 truncate text-xs text-[var(--fv-muted)]">
                {team.city}
                {team.state_prov ? `, ${team.state_prov}` : ""}
              </p>
            </Link>
          ))}
        </div>

        )}
        {teams && teams.length > 200 && (
          <p className="mt-6 text-center text-xs text-[var(--fv-muted)]">
            Showing the first 200 teams. Team search will be expanded in the
            next navigation pass.
          </p>
        )}
      </PageContainer>
    </SiteShell>
  );
}
