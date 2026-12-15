"use client";

import Link from "next/link";
import { ChevronDownIcon, ChevronUpIcon } from "@heroicons/react/20/solid";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EventAnalyticsResponse, ReviewFinding, TeamAnalyticsRow, TeamInsight } from "@/lib/insights/types";
import type { FieldViewEventState, FieldViewTeamEventAnalytics, FieldViewTeamEventState } from "@fieldview/domain";
import type { CanonicalAnalyticsPublication } from "@/lib/events/workerRealtime";
import { toEventAnalyticsDashboardData } from "@/lib/insights/canonical-dashboard-adapter";
import { formatTeamNumber, matchCode, matchShortName } from "@/lib/tba/formatters";
import type { StatboticsTeamEvent, StatboticsTeamYear } from "@fieldview/provider-statbotics/types";

type TeamSeasonHistory = { team: { nickname?: string | null; name?: string | null }; season: StatboticsTeamYear | null; events: { event: { key: string; name: string; short_name?: string | null; start_date: string; week?: number | null }; statbotics: StatboticsTeamEvent | null; status: "ready" | "unavailable" }[] };
type TeamMatchRow = { matchKey:string; matchLabel:string; compLevel:string; event:{key:string;name:string;shortName?:string|null;startDate:string}; partners:string[]; opponents:string[]; alliance:"red"|"blue"; predicted:number|null; actual:number|null; residual:number|null; opponentPredicted:number|null; opponentActual:number|null; opponentResidual:number|null; alliancePreEPATotal:number|null; opponentPreEPATotal:number|null; alliancePreComponents:Record<string,number>; actualComponents:Record<string,number>; redWinProbability:number|null; teamWinProbability:number|null; rpOutcomes:{key:string;predicted:number|null;achieved:boolean|null}[]; won:boolean|null; preEPA:number|null; postEPA:number|null; deltaEPA:number|null; preComponents:Record<string,number>; postComponents:Record<string,number>; allianceDeltaSpread:number|null; sharedAllianceUpdate:boolean; statboticsAvailable:boolean } ;
type TeamMatchAnalysis = { team:number; year:number; eventCount:number; matchCount:number; anomalySummary:{matchesWithAnomalies:number;matchesEvaluated:number;frequency:number|null;allianceUnderperformance:number;allianceOverperformance:number;opponentAnomalies:number;highConfidenceMisses:number;baseline:string}; anomalies:{matchKey:string;matchLabel:string;event:{key:string;name:string;startDate:string};compLevel:string;partners:string[];opponents:string[];alliance:string;residual:number|null;opponentResidual:number|null;teamWinProbability:number|null;won:boolean|null;kinds:string[];reasons:string[];highConfidenceMiss:boolean}[]; summary:{matches:number;wins:number;losses:number;ties:number;winRate:number|null;meanResidual:number|null;meanAbsoluteError:number|null;rootMeanSquareError:number|null;meanMatchEPAChange:number|null;epaStart:number|null;epaEnd:number|null;rp:{key:string;sampleSize:number;accuracy:number|null;brier:number|null}[]}; eventSummaries:{event:{key:string;name:string;shortName?:string|null;startDate:string};matches:number;wins:number;losses:number;ties:number;winRate:number|null;meanResidual:number|null;meanAbsoluteError:number|null;rootMeanSquareError:number|null;meanMatchEPAChange:number|null;epaStart:number|null;epaEnd:number|null}[]; phaseSummaries:{phase:string;matches:number;wins:number;losses:number;ties:number;winRate:number|null;meanResidual:number|null;meanAbsoluteError:number|null;rootMeanSquareError:number|null;meanMatchEPAChange:number|null;epaStart:number|null;epaEnd:number|null;rp:{key:string;sampleSize:number;accuracy:number|null;brier:number|null}[]}[];eliminationShift:{eliminationMatchCount:number;eligibleEventCount:number;negativeEventCount:number;positiveEventCount:number;directionalEventCount:number;meanShift:number|null;medianShift:number|null;signTestPValue:number|null;minimumQualificationMatchesPerEvent:number;minimumEliminationMatchesPerEvent:number;interpretation:"insufficient-history"|"no-elimination-matches"|"single-event-shift"|"recurring-negative-shift"|"no-established-negative-shift";events:{event:{key:string;name:string;shortName?:string|null;startDate:string};qualificationMatches:number;eliminationMatches:number;qualificationMeanResidual:number|null;eliminationMeanResidual:number|null;shift:number;shiftStandardError:number;qualificationMatchKeys:string[];eliminationMatchKeys:string[]}[]};residualPattern:{eligibleEventCount:number;negativeEventCount:number;positiveEventCount:number;meanTeamResidual:number|null;signTestPValue:number|null;positiveSignTestPValue:number|null;interpretation:"insufficient-history"|"single-event-below-baseline"|"single-event-above-baseline"|"recurring-below-baseline"|"recurring-above-baseline"|"no-established-pattern";events:{event:{key:string;name:string;shortName?:string|null;startDate:string};teamMatches:number;baselineAllianceSamples:number;teamMeanResidual:number;baselineMeanResidual:number;baselineStandardDeviation:number;belowOneSigma:number;aboveOneSigma:number;belowBaseline:boolean;matchKeys:string[]}[];diagnostics?:{event:{key:string;name:string;shortName?:string|null;startDate:string};matches:number;scoredMatches:number;teamResidualSamples:number;opponentResidualSamples:number;baselineAllianceSamples:number;eligible:boolean}[]};matches:TeamMatchRow[];collection:{state:string;statboticsMatches:number;totalMatches:number;updatedAt:number}};
type CanonicalTeamMatchEvidence = {
  match_key: string; match_label: string; competition_level: string; alliance: "red" | "blue";
  partner_team_numbers: number[]; opponent_team_numbers: number[];
  predicted_score: number | null; actual_score: number | null; score_residual: number | null;
  opponent_predicted_score: number | null; opponent_actual_score: number | null; opponent_score_residual: number | null;
  win_probability: number | null; won: boolean | null; pre_match_epa: number | null; post_match_epa: number | null; epa_change: number | null;
  alliance_pre_epa_total: number | null; opponent_pre_epa_total: number | null;
  alliance_pre_components: Record<string, number>; actual_components: Record<string, number>;
  pre_match_components: Record<string, number>; post_match_components: Record<string, number>;
  alliance_delta_spread: number | null; shared_alliance_update: boolean;
  event: { key: string; name: string; shortName: string | null; startDate: string };
};
type CanonicalTeamPhaseSummary = {
  phase: string; matches: number; predictionSamples: number; wins: number; losses: number; ties: number;
  winRate: number | null; meanResidual: number | null; meanAbsoluteError: number | null; rootMeanSquareError: number | null;
  meanMatchEPAChange: number | null; epaStart: number | null; epaEnd: number | null;
};
type CanonicalTeamAnalysisResponse = {
  team: number; year: number; eventCount: number; analyzedEventCount: number; matchCount: number; matchesSeen: number;
  events: { event: { key: string; name: string; shortName: string | null; startDate: string }; status: "ready" | "pending" | "unavailable"; analytics: FieldViewTeamEventAnalytics | null }[];
  summary: Omit<CanonicalTeamPhaseSummary, "phase">;
  phaseSummaries: CanonicalTeamPhaseSummary[];
  eliminationShift: {
    eliminationMatchCount: number; eligibleEventCount: number; negativeEventCount: number; positiveEventCount: number; directionalEventCount: number;
    meanShift: number | null; medianShift: number | null; signTestPValue: number | null;
    minimumQualificationMatchesPerEvent: number; minimumEliminationMatchesPerEvent: number;
    interpretation: "insufficient-history" | "no-elimination-matches" | "single-event-shift" | "recurring-negative-shift" | "no-established-negative-shift";
    events: { event: CanonicalTeamMatchEvidence["event"]; qualificationMatches: number; eliminationMatches: number; qualificationMeanResidual: number; eliminationMeanResidual: number; shift: number; shiftStandardError: number; qualificationMatchKeys: string[]; eliminationMatchKeys: string[] }[];
  };
  residualPattern: {
    eligibleEventCount: number; negativeEventCount: number; positiveEventCount: number; meanTeamResidual: number | null;
    signTestPValue: number | null; positiveSignTestPValue: number | null;
    interpretation: "insufficient-history" | "single-event-below-baseline" | "single-event-above-baseline" | "recurring-below-baseline" | "recurring-above-baseline" | "no-established-pattern";
    events: { event: CanonicalTeamMatchEvidence["event"]; teamMatches: number; baselineAllianceSamples: number; teamMeanResidual: number; baselineMeanResidual: number; baselineStandardDeviation: number; belowOneSigma: number; aboveOneSigma: number; belowBaseline: boolean; matchKeys: string[] }[];
  };
  anomalySummary: { matchesWithAnomalies: number; matchesEvaluated: number; frequency: number | null; allianceUnderperformance: number; allianceOverperformance: number; opponentAnomalies: number; highConfidenceMisses: number; baseline: string };
  anomalies: (CanonicalTeamMatchEvidence & { kinds: string[]; reasons: string[]; highConfidenceMiss: boolean })[];
  collection: { state: string; analyzedEvents: number; totalEvents: number; updatedAt: number };
};

type Tab = "overview" | "teams" | "qualification" | "playoffs" | "alliances" | "scouting";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Event Overview" },
  { id: "teams", label: "Team Investigation" },
  { id: "qualification", label: "Qualification Analysis" },
  { id: "playoffs", label: "Playoff Analysis" },
  { id: "alliances", label: "Playoff Alliances" },
  { id: "scouting", label: "Suggested Review" },
];
const fmt = (value: number | null | undefined, digits = 1) => typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "—";
const ordinal = (value: number) => {
  const lastTwo = value % 100;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? "th"
    : value % 10 === 1 ? "st" : value % 10 === 2 ? "nd" : value % 10 === 3 ? "rd" : "th";
  return `${value}${suffix}`;
};
const percentileLabel = (value: number | null) => value === null ? "—" : ordinal(Math.round(value * 100));

function allianceTeamNumbers(teamNumber: number, otherTeams: string[]): string[] {
  return [...new Set([String(teamNumber), ...otherTeams])];
}

function highlightedTeamNumbers(teamNumber: number, otherTeams: string[], separator = " · "): ReactNode {
  return allianceTeamNumbers(teamNumber, otherTeams).map((number, index) => <span key={`${number}-${index}`}>{index > 0 ? separator : null}<span className={Number(number) === teamNumber ? "underline decoration-2 underline-offset-2" : undefined}>{number}</span></span>);
}

function teamLinkForNumber(teamNumber:number,name:string):ReactNode {
  return <Link href={`/team/${teamNumber}`} className="font-semibold text-slate-800 hover:text-[var(--fv-brand-strong)]">{teamNumber} · {name}</Link>;
}

function teamNumberLink(teamNumber:number):ReactNode {
  return <Link href={`/team/${teamNumber}`} className="font-semibold text-slate-800 hover:text-[var(--fv-brand-strong)]">{teamNumber}</Link>;
}

export default function EventAnalyticsDashboard({ eventKey, eventName, eventState, analyticsPublication, refreshing, onRefresh }: {
  eventKey: string;
  eventName: string;
  eventState: FieldViewEventState;
  analyticsPublication: CanonicalAnalyticsPublication | undefined;
  refreshing: boolean;
  onRefresh: () => void | Promise<void>;
}) {
  const [teamStateForFocus, setTeamStateForFocus] = useState<FieldViewTeamEventState | null>(null);
  const teamStates = useMemo(
    () => teamStateForFocus ? [teamStateForFocus] : [],
    [teamStateForFocus],
  );
  const data = useMemo(
    () => toEventAnalyticsDashboardData(eventState, teamStates, analyticsPublication),
    [eventState, teamStates, analyticsPublication],
  );
  const [tab, setTab] = useState<Tab>("overview");
  const loading = refreshing;
  const error = !data && analyticsPublication?.status === "failed"
    ? "Event analytics are temporarily unavailable. The last successful publication is not available yet."
    : !data && analyticsPublication?.status === "succeeded" && !analyticsPublication.publication
      ? "The analytics runtime completed without publishing an analytics snapshot. Refresh to retry."
      : null;
  const [teamFocus, setTeamFocus] = useState("");
  const [teamA, setTeamA] = useState("");
  const [teamB, setTeamB] = useState("");
  const [matchAnalysisA, setMatchAnalysisA] = useState<CanonicalTeamAnalysisResponse | null>(null);
  const [matchAnalysisLoading, setMatchAnalysisLoading] = useState(false);
  const [matchAnalysisError, setMatchAnalysisError] = useState<string | null>(null);
  const [matchAnalysisRefreshKey, setMatchAnalysisRefreshKey] = useState(0);

  useEffect(() => {
    if (!teamFocus || !data?.event.year) {
      setTeamStateForFocus(null);
      return;
    }
    let active = true;
    setTeamStateForFocus(null);
    const runtimeOrigin = process.env.NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL;
    if (!runtimeOrigin) return;
    const url = new URL(
      `/teams/frc${teamFocus}/event-state?year=${data.event.year}&event_key=${encodeURIComponent(eventKey)}`,
      runtimeOrigin,
    );
    fetch(url, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return null;
      const result = await response.json() as FieldViewTeamEventState;
      return result.team_key === `frc${teamFocus}` && result.event_key === eventKey ? result : null;
    }).then((result) => {
      if (active) setTeamStateForFocus(result);
    }).catch(() => {
      if (active) setTeamStateForFocus(null);
    });
    return () => { active = false; };
  }, [teamFocus, data?.event.year, eventKey]);

  useEffect(() => {
    if (!teamA || !data?.event.year) {
      setMatchAnalysisA(null); setMatchAnalysisError(null); return;
    }
    let active = true;
    setMatchAnalysisA(null);
    setMatchAnalysisLoading(true); setMatchAnalysisError(null);
    const runtimeOrigin = process.env.NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL;
    if (!runtimeOrigin) {
      setMatchAnalysisError("FieldView runtime is not configured");
      setMatchAnalysisLoading(false);
      return;
    }
    const url = new URL(`/teams/frc${teamA}/season-analytics?year=${data.event.year}`, runtimeOrigin);
    fetch(url, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Team season investigation is temporarily unavailable");
      const result = await response.json();
      if (active) setMatchAnalysisA(result as CanonicalTeamAnalysisResponse);
    }).catch((error) => {
      if (active) { setMatchAnalysisA(null); setMatchAnalysisError(error instanceof Error ? error.message : "Unable to load team investigation"); }
    }).finally(() => { if (active) setMatchAnalysisLoading(false); });
    return () => { active = false; };
  }, [teamA,data?.event.year,matchAnalysisRefreshKey]);

  const teams = data?.teams ?? [];
  const selectedFocus = teams.find((team) => String(team.teamNumber) === teamFocus);
  const focusedInsight = data?.teamInsights?.find((item) => String(item.teamNumber) === teamFocus);
  const selectedA = teams.find((team) => String(team.teamNumber) === teamA);
  const selectedB = teams.find((team) => String(team.teamNumber) === teamB);
  const commonMatches = useMemo(() => data?.matches.filter((record) => {
    const keys = [...record.match.alliances.red.team_keys, ...record.match.alliances.blue.team_keys].map((key) => key.replace(/^frc/i, ""));
    return Boolean(teamA && teamB && keys.includes(teamA) && keys.includes(teamB));
  }) ?? [], [data?.matches, teamA, teamB]);
  const findings = data?.findings ?? [];
  const residuals = data?.allianceResults.filter((item) => item.residual !== null) ?? [];

  return (
    <div className="insights-dashboard mx-auto w-full max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--fv-brand)]">FieldView · Event analytics</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{eventName}</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-500">Understand the competitive landscape: how teams compare, where the field is strongest, and which results have diverged from statistical expectations. Model outputs describe teams and alliances, not robot-specific observations.</p>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => { if (teamA) setMatchAnalysisRefreshKey((value) => value + 1); void onRefresh(); }} disabled={loading} className="rounded-lg border border-[var(--fv-brand-border)] bg-[var(--fv-brand-soft)] px-3 py-2 text-sm font-semibold text-[var(--fv-brand-strong)] hover:bg-[var(--fv-brand-border)] disabled:cursor-not-allowed disabled:opacity-50">{loading ? "Loading…" : "Refresh data"}</button><Link href={`/event/${eventKey}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">Event details</Link></div>
      </div>

      <div className="sticky top-0 z-30 -mx-4 mb-4 border-b border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {data ? (() => {
          const total = data.collection.totalMatchCount;
          const processed = data.collection.processedMatchCount;
          const unavailable = data.collection.unavailableMatchCount;
          const percent = total ? Math.round(processed / total * 100) : 100;
          return <div aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-900">{data.collection.state === "complete" ? "Event analysis complete" : data.collection.state === "partial" ? "Event analysis has gaps" : "Building event analysis"}</p>
                <p className="mt-0.5 text-xs text-slate-600">{processed} of {total} matches processed · {unavailable} without a Statbotics match record</p>
              </div>
              <span className="text-sm font-semibold tabular-nums text-slate-700">{percent}%</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[var(--fv-brand)] transition-[width] duration-500" style={{width:`${percent}%`}} /></div>
            {data.collection.statboticsFetchError ? <p className="mt-2 text-xs leading-5 text-amber-800">
              The bulk Statbotics request failed: {data.collection.statboticsFetchError}. TBA schedule and scores remain available. Use Refresh data to retry the model-data request; model-dependent metrics may be incomplete until it succeeds.
            </p> : unavailable > 0 ? <p className="mt-2 text-xs leading-5 text-amber-800">
              {unavailable} scheduled match(es) have no corresponding record in the Statbotics event collection. TBA match results are still retained. Statbotics may not have published predictions for these matches yet, or may not provide records for that match type. Use Refresh data to request another Statbotics collection.
            </p> : null}
          </div>;
        })() : <div aria-live="polite">
          <p className="text-sm font-semibold text-slate-900">{refreshing ? "Loading event analytics" : "Analytics publication not available yet"}</p>
          <p className="mt-0.5 text-xs text-slate-600">{refreshing ? "Reading the event snapshot and published analytics over HTTP." : analyticsPublication?.status === "pending" || analyticsPublication?.status === "running" ? "The server-side analytics job is still running. Refresh to check for its next publication." : "No analytics snapshot has been published yet. Refresh to check again."}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--fv-brand)]" /></div>
        </div>}
      </div>
      {error && <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {loading && !data ? <div className="mt-8 rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading event analytics…</div> : null}
      {data ? <>
        <nav aria-label="Analytics views" className="no-scrollbar mt-6 flex gap-1 overflow-x-auto border-b border-slate-200">          {TABS.map((item) => <button key={item.id} onClick={() => setTab(item.id)} className={`shrink-0 border-b-2 px-3 py-3 text-sm font-semibold ${tab === item.id ? "border-[var(--fv-brand)] text-[var(--fv-brand-strong)]" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{item.label}</button>)}
        </nav>
        <div className="mt-5">
          {tab === "overview" && <EventOverview data={data} />}
          {tab === "teams" && <section className="space-y-4">
            <TeamSnapshot teams={teams} selectedTeam={teamA} onSelect={(value)=>{setTeamA(value);setTeamFocus(value);setTeamB("");}} team={selectedFocus} insight={focusedInsight ?? null} data={data}/>
            {matchAnalysisLoading ? <p className="text-sm text-slate-500">Loading this team&apos;s season match history and model records…</p> : null}
            {matchAnalysisError ? <p role="alert" className="text-sm text-rose-700">{matchAnalysisError}</p> : null}
            {matchAnalysisA ? <CanonicalTeamAnalysisPanel analysis={matchAnalysisA} name={selectedA?.name ?? `Team ${teamA}`} eventKey={eventKey} records={data.matches} team={selectedA} data={data} /> : !matchAnalysisLoading && !matchAnalysisError && teamA ? <p className="text-sm text-slate-500">No season match analysis is available yet.</p> : null}
          </section>}
          {tab === "qualification" && <QualificationAnalysisPanel data={data} />}
          {tab === "playoffs" && <PlayoffAnalysisPanel data={data} />}
          {tab === "alliances" && <PlayoffAllianceAnalysisPanel data={data} />}
          {tab === "scouting" && <section className="space-y-4">
            <ReviewQueue data={data} />
            <details className="rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">Statistical diagnostics and alliance patterns</summary><div className="space-y-4 p-4">
              <Panel title="Unexpected alliance results" description="Alliance-level score differences from the Statbotics prediction. These are review context, not robot attribution."><ResidualBars residuals={residuals} /></Panel>
              <Panel title="Prediction quality" description="Event-specific score error and winner accuracy across available completed matches."><PredictionQuality stats={data.predictionStats} residualStats={data.residualStats} /></Panel>
              <Panel title="Repeated alliance patterns" description="Repeated three-team qualification combinations with notable average score residuals. These describe combinations, not individual team contribution."><AlliancePatterns findings={findings.filter((item) => item.category === "alliance-pattern")} /></Panel>
            </div></details>
          </section>}
        </div>
        <p className="mt-5 text-[11px] leading-5 text-slate-400">Sources: The Blue Alliance supplies event metadata, team rosters, match scores, score breakdowns, and OPR/DPR/CCWM. Statbotics data is supplied by the FieldView Statbotics mirror and includes model predictions and EPA estimates. Event-level model comparisons and alliance residuals are not robot-specific observations.</p>
      </> : null}
    </div>
  );
}
 



function TeamRiskPanel({analysis}:{analysis:TeamMatchAnalysis}) {
  const summary=analysis.anomalySummary;
  const hasFlags=summary.matchesWithAnomalies>0;
  return <Panel title="Matches worth reviewing" description="Season-wide review leads involving this team. A flag may concern this team's alliance, the opposing alliance, or an unexpected win-probability result; it is not an explanation of cause.">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Matches involving this team flagged</p>
        <p className="mt-1 text-3xl font-black tabular-nums text-slate-950 dark:text-slate-50">{summary.matchesWithAnomalies}<span className="ml-2 text-sm font-semibold text-slate-500">/ {summary.matchesEvaluated}</span></p>
        <p className="mt-1 text-xs text-slate-500">At least one team-side, opponent-side, or prediction flag</p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">High-confidence losses</p>
        <p className="mt-1 text-3xl font-black tabular-nums text-slate-950 dark:text-slate-50">{summary.highConfidenceMisses}</p>
        <p className="mt-1 text-xs text-slate-500">The model gave the alliance at least an 80% chance to win, but it lost</p>
      </div>
    </div>
    <div className="mt-3 grid gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-3">
      <div><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">{summary.allianceUnderperformance}</p><p className="text-xs text-slate-500">Our alliance unusually below prediction</p></div>
      <div><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">{summary.allianceOverperformance}</p><p className="text-xs text-slate-500">Our alliance unusually above prediction</p></div>
      <div><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">{summary.opponentAnomalies}</p><p className="text-xs text-slate-500">Opposing alliance anomaly</p></div>
    </div>
    <p className="mt-2 text-[11px] leading-5 text-slate-500">{summary.baseline} High-confidence losses are counted separately. Alliance anomaly flags require at least 4 scored observations for that side&apos;s season baseline; the team and opposing-alliance baselines are evaluated independently.</p>
    {analysis.anomalies.length ? <div className="mt-4 space-y-3">{analysis.anomalies.map((item)=><article key={item.matchKey} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.matchLabel} · {item.event.name}</p><p className="text-xs text-slate-500">Our alliance <span className={item.alliance==="red"?"font-semibold text-rose-700":"font-semibold text-blue-700"}>{highlightedTeamNumbers(analysis.team,item.partners)}</span> · Opposing alliance <span className={item.alliance==="red"?"font-semibold text-blue-700":"font-semibold text-rose-700"}>{item.opponents.join(" · ")||"—"}</span></p></div><div className="flex flex-wrap gap-1">{item.kinds.map((kind)=><span key={kind} className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{kind.replaceAll("-"," ")}</span>)}</div></div>
      <ul className="mt-2 space-y-1 text-sm text-slate-600 dark:text-slate-300">{item.reasons.map((reason)=><li key={reason}>{reason}</li>)}</ul>
      <a className="mt-2 inline-block text-xs font-semibold text-slate-700 hover:underline dark:text-slate-200" href={`https://www.thebluealliance.com/match/${item.matchKey}`} target="_blank" rel="noreferrer">Inspect match on TBA ↗</a>
    </article>)}</div> : <p className="mt-4 text-sm text-slate-500">{hasFlags?"Flagged matches are not currently available in the loaded sample.":"No matches meet the current review rules."} This does not guarantee every match was routine.</p>}
  </Panel>;
}

function MatchAnalysisSummary({analysis,name}:{analysis:TeamMatchAnalysis;name:string}) {
  const s=analysis.summary;
  const [selectedEvent,setSelectedEvent]=useState(analysis.eventSummaries[0]?.event.key??"");
  const activeEvent=analysis.eventSummaries.find((item)=>item.event.key===selectedEvent)??analysis.eventSummaries[0];
  const rate=(value:number|null)=>value===null?"—":`${(value*100).toFixed(1)}%`;
  return <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Season results</h3><p className="mt-1 text-xs text-slate-500">{name} · {analysis.matchCount} matches across {analysis.eventCount} official events</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{s.wins} wins · {s.losses} losses{s.ties?` · ${s.ties} ties`:""}</span></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-500">Alliance win rate</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950 dark:text-slate-50">{rate(s.winRate)}</p><p className="mt-1 text-xs text-slate-500">Across matches involving this team</p></div>
      <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-500">Mean absolute prediction error</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950 dark:text-slate-50">{fmt(s.meanAbsoluteError)} <span className="text-sm font-semibold">pts</span></p><p className="mt-1 text-xs text-slate-500">Average absolute difference for the full alliance</p></div>
      <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-500">Model strength estimate</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950 dark:text-slate-50">{fmt(s.epaEnd,1)} <span className="text-sm font-semibold">EPA</span></p><p className="mt-1 text-xs text-slate-500">Latest available estimate in this season&apos;s match history</p></div>
    </div>
    <details className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700">
      <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200">Prediction diagnostics and event-by-event results</summary>
      <div className="border-t border-slate-100 p-3 dark:border-slate-700">
        <div className="grid gap-3 sm:grid-cols-3">
          <div><p className="text-xs text-slate-500">Average prediction direction</p><p className="mt-1 font-bold tabular-nums text-slate-900 dark:text-slate-100">{s.meanResidual===null?"—":(s.meanResidual>0?"+":"")+fmt(s.meanResidual)+" pts"}</p><p className="text-xs text-slate-500">Positive = actual alliance score exceeded prediction</p></div>
          <div><p className="text-xs text-slate-500">Large misses weighted more heavily (RMSE)</p><p className="mt-1 font-bold tabular-nums text-slate-900 dark:text-slate-100">{fmt(s.rootMeanSquareError)} pts</p></div>
          <div><p className="text-xs text-slate-500">Matches with model data</p><p className="mt-1 font-bold tabular-nums text-slate-900 dark:text-slate-100">{analysis.collection.statboticsMatches} / {analysis.collection.totalMatches}</p></div>
        </div>
        <div className="mt-4 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Event-by-event results</h4>
          {analysis.eventSummaries.length?<><div role="tablist" aria-label="Season events" className="mt-3 flex flex-wrap gap-2">{analysis.eventSummaries.map((item)=><button key={item.event.key} type="button" role="tab" aria-selected={activeEvent?.event.key===item.event.key} onClick={()=>setSelectedEvent(item.event.key)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${activeEvent?.event.key===item.event.key?"border-[var(--fv-brand-border)] bg-[var(--fv-brand-soft)] text-[var(--fv-brand-strong)] dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900":"border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"}`}>{item.event.name}</button>)}</div>
          {activeEvent?<div role="tabpanel" className="mt-3 grid gap-3 sm:grid-cols-3"><div><p className="text-xs text-slate-500">Alliance record</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{activeEvent.wins}–{activeEvent.losses}–{activeEvent.ties}</p></div><div><p className="text-xs text-slate-500">Win rate</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{rate(activeEvent.winRate)}</p></div><div><p className="text-xs text-slate-500">Mean absolute error</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{fmt(activeEvent.meanAbsoluteError)} pts</p></div></div>:null}</>:<p className="mt-3 text-sm text-slate-500">No event-level match summaries are available.</p>}
        </div>
      </div>
    </details>
    <ResidualPatternPanel analysis={analysis}/>
    <p className="mt-3 text-xs text-slate-500">Score prediction metrics describe the six-team alliance result, not an individual robot&apos;s contribution. EPA is a model estimate, not a measured score.</p>
  </section>;
}

function PhasePerformancePanel({analysis,phase}:{analysis:TeamMatchAnalysis;phase:"qualification"|"elimination"}) {
  const isQual=phase==="qualification";
  const phaseItems=analysis.phaseSummaries.filter((item)=>isQual?item.phase==="qm":["ef","qf","sf","f"].includes(item.phase));
  const phaseMatches=phaseItems.reduce((sum,item)=>sum+item.matches,0);
  const weighted=(key:"meanResidual"|"meanAbsoluteError",items=phaseItems)=>{
    const available=items.filter((item)=>item[key]!==null);
    const count=available.reduce((sum,item)=>sum+item.matches,0);
    return count?available.reduce((sum,item)=>sum+(item[key]??0)*item.matches,0)/count:null;
  };
  const residualItems=phaseItems.filter((item)=>item.rootMeanSquareError!==null);
  const residualCount=residualItems.reduce((sum,item)=>sum+item.matches,0);
  const phaseData=phaseItems.length?{
    matches:phaseMatches,
    wins:phaseItems.reduce((sum,item)=>sum+item.wins,0),
    losses:phaseItems.reduce((sum,item)=>sum+item.losses,0),
    ties:phaseItems.reduce((sum,item)=>sum+item.ties,0),
    winRate:(phaseItems.reduce((sum,item)=>sum+item.wins,0)+phaseItems.reduce((sum,item)=>sum+item.losses,0))>0
      ?phaseItems.reduce((sum,item)=>sum+item.wins,0)/(phaseItems.reduce((sum,item)=>sum+item.wins+item.losses,0)):null,
    meanResidual:weighted("meanResidual"),
    meanAbsoluteError:weighted("meanAbsoluteError"),
    rootMeanSquareError:residualCount?Math.sqrt(residualItems.reduce((sum,item)=>sum+(item.rootMeanSquareError??0)**2*item.matches,0)/residualCount):null,
    epaStart:phaseItems.find((item)=>item.epaStart!==null)?.epaStart??null,
    epaEnd:[...phaseItems].reverse().find((item)=>item.epaEnd!==null)?.epaEnd??null,
    rp:["energized","supercharged","traversal"].map((key)=>{
      const values=phaseItems.flatMap((item)=>item.rp.filter((rp)=>rp.key===key));
      const accuracyValues=values.filter((item)=>item.accuracy!==null);
      const brierValues=values.filter((item)=>item.brier!==null);
      const sampleSize=values.reduce((sum,item)=>sum+item.sampleSize,0);
      const accuracyCount=accuracyValues.reduce((sum,item)=>sum+item.sampleSize,0);
      const brierCount=brierValues.reduce((sum,item)=>sum+item.sampleSize,0);
      return {key,sampleSize,accuracy:accuracyCount?accuracyValues.reduce((sum,item)=>sum+(item.accuracy??0)*item.sampleSize,0)/accuracyCount:null,brier:brierCount?brierValues.reduce((sum,item)=>sum+(item.brier??0)*item.sampleSize,0)/brierCount:null};
    }).filter((item)=>item.sampleSize>0),
  }:null;
  const title=isQual?"Qualification matches":"Elimination matches";
  if(!phaseData) return <section><h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3><p className="mt-2 text-sm text-slate-500">No {isQual?"qualification":"elimination"} match sample is available yet.</p></section>;
  return <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3><p className="mt-1 text-xs text-slate-500">{phaseData.matches} matches across the official season</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">{phaseData.wins}–{phaseData.losses}–{phaseData.ties} alliance record</span></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-500">Alliance win rate</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950 dark:text-slate-50">{phaseData.winRate===null?"—":`${(phaseData.winRate*100).toFixed(1)}%`}</p><p className="mt-1 text-xs text-slate-500">Results from {isQual?"qualification":"elimination"} matches only</p></div>
      <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-500">Mean absolute prediction error</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950 dark:text-slate-50">{fmt(phaseData.meanAbsoluteError)} <span className="text-sm font-semibold">pts</span></p><p className="mt-1 text-xs text-slate-500">Average absolute miss for the full alliance</p></div>
    </div>
    <details className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700"><summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200">Additional model metrics</summary><div className="grid gap-3 border-t border-slate-100 p-3 dark:border-slate-700 sm:grid-cols-3"><div><p className="text-xs text-slate-500">Prediction direction (actual − predicted)</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{phaseData.meanResidual===null?"—":(phaseData.meanResidual>0?"+":"")+fmt(phaseData.meanResidual)+" pts"}</p></div><div><p className="text-xs text-slate-500">Large misses weighted more (RMSE)</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{fmt(phaseData.rootMeanSquareError)} pts</p></div><div><p className="text-xs text-slate-500">Model EPA at first → last match</p><p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{fmt(phaseData.epaStart,2)} → {fmt(phaseData.epaEnd,2)}</p></div></div></details>
    {isQual&&phaseData.rp.length ? <details className="mt-2 rounded-lg border border-slate-200 dark:border-slate-700"><summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200">Ranking-point prediction accuracy</summary><div className="grid grid-cols-3 gap-2 border-t border-slate-100 p-3 dark:border-slate-700">{phaseData.rp.map((item)=><div key={item.key} className="rounded-lg bg-slate-50 p-2 dark:bg-slate-900"><p className="text-[10px] font-semibold uppercase text-slate-500">{item.key} RP</p><p className="text-sm font-bold text-slate-900 dark:text-slate-100">{item.accuracy===null?"—":`${(item.accuracy*100).toFixed(1)}%`}</p><p className="text-[10px] text-slate-500">{item.sampleSize} matches · Brier {fmt(item.brier,3)}</p></div>)}</div></details>:null}
    <p className="mt-3 text-xs text-slate-500">{isQual?"Alliance residuals include this team's two alliance partners, not the opposing alliance; they cannot isolate this team's contribution.":"Elimination samples are usually smaller; treat these results as descriptive, not definitive."}</p>
  </section>;
}

function QualificationAnalysisPanel({data}:{data:EventAnalyticsResponse}) {
  const matches=data.matches.filter(({match})=>match.comp_level==="qm").sort((a,b)=>a.match.match_number-b.match.match_number);
  const analysis=data.qualificationAnalysis;
  const calibration=analysis?.predictionCalibration;
  const score=analysis?.scorePrediction;
  const penalties=analysis?.penalties;
  const anomalies=data.qualificationAnomalies??[];
  const scoreFlags=anomalies.filter((item)=>item.outsideExpectedRange);
  const highConfidenceMisses=calibration?.highConfidenceMisses??[];
  const modelUpsets=matches.flatMap(({match,statbotics})=>{
    const probability=statbotics?.pred?.red_win_prob;
    const winner=match.winning_alliance;
    if(typeof probability!=="number"||probability<0||probability>1||
      (winner!=="red"&&winner!=="blue")||match.alliances.red.score<0||match.alliances.blue.score<0) return [];
    const favorite=probability>=0.5?"red" as const:"blue" as const;
    const favoriteProbability=Math.max(probability,1-probability);
    return winner!==favorite&&favoriteProbability>=0.6
      ?[{matchKey:match.key,matchLabel:matchShortName(match,data.event.playoff_type),favorite,favoriteProbability}]
      :[];
  }).sort((a,b)=>b.favoriteProbability-a.favoriteProbability);
  const fmtPct=(value:number|null|undefined)=>value===null||value===undefined?"—":(value*100).toFixed(1)+"%";
  const signed=(value:number|null)=>value===null?"—":(value>0?"+":"")+fmt(value)+" pts";
  return <div className="space-y-4">
    <Panel title="Qualification takeaways" description="Event-wide findings from completed qualification matches. Calibration, score error, and high-penalty counts are separate signals.">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <QualityMetric label="Winner prediction accuracy" value={fmtPct(calibration?.accuracy)} detail={(calibration?.matchCount??0)+" matches with prediction and winner"}/>
        <QualityMetric label="Underdog wins" value={String(calibration?.underdogWins??0)} detail="Matches won by the side with under 50% predicted chance"/>
        <QualityMetric label="Score MAE" value={fmt(score?.meanAbsoluteError)} unit="pts" detail={(score?.allianceCount??0)+" predicted alliance scores"}/>
        <QualityMetric label="High-confidence misses" value={String(highConfidenceMisses.length)} detail="Predicted winner had at least 80% probability but lost"/>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-slate-100 p-3">
          <h3 className="text-sm font-semibold text-slate-900">Unexpected outcomes</h3>
          {highConfidenceMisses.length?<ul className="mt-2 space-y-1 text-sm">{highConfidenceMisses.map((item)=><li key={item.matchKey} className="flex justify-between gap-3"><a className="font-semibold text-slate-800 hover:underline" href={"https://www.thebluealliance.com/match/"+item.matchKey} target="_blank" rel="noreferrer">{item.matchLabel}</a><span className="text-right text-slate-500">{item.predictedWinner} favored · {fmtPct(item.probability)}</span></li>)}</ul>:<p className="mt-2 text-sm text-slate-500">No high-confidence winner misses in the available sample.</p>}
          <p className="mt-2 text-xs text-slate-500">Score anomalies are independent: {scoreFlags.length} alliance score residuals fell outside the event-calibrated range.</p>
        </div>
        <div className="rounded-lg border border-slate-100 p-3">
          <h3 className="text-sm font-semibold text-slate-900">Score prediction bias</h3>
          <p className="mt-1 text-xs text-slate-500">Residual = actual − predicted. Positive means the model tended to predict too low.</p>
          <p className="mt-2 text-2xl font-black tabular-nums text-slate-900">{signed(score?.meanResidual??null)}</p>
          <p className="mt-1 text-xs text-slate-500">RMSE {fmt(score?.rootMeanSquareError)} pts · separate from whether the model picked the winner.</p>
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-slate-100 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Model upsets</h3>
          <span className="text-xs text-slate-500">Favorite had at least 60% predicted win probability</span>
        </div>
        {modelUpsets.length ? <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {modelUpsets.map((item)=><li key={item.matchKey} className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2 text-sm">
            <a className="font-semibold text-slate-800 hover:underline" href={"https://www.thebluealliance.com/match/"+item.matchKey} target="_blank" rel="noreferrer">{item.matchLabel}</a>
            <span className="text-right text-xs text-slate-500">{item.favorite} favored · {fmtPct(item.favoriteProbability)} · {item.favorite==="red"?"Blue":"Red"} won</span>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-slate-500">No completed qualification match meets the upset threshold in the available sample.</p>}
        <p className="mt-2 text-[11px] text-slate-500">This is a probability-based upset flag, separate from score-residual anomalies. It does not imply that the model was poorly calibrated overall.</p>
      </div>
    </Panel>
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Model calibration details <span className="ml-1 text-xs font-normal text-slate-500">Optional model-quality diagnostic</span></summary>
      <p className="mt-2 text-xs text-slate-500">This helps evaluate whether Statbotics&apos; win probabilities are well calibrated over many matches. It is useful for validating the model, but less actionable for reviewing an individual match.</p>
      {calibration?.bins.length?<div className="mt-3 overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead><tr className="border-b text-left text-[10px] uppercase text-slate-400"><th className="py-2">Predicted red chance</th><th>Matches</th><th>Mean predicted</th><th>Actual red wins</th><th>Observed − predicted</th></tr></thead><tbody>{calibration.bins.map((bin)=><tr key={bin.label} className="border-b border-slate-100"><th className="py-2 text-left">{bin.label}</th><td>{bin.count}</td><td>{fmtPct(bin.meanPredicted)}</td><td>{fmtPct(bin.observedRedWinRate)}</td><td>{(bin.calibrationError>0?"+":"")+(bin.calibrationError*100).toFixed(1)+" pp"}</td></tr>)}</tbody></table></div>:<p className="mt-2 text-sm text-slate-500">No calibration data available.</p>}
      <p className="mt-2 text-xs text-slate-500">{calibration?.matchCount??0} matches · accuracy {fmtPct(calibration?.accuracy)} · Brier score {fmt(calibration?.brierScore,3)} (lower is better).</p>
    </details>
    <Panel title="Prediction performance through qualifications" description="Score error is grouped by match order to show whether the model's event-specific accuracy changed over the qualification schedule.">
      {analysis?.progression.length?<div className="grid gap-3 md:grid-cols-3">{analysis.progression.map((period)=><div key={period.label} className="rounded-lg bg-slate-50 p-3"><h3 className="text-sm font-semibold text-slate-800">{period.label}</h3><p className="text-xs text-slate-500">Q{period.firstMatch}–Q{period.lastMatch} · {period.allianceCount} alliance scores</p><p className="mt-2 text-xl font-bold tabular-nums">{fmt(period.meanAbsoluteError)} <span className="text-xs font-medium text-slate-500">MAE pts</span></p><p className="text-xs text-slate-500">Mean residual {signed(period.meanResidual)}</p></div>)}</div>:<p className="text-sm text-slate-500">Not enough completed qualification predictions to compare match periods.</p>}
    </Panel>
    <Panel title="High penalties" description="Alliance penalty points are compared independently across completed qualification matches. A flag identifies the alliance with unusually high credited penalty points; this does not identify which robot committed the foul.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <QualityMetric label="Matches with penalty data" value={String(penalties?.sampleSize??0)} detail="Completed qualification matches with both alliance totals"/>
        <QualityMetric label="Matches with penalty points" value={String(penalties?.matchesWithPenaltyPoints??0)} detail="At least one penalty point credited"/>
        <QualityMetric label="Total penalty points" value={String(penalties?.totalPenaltyPoints??0)} detail="Red + blue alliance credits"/>
        <QualityMetric label="Unusual-penalty matches" value={String(penalties?.flaggedMatches.length??0)} detail={penalties?.outlierThreshold===null||penalties?.outlierThreshold===undefined?"Outlier test needs at least 10 alliance observations":"Alliance outlier threshold: "+fmt(penalties.outlierThreshold,1)+" points"}/>
      </div>
      {penalties?.flaggedMatches.length?<div className="mt-4 overflow-x-auto"><table className="w-full min-w-[680px] text-sm"><thead><tr className="border-b text-left text-[10px] uppercase text-slate-400"><th className="py-2">Match</th><th>Red count</th><th>Red points</th><th>Blue count</th><th>Blue points</th><th>Combined points</th></tr></thead><tbody>{penalties.flaggedMatches.map((item)=><tr key={item.matchKey} className="border-b border-amber-100 bg-amber-50/60"><th className="py-2 text-left"><a className="font-semibold text-slate-900 hover:underline" href={"https://www.thebluealliance.com/match/"+item.matchKey} target="_blank" rel="noreferrer">{item.matchLabel}</a></th><td>{item.redPenaltyCount??"—"}{item.redFlagged?<span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-900">High</span>:null}</td><td>{item.redPenaltyPoints}</td><td>{item.bluePenaltyCount??"—"}{item.blueFlagged?<span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-900">High</span>:null}</td><td>{item.bluePenaltyPoints}</td><td className="font-bold">{item.totalPenaltyPoints}</td></tr>)}</tbody></table></div>:<p className="mt-3 text-sm text-slate-500">{(penalties?.sampleSize??0)<10?"Penalty outlier flags will be evaluated after at least 10 usable alliance observations from TBA score breakdowns.":"No completed qualification match had an alliance exceed the event's upper outlier fence."}</p>}
      <p className="mt-2 text-xs text-slate-500">Flag rule: Tukey upper fence (Q3 + 1.5 × IQR); when the middle 50% is tied, values above the median are flagged. Flags are review leads, not judgments about responsibility.</p>
    </Panel>
    <Panel title="Qualification match explorer" description="Inspect every qualification match with prediction context. Match flags are independent: one match can have a winner miss, score anomaly, penalty flag, multiple flags, or none.">
      <MatchAnalysisTable data={data} records={matches} playoff={false}/>
      <p className="mt-3 text-xs text-slate-500">Marker guide: Election-style prediction shows the five win-probability bands; Predicted Win/Loss identifies the favored alliance; High Alliance EPA = combined pre-match alliance EPA in the event top quartile; Large Score Delta = an alliance&apos;s absolute actual-minus-predicted score delta in the event top decile; High Penalties = that alliance&apos;s credited penalty points exceed the alliance-level outlier threshold. Anomaly and residual markers are review signals, not claims that a score was impossible. Alliance residuals include all three robots and cannot isolate an individual robot&apos;s contribution.</p>
    </Panel>
  </div>;
}

type MatchReviewFlag = "model-upset" | "anomalous-score" | "large-residual" | "high-penalties" | "high-alliance-epa";
type MatchFlagSummary = {
  prediction: { label: string; tone: string } | null;
  predictedWinner: "red" | "blue" | null;
  winner: "red" | "blue" | null;
  modelUpset: boolean;
  anomalousScore: boolean;
  largeResidual: { red: boolean; blue: boolean };
  highPenalties: { red: boolean; blue: boolean };
  highAllianceEpa: { red: boolean; blue: boolean };
  reviewFlags: MatchReviewFlag[];
};

function quantile(values:number[],p:number):number|null {
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)];
}

function predictionTone(label:string):string {
  switch(label){
    case "Strong Red": return "bg-rose-800 text-white dark:bg-rose-700";
    case "Lean Red": return "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200";
    case "Toss-up": return "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100";
    case "Lean Blue": return "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200";
    default: return "bg-blue-800 text-white dark:bg-blue-700";
  }
}

function buildMatchFlagSummary(_data:EventAnalyticsResponse,record:EventAnalyticsResponse["matches"][number]):MatchFlagSummary {
  const flags=record.flags;
  const reviewFlags=flags?.review_flags??[];
  const red=flags?.alliances.red??[];
  const blue=flags?.alliances.blue??[];
  return {
    prediction:flags?.prediction?{label:flags.prediction.label,tone:predictionTone(flags.prediction.label)}:null,
    predictedWinner:flags?.prediction?.predicted_winner??null,
    winner:flags?.winner??null,
    modelUpset:reviewFlags.includes("model-upset"),
    anomalousScore:reviewFlags.includes("anomalous-score"),
    largeResidual:{
      red:red.some((flag)=>flag.type==="large-score-delta"),
      blue:blue.some((flag)=>flag.type==="large-score-delta"),
    },
    highPenalties:{
      red:red.some((flag)=>flag.type==="high-penalties"),
      blue:blue.some((flag)=>flag.type==="high-penalties"),
    },
    highAllianceEpa:{
      red:red.some((flag)=>flag.type==="high-alliance-epa"),
      blue:blue.some((flag)=>flag.type==="high-alliance-epa"),
    },
    reviewFlags,
  };
}

function MatchAnalysisTable({data,records,playoff,reviewReasons}:{data:EventAnalyticsResponse;records:EventAnalyticsResponse["matches"];playoff:boolean;reviewReasons?:Map<string,string[]>}) {
  const teams=new Map(data.teams.map((team)=>[team.teamKey,team]));
  const officialAllianceName=(teamKeys:string[])=>playoff?data.playoffAnalysis?.alliances.find((alliance)=>teamKeys.every((key)=>alliance.teamKeys.includes(key)))?.name??null:null;
  const summaries=new Map(records.map((record)=>[record.match.key,buildMatchFlagSummary(data,record)]));
  const allianceCell=(record:EventAnalyticsResponse["matches"][number],color:"red"|"blue")=>{
    const {match}=record;
    const alliance=match.alliances[color];
    const summary=summaries.get(match.key)!;
    const result=data.allianceResults.find((item)=>item.matchKey===match.key&&item.color===color);
    const actual=alliance.score>=0?alliance.score:null;
    const residual=result?.residual;
    const isWinner=summary.winner===color;
    const isLoser=summary.winner!==null&&summary.winner!==color;
    const isPredictedWinner=summary.predictedWinner===color;
    const isPredictedLoser=summary.predictedWinner!==null&&summary.predictedWinner!==color;
    const isHighEpa=summary.highAllianceEpa[color];
    const winnerSurface=color==="red"?"border-rose-500 border-l-4 bg-rose-100 ring-2 ring-rose-300 dark:border-rose-400 dark:bg-rose-900 dark:ring-rose-400/60":"border-blue-500 border-l-4 bg-blue-100 ring-2 ring-blue-300 dark:border-blue-400 dark:bg-blue-900 dark:ring-blue-400/60";
    const regularSurface="border-slate-200 bg-transparent dark:border-slate-700";
    const allianceTone=color==="red"?"text-rose-950 dark:text-rose-100":"text-blue-950 dark:text-blue-100";
    const darkAllianceFlag=color==="red"?"bg-rose-800 text-white dark:bg-rose-700":"bg-blue-800 text-white dark:bg-blue-700";
    const lightAllianceFlag=color==="red"?"bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200":"bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200";
    return <td key={color} className="py-1.5 pr-2 align-middle"><div className={"grid min-w-0 grid-cols-[minmax(150px,0.9fr)_minmax(0,1.6fr)] gap-x-2 gap-y-1 rounded-md border px-2 py-1.5 "+(isWinner?winnerSurface:regularSurface)}>
      <div className="flex min-w-0 flex-col justify-end">
        {officialAllianceName(alliance.team_keys)?<p className={"mb-0.5 whitespace-nowrap text-[10px] font-bold "+(color==="red"?"text-rose-800 dark:text-rose-200":"text-blue-800 dark:text-blue-200")}>{officialAllianceName(alliance.team_keys)}</p>:null}
        <div className={"flex min-w-0 flex-nowrap gap-x-1.5 whitespace-nowrap text-base font-bold leading-5 tabular-nums "+allianceTone}>{alliance.team_keys.map((key)=><span key={key}>{teams.has(key)?String(teams.get(key)!.teamNumber):formatTeamNumber(key)}</span>)}</div>
      </div>
      <div className="grid min-w-0 grid-cols-4 gap-1 border-l border-slate-200/70 pl-2 text-center dark:border-slate-700">
        <div className="min-w-0"><p className="truncate text-[8px] uppercase tracking-tight text-slate-500 dark:text-slate-400">Win Chance</p><strong className="block truncate text-sm font-semibold leading-5 tabular-nums text-slate-700 dark:text-slate-200">{typeof record.statbotics?.pred?.red_win_prob==="number"?Math.round((color==="red"?record.statbotics.pred.red_win_prob:1-record.statbotics.pred.red_win_prob)*100)+"%":"—"}</strong></div>
        <div className="min-w-0"><p className="truncate text-[8px] uppercase tracking-tight text-slate-500 dark:text-slate-400">Pred. Score</p><strong className="block truncate text-sm font-semibold leading-5 tabular-nums text-slate-800 dark:text-slate-100">{result?.predicted===null||result?.predicted===undefined?"—":fmt(result.predicted,0)}</strong></div>
        <div className="min-w-0"><p className="truncate text-[8px] uppercase tracking-tight text-slate-500 dark:text-slate-400">Score Delta</p><strong className={"block truncate text-sm font-semibold leading-5 tabular-nums "+(residual===null||residual===undefined?"text-slate-400":residual>0?"text-emerald-600 dark:text-emerald-400":residual<0?"text-rose-600 dark:text-rose-400":"text-slate-500 dark:text-slate-400")}>{residual===null||residual===undefined?"—":(residual>0?"+":"")+fmt(residual,0)}</strong></div>
        <div className="min-w-0"><p className="truncate text-[8px] uppercase tracking-tight text-slate-500 dark:text-slate-400">Actual Score</p><strong className={"block truncate text-sm font-bold leading-5 tabular-nums "+(color==="red"?"text-red-600 dark:text-rose-300":"text-blue-600 dark:text-blue-300")}>{actual===null?"—":fmt(actual,0)}</strong></div>
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-1 border-t border-slate-200/70 pt-1 dark:border-slate-700">
        {isWinner?<span className={"shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-black uppercase leading-3 "+darkAllianceFlag}>Win</span>:isLoser?<span className={"shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-black uppercase leading-3 "+darkAllianceFlag}>Loss</span>:null}
        {isPredictedWinner?<span className={"shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-3 "+lightAllianceFlag}>Predicted Win</span>:null}
        {isPredictedLoser?<span className={"shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-3 "+lightAllianceFlag}>Predicted Loss</span>:null}
        {isHighEpa?<span title="This alliance's combined pre-match EPA is in the top quartile of the event's available alliance estimates." className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold leading-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">High Alliance EPA</span>:null}
        {summary.largeResidual[color]?<span title="This alliance's absolute actual-minus-predicted score delta is in the event-wide top decile." className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold leading-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Large Score Delta</span>:null}
        {summary.highPenalties[color]?<span title="This alliance's credited penalty points exceed the event-level alliance penalty outlier threshold." className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold leading-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">High Penalties</span>:null}
      </div>
    </div></td>;
  };
  if(!records.length)return <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">{playoff?"No playoff matches are available yet.":"No qualification matches are available yet."}</p>;
  return <div className="overflow-x-auto"><table className="w-full min-w-[820px] table-fixed text-xs"><colgroup><col className="w-[16%]"/><col className="w-[42%]"/><col className="w-[42%]"/></colgroup><thead><tr className="border-b text-left text-[10px] uppercase tracking-wide text-slate-400"><th className="py-2 pr-2">Match flags</th><th className="py-2 pr-2 text-rose-800">Red alliance</th><th className="py-2 text-blue-800">Blue alliance</th></tr></thead><tbody>{records.map((record)=>{
    const {match}=record;
    const summary=summaries.get(match.key)!;
    const matchFlags=[
      ...(summary.prediction?[{label:summary.prediction.label,tone:summary.prediction.tone}]:[]),
      ...(summary.modelUpset?[{label:"Model Upset",tone:"bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}]:[]),
      ...(summary.anomalousScore?[{label:"Anomalous Score",tone:"bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}]:[]),
 

    ];
    return [<tr key={match.key} className="border-b border-slate-100 dark:border-slate-800">
      <th className="py-2 pr-2 text-left align-middle">
        <a href={"https://www.thebluealliance.com/match/"+match.key} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-slate-900 hover:text-slate-600 hover:underline dark:text-slate-100 dark:hover:text-white">{matchShortName(match,data.event.playoff_type)}</a>
        {matchFlags.length?<div className="mt-1 flex flex-wrap gap-1">{matchFlags.map((flag,index)=><span key={flag.label+"-"+index} title={flag.label} className={"inline-flex rounded-full px-1.5 py-1 text-[9px] font-bold leading-3 "+flag.tone}>{flag.label}</span>)}</div>:null}
      </th>
      {allianceCell(record,"red")}{allianceCell(record,"blue")}
    </tr>, reviewReasons?.get(match.key)?.length ? <tr key={match.key+"-review-reasons"}><td colSpan={3} className="border-b border-slate-100 px-3 pb-3 pt-1 dark:border-slate-800"><ul className="space-y-1.5 text-xs leading-5 text-slate-600 dark:text-slate-300">{reviewReasons.get(match.key)!.map((reason,index)=><li key={index} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"/><span>{reason}</span></li>)}</ul></td></tr> : null];
  })}</tbody></table></div>;
}

function PlayoffAnalysisPanel({data}:{data:EventAnalyticsResponse}) {
  const matches=data.matches.filter(({match})=>match.comp_level!=="qm").sort((a,b)=>{const order=["ef","qf","sf","f"];return order.indexOf(a.match.comp_level)-order.indexOf(b.match.comp_level)||a.match.set_number-b.match.set_number||a.match.match_number-b.match.match_number;});
  const completed=matches.flatMap((record)=>{
    const {match,statbotics}=record;
    const redScore=match.alliances.red.score;
    const blueScore=match.alliances.blue.score;
    if(redScore<0||blueScore<0)return [];
    const winner=match.winning_alliance==="red"||match.winning_alliance==="blue"?match.winning_alliance:redScore===blueScore?null:redScore>blueScore?"red":"blue";
    const probability=typeof statbotics?.pred?.red_win_prob==="number"?statbotics.pred.red_win_prob:null;
    const redResult=data.allianceResults.find((item)=>item.matchKey===match.key&&item.color==="red");
    const blueResult=data.allianceResults.find((item)=>item.matchKey===match.key&&item.color==="blue");
    return [{record,match,winner,probability,redScore,blueScore,margin:Math.abs(redScore-blueScore),redResult,blueResult}];
  });
  const residualMagnitudes=completed.flatMap((item)=>[item.redResult?.residual,item.blueResult?.residual].filter((value):value is number=>typeof value==="number"&&Number.isFinite(value)).map(Math.abs)).sort((a,b)=>a-b);
  const quantile=(values:number[],p:number)=>values.length?values[Math.min(values.length-1,Math.ceil(values.length*p)-1)]:null;
  const unexpectedThreshold=residualMagnitudes.length>=10?quantile(residualMagnitudes,0.9):null;
  const upsets=completed.flatMap((item)=>{
    const {winner,probability}=item;
    if(!winner||probability===null)return [];
    const predictedWinner=probability>=0.5?"red":"blue";
    const favoriteProbability=predictedWinner==="red"?probability:1-probability;
    return winner!==predictedWinner&&favoriteProbability>=0.6?[{...item,favorite:predictedWinner,favoriteProbability}]:[];
  }).sort((a,b)=>b.favoriteProbability-a.favoriteProbability);
  const unexpected=unexpectedThreshold===null?[]:completed.filter((item)=>[item.redResult?.residual,item.blueResult?.residual].some((value)=>typeof value==="number"&&Math.abs(value)>=unexpectedThreshold)).sort((a,b)=>Math.max(Math.abs(b.redResult?.residual??0),Math.abs(b.blueResult?.residual??0))-Math.max(Math.abs(a.redResult?.residual??0),Math.abs(a.blueResult?.residual??0)));
  const closest=[...completed].sort((a,b)=>a.margin-b.margin).slice(0,5);
  return <div className="space-y-4">
    <Panel title="Playoff upsets" description="Completed elimination matches where the pre-match favorite had at least a 60% win probability but lost.">
      {upsets.length?<div className="w-full min-w-0"><MatchAnalysisTable data={data} records={upsets.map((item)=>item.record)} playoff/></div>:<p className="text-sm text-slate-500">No completed playoff matches meet the upset definition yet. Matches without a winner prediction are excluded.</p>}
    </Panel>
    <Panel title="Unexpected results" description={unexpectedThreshold===null?"Alliance score residuals need a larger completed-match sample before unusual results can be highlighted.":"Matches where at least one alliance's absolute score residual falls in the top 10% of playoff alliance results in this event."}>
      {unexpected.length?<div className="w-full min-w-0"><MatchAnalysisTable data={data} records={unexpected.map((item)=>item.record)} playoff/></div>:<p className="text-sm text-slate-500">{unexpectedThreshold===null?"Not enough scored alliance predictions are available to establish an event-relative threshold.":"No completed playoff match currently falls in the unusual-score range."}</p>}
    </Panel>
    <Panel title="Closest matches" description="The five smallest final score margins among completed elimination matches.">
      {closest.length?<div className="w-full min-w-0"><MatchAnalysisTable data={data} records={closest.map((item)=>item.record)} playoff/></div>:<p className="text-sm text-slate-500">Completed playoff scores are not available yet.</p>}
    </Panel>
    <Panel title="Playoff match explorer" description="Every elimination match record processed so far, with alliance-level score comparisons and the existing match review markers.">
      <MatchAnalysisTable data={data} records={matches} playoff/>
      <p className="mt-3 text-xs text-slate-500">Anomalous Score marks alliance residuals more than two event standard deviations from zero. Unexpected Results above uses a separate event-relative top-decile threshold. Match-level outcomes describe the alliance, not an individual robot.</p>
    </Panel>
  </div>;
}

function PlayoffAllianceAnalysisPanel({data}:{data:EventAnalyticsResponse}) {
  const playoff=data.playoffAnalysis;
  const teamsByKey=new Map(data.teams.map((team)=>[team.teamKey,team]));
  if(!playoff||!playoff.alliances.length)return <Panel title="Playoff alliance investigation" description="Compare official playoff alliances across their elimination performance."><p className="text-sm text-slate-500">Playoff alliance data will appear when TBA publishes the alliance selections and completed match results.</p></Panel>;

  const eligible=playoff.alliances.filter((alliance)=>alliance.scoredMatchCount>0&&alliance.meanResidual!==null);
  const fieldSampleSize=eligible.reduce((sum,alliance)=>sum+alliance.scoredMatchCount,0);
  const fieldMean=fieldSampleSize?eligible.reduce((sum,alliance)=>sum+(alliance.meanResidual??0)*alliance.scoredMatchCount,0)/fieldSampleSize:null;
  const fieldVariance=fieldMean===null||fieldSampleSize<2?null:eligible.reduce((sum,alliance)=>sum+(alliance.scoredMatchCount-1)*(alliance.residualStandardDeviation??0)**2+alliance.scoredMatchCount*((alliance.meanResidual??0)-fieldMean)**2,0)/(fieldSampleSize-1);
  const fieldSpread=fieldVariance===null?null:Math.sqrt(fieldVariance);

  const predictionAssessment=(alliance:typeof playoff.alliances[number])=>{
    if(alliance.scoredMatchCount<2||alliance.meanResidual===null||alliance.residualStandardDeviation===null)return {label:"Insufficient sample",tone:"bg-slate-100 text-slate-600",lower:null as number|null,upper:null as number|null};
    const df=alliance.scoredMatchCount-1;
    const tCritical=[0,12.706,4.303,3.182,2.776,2.571,2.447,2.365,2.306,2.262,2.228,2.201,2.179,2.160,2.145,2.131,2.120,2.110,2.101,2.093,2.086,2.080,2.074,2.069,2.064,2.060,2.056,2.052,2.048,2.045,2.042];
    const margin=(df<=30?tCritical[df]??1.96:1.96)*alliance.residualStandardDeviation/Math.sqrt(alliance.scoredMatchCount);
    const lower=alliance.meanResidual-margin;
    const upper=alliance.meanResidual+margin;
    if(lower>0)return {label:"Above prediction",tone:"bg-emerald-100 text-emerald-800",lower,upper};
    if(upper<0)return {label:"Below prediction",tone:"bg-rose-100 text-rose-800",lower,upper};
    return {label:"Inconclusive",tone:"bg-slate-100 text-slate-700",lower,upper};
  };
  const fieldComparison=(alliance:typeof playoff.alliances[number])=>{
    if(alliance.meanResidual===null)return null;
    const otherCount=fieldSampleSize-alliance.scoredMatchCount;
    if(otherCount<=0)return null;
    const otherMean=eligible.filter((item)=>item!==alliance).reduce((sum,item)=>sum+(item.meanResidual??0)*item.scoredMatchCount,0)/otherCount;
    return alliance.meanResidual-otherMean;
  };
  const signed=(value:number|null)=>value===null?"—":(value>0?"+":"")+fmt(value)+" pts";

  return <Panel title="Playoff alliance performance" description="Compare each alliance with the rest of the playoff field, alongside its performance against Statbotics predictions.">
    <div className="grid gap-3 sm:grid-cols-2">
      <QualityMetric label="Playoff field bias" value={signed(fieldMean)} detail={fieldSampleSize+" alliance scores · negative means predictions tended high"}/>
      <QualityMetric label="Residual spread (sample SD)" value={fieldSpread===null?"—":fmt(fieldSpread)+" pts"} detail="Sample standard deviation across playoff alliance scores"/>
    </div>
    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-sm font-semibold text-slate-900">Field-relative comparison</p>
      <p className="mt-1 text-xs leading-5 text-slate-600">The primary comparison is each alliance&apos;s mean residual against the match-count-weighted average residual of all other playoff alliances. Positive values indicate better-than-field results; negative values indicate worse-than-field results. The playoff field&apos;s overall bias is shown above so model-wide overprediction is not mistaken for alliance-specific underperformance.</p>
    </div>
    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full table-auto text-xs"><thead className="bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-3">Alliance</th><th className="px-3 py-3">Teams</th><th className="px-3 py-3">Record</th><th className="px-3 py-3">Vs. rest of field <span className="ml-1 text-[var(--fv-brand)]">· primary</span></th><th className="px-3 py-3">Mean residual</th><th className="px-3 py-3">95% CI for mean residual</th><th className="px-3 py-3">Sample residual SD</th><th className="px-3 py-3">Matches</th><th className="px-3 py-3">Prediction assessment</th></tr></thead><tbody>{playoff.alliances.map((alliance,index)=>{const prediction=predictionAssessment(alliance);const relative=fieldComparison(alliance);return <tr key={alliance.name??alliance.teamKeys.join("|")+index} className="border-t border-slate-100 align-middle"><th className="px-3 py-3 text-left font-semibold text-slate-900">{alliance.name??`Alliance ${index+1}`}</th><td className="px-3 py-3"><div className="flex flex-wrap gap-x-2 gap-y-1">{alliance.teamKeys.map((key)=><a key={key} href={`/team/${teamsByKey.get(key)?.teamNumber??formatTeamNumber(key)}`} className="whitespace-nowrap font-semibold tabular-nums text-[var(--fv-brand)] hover:underline">{teamsByKey.has(key)?teamsByKey.get(key)!.teamNumber:formatTeamNumber(key)}</a>)}</div></td><td className="px-3 py-3 tabular-nums">{alliance.wins}–{alliance.losses}–{alliance.ties}</td><td className={"px-3 py-3 text-base font-black tabular-nums "+(relative===null?"text-slate-500 dark:text-slate-400":relative>0?"text-emerald-700 dark:text-emerald-300":relative<0?"text-rose-700 dark:text-rose-300":"text-slate-700 dark:text-slate-200")}>{signed(relative)}</td><td className={"px-3 py-3 font-semibold tabular-nums "+(alliance.meanResidual===null?"text-slate-400":alliance.meanResidual>0?"text-emerald-700":alliance.meanResidual<0?"text-rose-700":"text-slate-700")}>{signed(alliance.meanResidual)}</td><td className="px-3 py-3 tabular-nums text-slate-600">{prediction.lower===null||prediction.upper===null?"—":fmt(prediction.lower)+" to "+fmt(prediction.upper)+" pts"}</td><td className="px-3 py-3 tabular-nums">{fmt(alliance.residualStandardDeviation)} pts</td><td className="px-3 py-3 tabular-nums">{alliance.scoredMatchCount}</td><td className="px-3 py-3"><span className={"inline-flex rounded-full px-2 py-1 text-[10px] font-bold "+prediction.tone}>{prediction.label}</span></td></tr>;})}</tbody></table></div>
    <p className="mt-3 text-xs leading-5 text-slate-500">“Vs. rest of field” is a descriptive difference from the match-count-weighted mean of the other alliances; it is not a significance test. A match-level paired comparison would be needed for a defensible confidence interval because the two alliance scores in a match are related. The 95% confidence interval estimates each alliance mean residual against zero and requires at least two scored matches; “Inconclusive” means the interval includes zero. Residual spread uses sample standard deviation (n−1). Official alliance names are used when supplied by TBA.</p>
  </Panel>;
}

function resolveTeamSegmentColors(teams:{primaryColor:string|null;secondaryColor:string|null}[]):string[] {
  // These bars and swatches render on white/slate-50 surfaces. Reject provider
  // colors that blend into either surface before checking team-to-team contrast.
  const fallback=["var(--fv-chart-secondary)","var(--fv-chart-tertiary)","var(--fv-chart-warning)"];
  const backgrounds=["var(--fv-neutral-inverse)","var(--fv-neutral-50)"];
  const distance=(left:string,right:string)=>{
    const a=[1,3,5].map((index)=>parseInt(left.slice(index,index+2),16));
    const b=[1,3,5].map((index)=>parseInt(right.slice(index,index+2),16));
    return Math.sqrt(a.reduce((sum,value,index)=>sum+(value-b[index])**2,0));
  };
  const luminance=(hex:string)=>{
    const channels=[1,3,5].map((index)=>parseInt(hex.slice(index,index+2),16)/255)
      .map((value)=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);
    return 0.2126*channels[0]+0.7152*channels[1]+0.0722*channels[2];
  };
  const contrastsWithSurface=(color:string)=>backgrounds.every((background)=>{
    const values=[luminance(color),luminance(background)].sort((a,b)=>b-a);
    return (values[0]+0.05)/(values[1]+0.05)>=3;
  });
  const valid=(color:string|null)=>color&&/^#[0-9a-f]{6}$/i.test(color)?color.toUpperCase():null;
  const used:string[]=[];
  const resolved=teams.map((team)=>{
    // Prefer the team's primary; try its secondary only when primary is
    // missing, low-contrast, or too similar to an already assigned segment.
    const candidate=[valid(team.primaryColor),valid(team.secondaryColor)].find((color):color is string=>
      color!==null&&contrastsWithSurface(color)&&used.every((existing)=>distance(color,existing)>=95));
    if(candidate)used.push(candidate);
    return candidate??null;
  });
  // A fixed, high-contrast palette is safer than rendering a provider color
  // that disappears against the alliance cell background.
  return resolved.some((color)=>color===null)?fallback:resolved as string[];
}

function TeamCurrentEventOutlook({analysis,records,teamNumber,eventKey,epaContributionPercent,epaContributionSamples,teamColors}:{analysis:TeamMatchAnalysis;records:EventAnalyticsResponse["matches"];teamNumber:number;eventKey:string;epaContributionPercent:number|null;epaContributionSamples:number;teamColors:EventAnalyticsResponse["teamColors"]}) {
  const currentMatches=analysis.matches.filter((match)=>match.event.key===eventKey&&match.compLevel==="qm");
  const ordered=[...currentMatches].sort((a,b)=>a.matchKey.localeCompare(b.matchKey,undefined,{numeric:true}));
  const scored=ordered.filter((match)=>match.actual!==null&&match.opponentActual!==null);
  const completed=scored.filter((match)=>match.won!==null);
  const eventRecord=scored.reduce((record,match)=>{
    if(match.won===true)record.wins++;
    else if(match.won===false)record.losses++;
    else {
      const source=records.find((item)=>item.match.key===match.matchKey)?.match;
      if(source?.winning_alliance===""&&match.actual===match.opponentActual)record.ties++;
    }
    return record;
  },{wins:0,losses:0,ties:0});
  const wins=completed.filter((match)=>match.won===true).sort((a,b)=>((b.actual??0)-(b.opponentActual??0))-((a.actual??0)-(a.opponentActual??0)));
  const biggestWin=wins[0]??null;
  const upsetLoss=completed.filter((match)=>match.won===false&&match.teamWinProbability!==null&&match.teamWinProbability>=0.65).sort((a,b)=>(b.teamWinProbability??0)-(a.teamWinProbability??0))[0]??null;
  const unexpectedWin=completed.filter((match)=>match.won===true&&match.teamWinProbability!==null&&match.teamWinProbability<=0.35).sort((a,b)=>(a.teamWinProbability??1)-(b.teamWinProbability??1))[0]??null;
  let streakCount=0;
  let streakResult:boolean|null=null;
  for (const match of [...scored].reverse()) {
    if (match.won===null) break;
    if (streakResult===null) streakResult=match.won;
    if (match.won!==streakResult) break;
    streakCount++;
  }
  const streakLabel=streakResult===null||streakCount===0?"No active streak":`${streakCount} ${streakResult?"win":"loss"}${streakCount===1?"":"s"}`;
  const schedule=records.flatMap((record)=>{
    const match=record.match;
    if(match.event_key!==eventKey||match.comp_level!=="qm")return [];
    const red=match.alliances.red.team_keys.map((key)=>key.replace(/^frc/i,""));
    const blue=match.alliances.blue.team_keys.map((key)=>key.replace(/^frc/i,""));
    const alliance: "red" | "blue" | null = red.includes(String(teamNumber))?"red":blue.includes(String(teamNumber))?"blue":null;
    if(!alliance)return [];
    const played=match.alliances.red.score>=0&&match.alliances.blue.score>=0;
    const stat=record.statbotics as unknown as {pred?:{red_score?:number|null;blue_score?:number|null;red_win_prob?:number|null}|null}|null;
    const probability=stat?.pred?.red_win_prob;
    const teamWinProbability=typeof probability==="number"?(alliance==="red"?probability:1-probability):null;
    const teamScore=alliance==="red"?match.alliances.red.score:match.alliances.blue.score;
    const opponentScore=alliance==="red"?match.alliances.blue.score:match.alliances.red.score;
    const predictedTeamScore=alliance==="red"?stat?.pred?.red_score??null:stat?.pred?.blue_score??null;
    const predictedOpponentScore=alliance==="red"?stat?.pred?.blue_score??null:stat?.pred?.red_score??null;
    const allianceTeams=(color:"red"|"blue")=>{
      const keys=match.alliances[color].team_keys;
      const values=keys.map((key)=>{
        const number=Number(key.replace(/^frc/i,""));
        const epa=record.statbotics?.pre_epas?.[String(number)]?.epa;
        return {teamNumber:number,epa:typeof epa==="number"&&Number.isFinite(epa)&&epa>=0?epa:null,primaryColor:teamColors?.[String(number)]?.primaryHex??null,secondaryColor:teamColors?.[String(number)]?.secondaryHex??null};
      });
      const total=values.every((item)=>item.epa!==null)?values.reduce((sum,item)=>sum+(item.epa??0),0):null;
      return values.map((item)=>({...item,share:total!==null&&total>0&&item.epa!==null?item.epa/total*100:null}));
    };
    return [{key:match.key,label:matchShortName(match),matchNumber:match.match_number,alliance,partners:alliance==="red"?red.filter((key)=>key!==String(teamNumber)):blue.filter((key)=>key!==String(teamNumber)),opponents:alliance==="red"?blue:red,redTeams:allianceTeams("red"),blueTeams:allianceTeams("blue"),played,teamScore:played?teamScore:null,opponentScore:played?opponentScore:null,predictedTeamScore,predictedOpponentScore,teamWinProbability}];
  }).sort((a,b)=>a.matchNumber-b.matchNumber);
  const unplayedCount=schedule.filter((match)=>!match.played).length;
  const teamAllianceClass=(alliance:"red"|"blue")=>alliance==="red"?"text-rose-700":"text-blue-700";
  const opponentAllianceClass=(alliance:"red"|"blue")=>alliance==="red"?"text-blue-700":"text-rose-700";
  const standout=(match:TeamMatchRow,label:string,tone:"win"|"loss"|"surprise",description:string)=>{
    const margin=(match.actual??0)-(match.opponentActual??0);
    const toneClass=tone==="win"?"border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30":tone==="loss"?"border-rose-200 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/30":"border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30";
    const allianceLabel=match.alliance==="red"?"Red alliance":"Blue alliance";
    return <article key={match.matchKey} className={`rounded-lg border p-3 ${toneClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] font-black uppercase tracking-wide">{label}</span><a className="text-xs font-semibold text-slate-600 hover:underline" href={`https://www.thebluealliance.com/match/${match.matchKey}`} target="_blank" rel="noreferrer">{match.matchLabel} ↗</a></div>
      <p className="mt-2 text-xs font-semibold text-slate-500">{allianceLabel} · {allianceTeamNumbers(teamNumber,match.partners).length} robots</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-sm"><p className={`font-bold ${teamAllianceClass(match.alliance === "red" ? "red" : "blue")}`}>{highlightedTeamNumbers(teamNumber,match.partners)}</p><p className={`mt-0.5 text-xs font-semibold ${opponentAllianceClass(match.alliance)}`}>vs {match.opponents.join(" · ")||"opponents"}</p></div>
        <p className="shrink-0 text-xl font-black tabular-nums"><span className={teamAllianceClass(match.alliance === "red" ? "red" : "blue")}>{fmt(match.actual,0)}</span><span className="px-1 text-slate-400">–</span><span className={opponentAllianceClass(match.alliance)}>{fmt(match.opponentActual,0)}</span></p>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">{description} <span className="font-semibold">Pre-match win probability: {match.teamWinProbability===null?"unavailable":(match.teamWinProbability*100).toFixed(0)+"%"}.</span></p>
      <p className={`mt-1 text-xs font-bold tabular-nums ${margin>0?"text-emerald-700":margin<0?"text-rose-700":"text-slate-500"}`}>{margin>0?"+":""}{fmt(margin,0)} alliance points</p>
    </article>;
  };
  const highlights=[
    biggestWin?standout(biggestWin,"Biggest win","win",`Won by ${fmt((biggestWin.actual??0)-(biggestWin.opponentActual??0),0)} points.`):null,
    upsetLoss?standout(upsetLoss,"Unexpected loss","loss",`The model favored this alliance despite the loss.`):unexpectedWin?standout(unexpectedWin,"Unexpected win","surprise",`The model expected this alliance to lose, but it won.`):null,
    upsetLoss&&unexpectedWin?standout(unexpectedWin,"Unexpected win","surprise","The model expected this alliance to lose, but it won."):null,
  ].filter((item):item is NonNullable<typeof item>=>item!==null);
  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-base font-bold text-slate-900">Current event match outlook</h3><p className="mt-1 text-xs text-slate-500">How the team has performed at this event, which results stand out, and what its remaining matchups look like.</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{streakResult===null?"No current streak":`${streakCount}-match ${streakResult?"win":"loss"} streak`}</span></div>
    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] font-semibold text-slate-500">Event record</p><p className="mt-1 text-xl font-black tabular-nums text-slate-900">{eventRecord.wins}–{eventRecord.losses}–{eventRecord.ties}</p><p className="text-[11px] text-slate-500">{scored.length} scored matches</p></div>
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] font-semibold text-slate-500">Recent form</p><p className="mt-1 text-xl font-black tabular-nums text-slate-900">{streakLabel}</p><p className="text-[11px] text-slate-500">Current consecutive result streak</p></div>
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] font-semibold text-slate-500">Unplayed matches</p><p className="mt-1 text-xl font-black tabular-nums text-slate-900">{unplayedCount}</p><p className="text-[11px] text-slate-500">Remaining qualification schedule</p></div>
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] font-semibold text-slate-500">% EPA contribution to matches</p><p className="mt-1 text-xl font-black tabular-nums text-slate-900">{epaContributionPercent===null?"—":epaContributionPercent.toFixed(1)+"%"}</p><p className="text-[11px] text-slate-500">Average across {epaContributionSamples} loaded qual + playoff alliance appearances</p></div>
    </div>
    <div className="mt-4 border-t border-slate-100 pt-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-slate-800">Standout matches at this event</h4><p className="text-xs text-slate-500">Largest win and strongest prediction upsets in this event&apos;s completed matches</p></div>
      {highlights.length?<div className="mt-3 grid gap-3 lg:grid-cols-2">{highlights}</div>:<p className="mt-2 text-sm text-slate-500">No completed match with a standout margin or strong prediction upset is available at this event yet.</p>}
    </div>
    <div className="mt-4 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="text-sm font-semibold text-slate-800">Qualification match schedule</h4><p className="text-xs text-slate-500">Completed results and remaining matchups, in match order</p></div>
      {schedule.length?<div className="mt-2 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[900px] table-fixed text-xs">
        <thead className="bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="w-[10%] px-2 py-2.5">Match</th><th className="w-[12%] px-2 py-2.5">Status</th><th className="w-[26%] px-2 py-2.5">Red alliance · teams / EPA</th><th className="w-[26%] px-2 py-2.5">Blue alliance · teams / EPA</th><th className="w-[16%] px-2 py-2.5">Score · team–opponents</th><th className="w-[10%] px-2 py-2.5">Win probability</th></tr></thead>
        <tbody>{schedule.map((match)=>{
          const result=match.played?(match.teamScore??0)>(match.opponentScore??0)?"Win":(match.teamScore??0)<(match.opponentScore??0)?"Loss":"Tie":null;
          const allianceClass=teamAllianceClass(match.alliance);
          return <tr key={match.key} className="border-t border-slate-100 align-middle">
            <th className="whitespace-nowrap px-3 py-2.5 text-left"><a className="font-semibold text-slate-800 hover:underline" href={`https://www.thebluealliance.com/match/${match.key}`} target="_blank" rel="noreferrer">{match.label} ↗</a></th>
            <td className="whitespace-nowrap px-3 py-2.5">{match.played?<span className="font-semibold text-slate-700">Played · <span className={result==="Win"?"text-emerald-700":result==="Loss"?"text-rose-700":"text-slate-600"}>{result}</span></span>:<span className="rounded-full bg-amber-100 px-2 py-1 font-bold text-amber-900">Unplayed</span>}</td>
            {([["red",match.redTeams],["blue",match.blueTeams]] as const).map(([color,teams])=>{
              const segmentColors=resolveTeamSegmentColors(teams);
              const total=teams.every((item)=>item.epa!==null)?teams.reduce((sum,item)=>sum+(item.epa??0),0):null;
              const allianceTone=color==="red"?"text-rose-700":"text-blue-700";
              return <td key={color} className="w-[26%] px-2 py-2.5 align-top">
                {total!==null&&total>0&&teams.every((item)=>item.share!==null)?<>
                  <div className="mb-2 flex flex-nowrap items-center justify-between gap-x-1 text-sm leading-5 tabular-nums">
                    {teams.map((item,index)=><div key={item.teamNumber} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
                      <Link href={`/team/${item.teamNumber}`} className={`inline-flex items-center gap-1 text-sm font-bold hover:underline ${allianceTone} ${item.teamNumber === teamNumber ? "underline decoration-2 underline-offset-2" : ""}`}><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{backgroundColor:segmentColors[index]}}/><span>{item.teamNumber}</span></Link>
                    </div>)}
                  </div>
                  <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" aria-label={`${color} alliance total EPA ${fmt(total)}`}>
                    {teams.map((item,index)=><div key={item.teamNumber} title={`Team ${item.teamNumber}: ${fmt(item.epa)} EPA · ${fmt(item.share)}% of alliance EPA`} style={{width:`${item.share}%`,backgroundColor:segmentColors[index]}} className="h-full min-w-0 border-r border-white/50 last:border-r-0"/>)}
                  </div>
                  <p className="mt-1.5 text-[10px] font-semibold tabular-nums text-slate-500">Alliance EPA {fmt(total)}</p>
                                </>:<>
                  <div className={`flex flex-wrap gap-x-2 gap-y-1 font-bold tabular-nums ${allianceTone}`}>{teams.map((item)=><Link key={item.teamNumber} href={`/team/${item.teamNumber}`} className={`hover:underline ${item.teamNumber === teamNumber ? "underline decoration-2 underline-offset-2" : ""}`}>{item.teamNumber}</Link>)}</div>
                  <p className="mt-2 text-[10px] text-slate-400">Pre-match team EPA unavailable for this alliance.</p>
                </>}
              </td>;
            })}
            <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{match.played?<div className="space-y-1"><div><span className="mr-1 text-[9px] uppercase tracking-wide text-slate-400">Actual</span><span className={allianceClass}>{fmt(match.teamScore,0)}</span><span className="px-1 text-slate-400">–</span><span className="text-slate-600">{fmt(match.opponentScore,0)}</span></div>{match.predictedTeamScore!==null&&match.predictedOpponentScore!==null?<div><span className="mr-1 text-[9px] uppercase tracking-wide text-slate-400">Pred.</span><span className="text-slate-500">{fmt(match.predictedTeamScore,0)}–{fmt(match.predictedOpponentScore,0)}</span></div>:null}</div>:match.predictedTeamScore!==null&&match.predictedOpponentScore!==null?<div><span className="mr-1 text-[9px] uppercase tracking-wide text-slate-400">Pred.</span><span className="text-slate-600">{fmt(match.predictedTeamScore,0)}–{fmt(match.predictedOpponentScore,0)}</span></div>:<span className="text-slate-400">No prediction available</span>}</td>
            <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{match.teamWinProbability===null?"—":(match.teamWinProbability*100).toFixed(0)+"%"}</td>
          </tr>;
        })}</tbody>
      </table></div>:<p className="mt-2 text-sm text-slate-500">No qualification matches for this team are available in the event schedule.</p>}
      <p className="mt-2 text-[10px] leading-5 text-slate-500">Scores are shown from this team&apos;s alliance perspective. Played matches show actual scores and, when available, the pre-match Statbotics projection in parentheses. Unplayed matches stay in the same schedule and show a projection when one is published. Win probability is the model&apos;s pre-match estimate for this team&apos;s alliance, not an observed performance metric.</p>
    </div>

  </section>;
}

function TeamSnapshot({teams,selectedTeam,onSelect,team,insight,data}:{teams:TeamAnalyticsRow[];selectedTeam:string;onSelect:(value:string)=>void;team:TeamAnalyticsRow|undefined;insight:TeamInsight|null;data:EventAnalyticsResponse}) {
  const [selectorOpen,setSelectorOpen]=useState(false);
  const [teamSearch,setTeamSearch]=useState("");
  const selectorRef=useRef<HTMLDivElement>(null);
  const selectedOption=teams.find((item)=>String(item.teamNumber)===selectedTeam);
  const filteredTeams=teams.filter((item)=>(String(item.teamNumber)+" "+item.name).toLowerCase().includes(teamSearch.trim().toLowerCase()));
  useEffect(()=>{
    if(!selectorOpen)return;
    const closeOnOutsidePointer=(event:PointerEvent)=>{if(event.target instanceof Node&&!selectorRef.current?.contains(event.target))setSelectorOpen(false);};
    document.addEventListener("pointerdown",closeOnOutsidePointer);
    return ()=>document.removeEventListener("pointerdown",closeOnOutsidePointer);
  },[selectorOpen]);

  const comparison=insight?.seasonComparison??null;
  const currentComponents=[
    {key:"auto",label:"Auto",value:comparison?.components.auto?.current??team?.autoEpa??null},
    {key:"teleop",label:"Teleop",value:comparison?.components.teleop?.current??team?.teleopEpa??null},
    {key:"endgame",label:"Endgame",value:comparison?.components.endgame?.current??team?.endgameEpa??null},
  ];
  const priorComponents=[
    {key:"auto",label:"Auto",value:comparison?.components.auto?.prior??null},
    {key:"teleop",label:"Teleop",value:comparison?.components.teleop?.prior??null},
    {key:"endgame",label:"Endgame",value:comparison?.components.endgame?.prior??null},
  ];
  const componentChanges=[
    {key:"auto",label:"Auto",value:comparison?.components.auto?.change??null},
    {key:"teleop",label:"Teleop",value:comparison?.components.teleop?.change??null},
    {key:"endgame",label:"Endgame",value:comparison?.components.endgame?.change??null},
  ];
  const currentTotal=currentComponents.reduce((sum,item)=>sum+Math.max(0,item.value??0),0);
  const playoffAlliance=data.playoffAnalysis?.alliances.find((alliance)=>alliance.teamKeys.includes(team?.teamKey??""));
  const metric=(value:number|null|undefined)=>value===null||value===undefined?"—":fmt(value);
  const componentList=(items:typeof currentComponents)=> <div className="mt-2 grid grid-cols-3 gap-2">{items.map((item)=><div key={item.key} className="min-w-0"><p className="text-[10px] font-semibold uppercase text-slate-500">{item.label}</p><p className="mt-0.5 text-sm font-bold tabular-nums text-slate-800 dark:text-slate-100">{metric(item.value)}</p></div>)}</div>;

  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-950 sm:p-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-wide text-[var(--fv-brand)]">Team investigation</p><h2 className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-100">Team overview</h2></div>
      <div ref={selectorRef} className={"relative w-full max-w-sm text-xs font-semibold text-slate-600 dark:text-slate-300 "+(selectorOpen?"z-[60]":"")}>
        <label className="block">Select team</label>
        <button type="button" aria-haspopup="listbox" aria-expanded={selectorOpen} onClick={()=>{setSelectorOpen((open)=>!open);setTeamSearch("");}} className="mt-1 flex w-full items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm font-normal text-slate-800 shadow-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--fv-brand)] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800">
          <span className="min-w-0 truncate">{selectedOption?<><span className="underline decoration-2 underline-offset-2">{selectedOption.teamNumber}</span>{" · "+selectedOption.name}</>:"Choose a team…"}</span><span aria-hidden="true" className="shrink-0 text-slate-400">{selectorOpen?"▴":"▾"}</span>
        </button>
        {selectorOpen?<div className="absolute right-0 top-full z-[70] mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="border-b border-slate-100 p-2 dark:border-slate-700"><input autoFocus value={teamSearch} onChange={(event)=>setTeamSearch(event.target.value)} placeholder="Search teams…" aria-label="Search teams" className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-900 outline-none placeholder:text-slate-400 focus:border-[var(--fv-brand)] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"/></div>
          <div role="listbox" aria-label="Teams" className="max-h-64 overflow-y-auto overscroll-contain p-1">
            {filteredTeams.length?filteredTeams.map((item)=><button key={item.teamKey} type="button" role="option" aria-selected={selectedTeam===String(item.teamNumber)} onClick={()=>{onSelect(String(item.teamNumber));setSelectorOpen(false);setTeamSearch("");}} className={"block w-full rounded-md px-3 py-2 text-left text-sm font-normal "+(selectedTeam===String(item.teamNumber)?"bg-[var(--fv-brand-soft)] text-[var(--fv-brand-strong)] dark:bg-[var(--fv-brand-soft)] dark:text-[var(--fv-chart-purple-text)]":"text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800")}><span className={`font-semibold tabular-nums ${selectedTeam===String(item.teamNumber)?"underline decoration-2 underline-offset-2":""}`}>{item.teamNumber}</span><span className="text-slate-500"> · {item.name}</span></button>):<p className="px-3 py-4 text-center text-sm font-normal text-slate-500">No teams match that search.</p>}
          </div>
        </div>:null}
      </div>
    </div>
    {!selectedTeam?<p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">Choose a team to see its event standing, season development, comparable-alliance context, and matches worth reviewing.</p>:!team||!insight?<p className="mt-4 text-sm text-slate-500">The team overview is still being assembled from the available event data.</p>:<>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="min-w-0 flex-1"><h3 className="text-lg font-black text-slate-950 dark:text-slate-50"><span className="underline decoration-2 underline-offset-2">{team.teamNumber}</span> · {team.name}</h3><a href={"https://www.thebluealliance.com/team/"+team.teamNumber} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-[var(--fv-brand)] hover:underline">Team history on TBA ↗</a></div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <div><p className="text-[10px] font-semibold uppercase text-slate-500">Qual Rank</p><p className="font-bold tabular-nums text-slate-900 dark:text-slate-100">{insight.metrics.rank===null?"—":"#"+insight.metrics.rank}</p></div>
          <div><p className="text-[10px] font-semibold uppercase text-slate-500">Qual Record</p><p className="font-bold tabular-nums text-slate-900 dark:text-slate-100">{insight.metrics.wins===null||insight.metrics.losses===null||insight.metrics.ties===null?"—":insight.metrics.wins+"–"+insight.metrics.losses+"–"+insight.metrics.ties}</p></div>
          <div><p className="text-[10px] font-semibold uppercase text-slate-500">Playoff Alliance</p><p className="font-bold text-slate-900 dark:text-slate-100">{playoffAlliance?.name??"—"}</p></div>
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[0.85fr_1.15fr]">
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Traditional team ratings</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {([{label:"OPR",value:team.opr},{label:"DPR",value:team.dpr},{label:"CCWM",value:team.ccwm}] as const).map((item)=><div key={item.label}><p className="text-[10px] font-semibold text-slate-500">{item.label}</p><p className="text-base font-black tabular-nums text-slate-900 dark:text-slate-100">{metric(item.value)}</p></div>)}
          </div>
          <p className="mt-2 text-[10px] leading-4 text-slate-500">Separate statistical estimates; not directly comparable measurements.</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Current-event comparable alliances</p>
          <p className="mt-2 text-sm leading-5 text-slate-700 dark:text-slate-200">{insight.peerPerformance.interpretation==="insufficient-sample"?"Not enough qualification results to compare this team's alliances with the event field.":<>Team alliances averaged <strong className="tabular-nums">{metric(insight.peerPerformance.teamMeanResidual)} pts</strong> residual versus <strong className="tabular-nums">{metric(insight.peerPerformance.peerMeanResidual)} pts</strong> for {insight.peerPerformance.peerAllianceCount} other strength-matched alliances. Difference: <strong className="tabular-nums">{insight.peerPerformance.difference===null?"—":(insight.peerPerformance.difference>0?"+":"")+fmt(insight.peerPerformance.difference)+" pts"}</strong> across {insight.peerPerformance.teamMatches} team matches.</>}</p>
          <p className="mt-1 text-[10px] leading-4 text-slate-500">Qualification alliances matched within ±20% of combined pre-match EPA; alliance-level results cannot isolate an individual robot.</p>
        </div>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Last Event</p>
          <p className="mt-1 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{comparison?.priorEvent.name??"Prior event unavailable"}</p>
          <p className="mt-2 text-xl font-black tabular-nums text-slate-900 dark:text-slate-100">{comparison?fmt(comparison.priorEPA)+" EPA":"—"}</p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-700 dark:text-slate-200">{comparison?ordinal(comparison.priorEpaRank)+" of "+comparison.priorEpaComparisonSize:"—"}</p>
          {componentList(priorComponents)}
        </div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">EPA Change</p>
          <p className={"mt-1 text-2xl font-black tabular-nums "+(comparison===null?"text-slate-400":comparison.change>=0?"text-emerald-700 dark:text-emerald-400":"text-rose-700 dark:text-rose-400")}>{comparison?(comparison.change>0?"+":"")+fmt(comparison.change)+" EPA":"—"}</p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-700 dark:text-slate-200">{comparison?ordinal(comparison.comparisonRank)+" of "+comparison.comparisonSize:"—"}</p>
          <div className="mt-2 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2 dark:border-slate-700">{componentChanges.map((item)=><div key={item.key} className="min-w-0"><p className="text-[10px] font-semibold uppercase text-slate-500">{item.label}</p><p className={"mt-0.5 text-sm font-bold tabular-nums "+(item.value===null?"text-slate-400":item.value>0?"text-emerald-700 dark:text-emerald-400":item.value<0?"text-rose-700 dark:text-rose-400":"text-slate-700 dark:text-slate-200")}>{item.value===null?"—":(item.value>0?"+":"")+fmt(item.value)}</p></div>)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Current Event</p>
          <p className="mt-1 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{data.event.name}</p>
          <p className="mt-2 text-xl font-black tabular-nums text-slate-900 dark:text-slate-100">{metric(comparison?.currentEPA??team.epa)} EPA</p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-700 dark:text-slate-200">{comparison?ordinal(comparison.currentEpaRank)+" of "+comparison.currentEpaComparisonSize:"—"}</p>
          {componentList(currentComponents)}
        </div>
      </div>

      <div className="mt-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Current-event component EPA breakdown</p><p className="text-[10px] text-slate-500">Model estimates · not measured scoring</p></div>
        <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-label="Current event EPA component proportions">
          {currentComponents.map((item,index)=><span key={item.key} className={index===0?"bg-[var(--fv-chart-auto)]":index===1?"bg-[var(--fv-chart-teleop)]":"bg-[var(--fv-chart-endgame)]"} style={{width:currentTotal>0&&item.value!==null?Math.max(0,item.value??0)/currentTotal*100+"%":"0%"}} title={item.label+": "+metric(item.value)}/>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">{currentComponents.map((item,index)=><span key={item.key} className="inline-flex items-center gap-1.5"><span className={"h-2 w-2 rounded-sm "+(index===0?"bg-[var(--fv-chart-auto)]":index===1?"bg-[var(--fv-chart-teleop)]":"bg-[var(--fv-chart-endgame)]")}/>{item.label} {metric(item.value)}</span>)}</div>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-slate-500">Each team is compared with its own most recent prior official event. EPA and component changes are model estimate updates, not measured scoring changes. Traditional ratings, comparable-alliance results, and EPA describe different aspects of performance.</p>
    </>}
  </section>;
}


type TeamAnalysisTab = "qualification" | "playoffs" | "season" | "review";

function toLegacyTeamMatchAnalysis(analysis: CanonicalTeamAnalysisResponse): TeamMatchAnalysis {
  const events = analysis.events;
  const matches: TeamMatchRow[] = events.flatMap(({ event, analytics }) =>
    (analytics?.match_evidence ?? []).map((match) => ({
      matchKey: match.match_key,
      matchLabel: match.match_label,
      compLevel: match.competition_level,
      event: { key: event.key, name: event.name, shortName: event.shortName, startDate: event.startDate },
      partners: (match.partner_team_numbers ?? []).map(String),
      opponents: (match.opponent_team_numbers ?? []).map(String),
      alliance: match.alliance,
      predicted: match.predicted_score,
      actual: match.actual_score,
      residual: match.score_residual,
      opponentPredicted: match.opponent_predicted_score,
      opponentActual: match.opponent_actual_score,
      opponentResidual: match.opponent_score_residual,
      alliancePreEPATotal: match.alliance_pre_epa_total,
      opponentPreEPATotal: match.opponent_pre_epa_total,
      alliancePreComponents: match.alliance_pre_components ?? {},
      actualComponents: match.actual_components ?? {},
      redWinProbability: match.alliance === "red" ? match.win_probability : match.win_probability === null ? null : 1 - match.win_probability,
      teamWinProbability: match.win_probability,
      rpOutcomes: [],
      won: match.won,
      preEPA: match.pre_match_epa,
      postEPA: match.post_match_epa,
      deltaEPA: match.epa_change,
      preComponents: match.pre_match_components ?? {},
      postComponents: match.post_match_components ?? {},
      allianceDeltaSpread: match.alliance_delta_spread,
      sharedAllianceUpdate: match.shared_alliance_update,
      statboticsAvailable: match.predicted_score !== null,
    })),
  );
  const phaseSummaries = analysis.phaseSummaries.map((item) => ({
    ...item,
    rp: [],
  }));
  const eventSummaries = events.map(({ event, analytics }) => {
    const performance = analytics?.performance;
    const rows = (analytics?.match_evidence ?? []);
    const scored = rows.filter((match) => match.score_residual !== null);
    const wins = rows.filter((match) => match.won === true).length;
    const losses = rows.filter((match) => match.won === false).length;
    return {
      event: { key: event.key, name: event.name, shortName: event.shortName ?? undefined, startDate: event.startDate },
      matches: performance?.completed_matches ?? rows.length,
      wins: performance?.wins ?? wins,
      losses: performance?.losses ?? losses,
      ties: performance?.ties ?? Math.max(0, rows.length - wins - losses),
      winRate: wins + losses ? wins / (wins + losses) : null,
      meanResidual: scored.length ? scored.reduce((sum, match) => sum + (match.score_residual ?? 0), 0) / scored.length : null,
      meanAbsoluteError: scored.length ? scored.reduce((sum, match) => sum + Math.abs(match.score_residual ?? 0), 0) / scored.length : null,
      rootMeanSquareError: scored.length ? Math.sqrt(scored.reduce((sum, match) => sum + (match.score_residual ?? 0) ** 2, 0) / scored.length) : null,
      meanMatchEPAChange: performance?.epa_change ?? null,
      epaStart: performance?.epa_start ?? null,
      epaEnd: performance?.epa_end ?? null,
    };
  });
  const anomalies = analysis.anomalies.map((match) => ({
    matchKey: match.match_key,
    matchLabel: match.match_label,
    event: { key: match.event.key, name: match.event.name, startDate: match.event.startDate },
    compLevel: match.competition_level,
    partners: match.partner_team_numbers.map(String),
    opponents: match.opponent_team_numbers.map(String),
    alliance: match.alliance,
    residual: match.score_residual,
    opponentResidual: match.opponent_score_residual,
    teamWinProbability: match.win_probability,
    won: match.won,
    kinds: match.kinds,
    reasons: match.reasons,
    highConfidenceMiss: match.highConfidenceMiss,
  }));
  return {
    team: analysis.team,
    year: analysis.year,
    eventCount: analysis.eventCount,
    matchCount: analysis.matchCount,
    anomalySummary: analysis.anomalySummary,
    anomalies,
    summary: { ...analysis.summary, rp: [] },
    eventSummaries,
    phaseSummaries,
    eliminationShift: analysis.eliminationShift,
    residualPattern: analysis.residualPattern,
    matches,
    collection: {
      state: analysis.collection.state,
      statboticsMatches: matches.filter((match) => match.statboticsAvailable).length,
      totalMatches: analysis.matchesSeen,
      updatedAt: analysis.collection.updatedAt,
    },
  };
}

function CanonicalTeamAnalysisPanel({ analysis, name, eventKey, records, team, data }: {
  analysis: CanonicalTeamAnalysisResponse;
  name: string;
  eventKey: string;
  records: EventAnalyticsResponse["matches"];
  team: TeamAnalyticsRow | undefined;
  data: EventAnalyticsResponse;
}) {
  const [activeTab, setActiveTab] = useState<TeamAnalysisTab>("qualification");
  const tabs: { id: TeamAnalysisTab; label: string }[] = [
    { id: "qualification", label: "Qualification Analysis" },
    { id: "playoffs", label: "Playoff Analysis" },
    { id: "season", label: "Season Analysis" },
    { id: "review", label: "Team Match Review" },
  ];
  const current = analysis.events.find((item) => item.event.key === eventKey) ?? null;
  const currentAnalytics = current?.analytics ?? null;
  const legacyAnalysis = useMemo(() => toLegacyTeamMatchAnalysis(analysis), [analysis]);
  const allReviewMatches = analysis.events.flatMap(({ event, analytics }) =>
    (analytics?.match_evidence ?? []).map((match) => ({ ...match, event })),
  );
  const qualificationMatches = allReviewMatches.filter((match) => match.event.key === eventKey && match.competition_level.toLowerCase() === "qm");
  const playoffMatches = allReviewMatches.filter((match) => match.event.key === eventKey && ["ef", "qf", "sf", "f"].includes(match.competition_level.toLowerCase()));
  const signed = (value: number | null | undefined) =>
    value == null || !Number.isFinite(value) ? "—" : `${value > 0 ? "+" : ""}${fmt(value)}`;
  const average = (values: Array<number | null>) => {
    const valid = values.filter((value): value is number => value !== null && Number.isFinite(value));
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  };
  const qualificationResiduals = qualificationMatches.flatMap((match) => match.score_residual === null ? [] : [match.score_residual]);
  const qualificationMeanResidual = average(qualificationResiduals);
  const qualificationMae = average(qualificationResiduals.map(Math.abs));
  const qualificationRmse = qualificationResiduals.length ? Math.sqrt(average(qualificationResiduals.map((value) => value * value)) ?? 0) : null;
  const matchTable = (matches: typeof allReviewMatches) => matches.length ? (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-left text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="py-2">Event / match</th><th>Alliance</th><th>Partners</th><th>Actual / predicted</th><th>Residual</th><th>EPA change</th></tr></thead>
        <tbody>{matches.map((match) => <tr key={match.event.key + match.match_key} className="border-t border-slate-100 dark:border-slate-800">
          <td className="py-2"><a href={`https://www.thebluealliance.com/match/${match.match_key}`} target="_blank" rel="noreferrer" className="font-semibold text-[var(--fv-brand)] hover:underline">{match.event.shortName || match.event.name} · {match.match_label}</a></td>
          <td className="capitalize">{match.alliance}</td>
          <td className="tabular-nums">{match.partner_team_numbers.join(" · ") || "—"}</td>
          <td className="tabular-nums">{match.actual_score ?? "—"} / {match.predicted_score ?? "—"}</td>
          <td className="tabular-nums">{signed(match.score_residual)}</td>
          <td className="tabular-nums">{signed(match.epa_change)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  ) : <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">No published match-review evidence is available for this section yet. Matches without review evidence are not treated as zero or as missing performance.</p>;
  const findingsList = (events: typeof analysis.events) => {
    const findings = events.flatMap(({ event, analytics }) =>
      (analytics?.findings ?? []).map((finding) => ({ event, finding })),
    );
    return findings.length ? <div className="space-y-2">{findings.map(({ event, finding }) => (
      <article key={event.key + finding.finding_key} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{finding.title}</p><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold uppercase text-slate-600">{finding.severity}</span></div>
        <p className="mt-1 text-xs font-medium text-slate-500">{event.name} · {finding.scope} · {finding.category}</p>
        <p className="mt-2 text-sm leading-5 text-slate-700 dark:text-slate-300">{finding.summary}</p>
        {finding.evidence.length ? <ul className="mt-2 grid gap-1 text-xs text-slate-600 sm:grid-cols-2">{finding.evidence.map((evidence) => <li key={evidence.evidence_key} className="rounded bg-slate-50 px-2 py-1.5 dark:bg-slate-900">{evidence.label}: <strong className="tabular-nums">{evidence.value == null ? "—" : `${fmt(evidence.value)} ${evidence.unit}`}</strong>{evidence.sample_size == null ? "" : ` · n=${evidence.sample_size}`}</li>)}</ul> : null}
        <p className="mt-2 text-xs text-slate-500">Suggested review: {finding.suggested_action}</p>
        {finding.limitations.length ? <p className="mt-1 text-[11px] leading-4 text-slate-400">{finding.limitations.join(" ")}</p> : null}
      </article>
    ))}</div> : <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">No review findings have been published for this selection.</p>;
  };
  const performance = currentAnalytics?.performance;
  const peer = currentAnalytics?.peer_performance;

  return <>
    <TeamAnalysisTabs analysis={legacyAnalysis} records={records} eventKey={eventKey} name={name} team={team} data={data} />
    <details className="rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200">Additional canonical season diagnostics</summary>
      <section className="overflow-hidden border-t border-slate-200 dark:border-slate-700">
    <div className="border-b border-slate-200 px-4 pt-4 dark:border-slate-700 sm:px-5">
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Canonical season diagnostics</h3>
      <p className="mt-1 text-xs text-slate-500">Extended event-balanced residual, elimination-shift, and anomaly evidence from canonical analytics.</p>
      <div role="tablist" aria-label="Team analysis sections" className="no-scrollbar mt-3 -mb-px flex gap-1 overflow-x-auto">
        {tabs.map((tab) => <button key={tab.id} type="button" role="tab" id={`team-analysis-tab-${tab.id}`} aria-controls={`team-analysis-panel-${tab.id}`} aria-selected={activeTab === tab.id} onClick={() => setActiveTab(tab.id)} className={"shrink-0 border-b-2 px-3 py-3 text-sm font-semibold transition-colors " + (activeTab === tab.id ? "border-[var(--fv-brand)] text-[var(--fv-brand-strong)] dark:text-[var(--fv-brand)]" : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200")}>{tab.label}</button>)}
      </div>
    </div>
    <div role="tabpanel" id={`team-analysis-panel-${activeTab}`} aria-labelledby={`team-analysis-tab-${activeTab}`} className="space-y-4 p-4 sm:p-5">
      {!currentAnalytics ? <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">The current event has not published canonical team analytics yet. Season history remains available below where prior event publications exist.</p> : null}
      {activeTab === "qualification" ? <>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-base font-bold text-slate-900 dark:text-slate-100">{name} · Qualification outlook</h4><p className="text-xs text-slate-500">{qualificationMatches.length} qualification matches with published review evidence</p></div><span className="rounded-full border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-500">{current?.status === "ready" ? "Analysis ready" : "Awaiting analysis"}</span></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Qual rank" value={performance?.rank == null ? "—" : `#${performance.rank}`} detail="Official event ranking" />
          <Metric label="Qual record" value={performance ? `${performance.wins ?? "—"}–${performance.losses ?? "—"}–${performance.ties ?? "—"}` : "—"} detail="Published match results" />
          <Metric label="EPA" value={fmt(performance?.epa)} detail="Current event estimate" />
          <Metric label="Matches completed" value={performance ? `${performance.completed_matches}/${performance.matches_seen}` : "—"} detail="Completed / observed" />
        </div>
        {peer ? <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Comparable-alliance context</p><p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{peer.interpretation === "insufficient-sample" ? "Not enough qualification results to compare this team's alliances with the event field." : `Team alliance mean residual: ${signed(peer.team_mean_residual)} pts · peer mean: ${signed(peer.peer_mean_residual)} pts · difference: ${signed(peer.difference)} pts.`}</p><p className="mt-1 text-[11px] text-slate-500">{peer.team_match_count} team matches · {peer.peer_alliance_count} comparison alliances. Alliance results cannot isolate an individual robot.</p></div> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <Metric label="Mean residual" value={signed(qualificationMeanResidual)} detail={`${qualificationResiduals.length} predicted alliance scores at this event`} />
          <Metric label="Prediction MAE" value={fmt(qualificationMae)} detail="Mean absolute score error" />
          <Metric label="Prediction RMSE" value={fmt(qualificationRmse)} detail="Penalizes larger misses" />
        </div>
        <p className="text-xs leading-5 text-slate-500">Residual metrics use only completed alliance scores with a usable prediction. Match counts and prediction sample counts are reported separately.</p>
        <div><h5 className="mb-2 text-sm font-bold text-slate-900 dark:text-slate-100">Qualification match evidence</h5>{matchTable(qualificationMatches.filter((match) => match.actual_score !== null && match.opponent_actual_score !== null))}</div>
      </> : null}
      {activeTab === "playoffs" ? <>
        <div className="grid gap-3 sm:grid-cols-3"><Metric label="Elimination matches reviewed" value={String(playoffMatches.filter((match) => match.actual_score !== null && match.opponent_actual_score !== null).length)} detail="Completed elimination matches" /><Metric label="Mean score residual" value={signed(average(playoffMatches.map((match) => match.score_residual)))} detail="Actual minus predicted alliance score" /><Metric label="Mean EPA change" value={signed(average(playoffMatches.map((match) => match.epa_change)))} detail="Model estimate change" /></div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-sm font-bold text-slate-900 dark:text-slate-100">Qualification-to-elimination shift</h5><span className="text-xs font-semibold text-slate-500">{analysis.eliminationShift.interpretation.replaceAll("-", " ")}</span></div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3"><Metric label="Mean event shift" value={signed(analysis.eliminationShift.meanShift)} detail="Elimination mean residual − qualification mean residual" /><Metric label="Median event shift" value={signed(analysis.eliminationShift.medianShift)} detail={`${analysis.eliminationShift.eligibleEventCount} eligible events`} /><Metric label="One-sided sign test" value={fmt(analysis.eliminationShift.signTestPValue, 3)} detail={`${analysis.eliminationShift.negativeEventCount} negative / ${analysis.eliminationShift.directionalEventCount} directional`} /></div>
          <p className="mt-2 text-xs leading-5 text-slate-500">Each event contributes one shift. Eligibility requires at least {analysis.eliminationShift.minimumQualificationMatchesPerEvent} scored qualification matches and {analysis.eliminationShift.minimumEliminationMatchesPerEvent} scored elimination matches with predictions. This exploratory alliance-level association is not proof of individual robot underperformance or choking.</p>
          {analysis.eliminationShift.events.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="text-slate-500"><tr><th className="py-2">Event</th><th>Qual n</th><th>Elim n</th><th>Qual residual</th><th>Elim residual</th><th>Shift</th></tr></thead><tbody>{analysis.eliminationShift.events.map((item) => <tr key={item.event.key} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2">{item.event.shortName || item.event.name}</td><td>{item.qualificationMatches}</td><td>{item.eliminationMatches}</td><td>{signed(item.qualificationMeanResidual)}</td><td>{signed(item.eliminationMeanResidual)}</td><td className="font-semibold">{signed(item.shift)}</td></tr>)}</tbody></table></div> : <p className="mt-2 text-xs text-slate-500">No event meets the minimum sample requirements yet.</p>}
        </div>
        <p className="text-xs leading-5 text-slate-500">Phase summaries are pooled from eligible match observations; residual sample sizes are distinct from completed-match counts. Alliance-level results do not isolate individual robot performance.</p>
        <div><h5 className="mb-2 text-sm font-bold text-slate-900 dark:text-slate-100">Elimination match evidence</h5>{matchTable(playoffMatches.filter((match) => match.actual_score !== null && match.opponent_actual_score !== null))}</div>
        <div><h5 className="mb-2 text-sm font-bold text-slate-900 dark:text-slate-100">Playoff review findings</h5>{findingsList(current ? [current] : [])}</div>
      </> : null}
      {activeTab === "season" ? <>
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="text-base font-bold text-slate-900 dark:text-slate-100">{name} · Season analysis</h4><p className="text-xs text-slate-500">{analysis.analyzedEventCount} of {analysis.eventCount} events analyzed · {analysis.matchCount} completed matches with published team analytics</p></div><span className="rounded-full border border-slate-200 px-2.5 py-1 text-xs font-semibold capitalize text-slate-500">{analysis.collection.state}</span></div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <h5 className="text-sm font-bold text-slate-900 dark:text-slate-100">Season performance by match phase</h5>
          <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="text-slate-500"><tr><th className="py-2">Phase</th><th>Matches</th><th>Prediction n</th><th>Record</th><th>Mean residual</th><th>MAE</th><th>RMSE</th><th>Mean EPA Δ</th></tr></thead><tbody>{[{phase:"Overall",...analysis.summary},...analysis.phaseSummaries].map((item) => <tr key={item.phase} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2 font-semibold uppercase">{item.phase}</td><td>{item.matches}</td><td>{item.predictionSamples}</td><td>{item.wins}–{item.losses}–{item.ties}</td><td>{signed(item.meanResidual)}</td><td>{fmt(item.meanAbsoluteError)}</td><td>{fmt(item.rootMeanSquareError)}</td><td>{signed(item.meanMatchEPAChange)}</td></tr>)}</tbody></table></div>
          <p className="mt-2 text-xs text-slate-500">Residual metrics use only matches with usable predictions. Prediction sample counts are separate from completed match counts.</p>
        </div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-sm font-bold text-slate-900 dark:text-slate-100">Residual pattern vs. opposing alliances</h5><span className="text-xs font-semibold capitalize text-slate-500">{analysis.residualPattern.interpretation.replaceAll("-", " ")}</span></div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3"><Metric label="Mean team-minus-opponent residual" value={signed(analysis.residualPattern.meanTeamResidual)} detail="Equal-weighted event differences" /><Metric label="Negative event comparisons" value={`${analysis.residualPattern.negativeEventCount}/${analysis.residualPattern.eligibleEventCount}`} detail="Team mean below opponent baseline" /><Metric label="Sign-test p-value" value={fmt(analysis.residualPattern.signTestPValue, 3)} detail="One-sided exact test for recurring negative pattern" /></div>
          <p className="mt-2 text-xs leading-5 text-slate-500">Each event is compared with the opposing alliances encountered by the team at that event. Events with no usable team or opponent residual samples are excluded, not treated as zero.</p>
          {analysis.residualPattern.events.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="text-slate-500"><tr><th className="py-2">Event</th><th>Team residual</th><th>Opponent baseline</th><th>Baseline SD</th><th>Below / above 1 SD</th></tr></thead><tbody>{analysis.residualPattern.events.map((item) => <tr key={item.event.key} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2">{item.event.shortName || item.event.name}</td><td>{signed(item.teamMeanResidual)}</td><td>{signed(item.baselineMeanResidual)}</td><td>{fmt(item.baselineStandardDeviation)}</td><td>{item.belowOneSigma} / {item.aboveOneSigma}</td></tr>)}</tbody></table></div> : <p className="mt-2 text-xs text-slate-500">No comparable event-level residual samples are available.</p>}
        </div>
        <div className="space-y-3">{analysis.events.map(({ event, status, analytics }) => {
          const item = analytics?.performance;
          const comparison = analytics?.season_comparison;
          return <article key={event.key} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800"><div><h5 className="font-bold text-slate-900 dark:text-slate-100">{event.name}</h5><p className="text-xs text-slate-500">{event.startDate}</p></div><span className="text-xs font-semibold capitalize text-slate-500">{status === "ready" ? "Analysis ready" : status === "pending" ? "Awaiting analytics" : "Event unavailable"}</span></div>
            {!analytics ? <p className="px-4 py-4 text-sm text-slate-500">The EventRuntime has not published team analytics for this event yet.</p> : <div className="space-y-3 p-4">
              {analytics.summary?.length ? <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">{analytics.summary.map((summary, index) => <li key={index}>{summary}</li>)}</ul> : null}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Metric label="EPA" value={fmt(item?.epa)} detail="Event estimate" /><Metric label="Record" value={item ? `${item.wins ?? "—"}–${item.losses ?? "—"}–${item.ties ?? "—"}` : "—"} detail="Completed matches" /><Metric label="EPA change" value={signed(item?.epa_change)} detail="During this event" /><Metric label="Completed" value={item ? `${item.completed_matches}/${item.matches_seen}` : "—"} detail="Completed / observed" /></div>
              {comparison ? <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-900"><p className="font-semibold text-slate-800 dark:text-slate-200">Prior-event comparison</p><p className="mt-1 text-slate-600 dark:text-slate-300">{comparison.prior_event.event_name}: {fmt(comparison.prior_epa)} → {fmt(comparison.current_epa)} EPA ({signed(comparison.change)})</p><p className="mt-1 text-xs text-slate-500">Change rank {comparison.comparison_rank} of {comparison.comparison_size} eligible teams</p></div> : null}
            </div>}
          </article>;
        })}</div>
      </> : null}
      {activeTab === "review" ? <>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Season anomaly summary</h4>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4"><Metric label="Flagged matches" value={`${analysis.anomalySummary.matchesWithAnomalies}/${analysis.anomalySummary.matchesEvaluated}`} detail="Matches with at least one review signal" /><Metric label="Alliance underperformance" value={String(analysis.anomalySummary.allianceUnderperformance)} detail="Unusually negative residuals" /><Metric label="Alliance overperformance" value={String(analysis.anomalySummary.allianceOverperformance)} detail="Unusually positive residuals" /><Metric label="High-confidence misses" value={String(analysis.anomalySummary.highConfidenceMisses)} detail="At least 80% predicted win, but lost" /></div>
          <p className="mt-2 text-xs leading-5 text-slate-500">{analysis.anomalySummary.baseline} These are review leads, not causal findings.</p>
          {analysis.anomalies.length ? <div className="mt-3 space-y-2">{analysis.anomalies.map((item) => <article key={item.match_key} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800"><div className="flex flex-wrap items-center justify-between gap-2"><a href={`https://www.thebluealliance.com/match/${item.match_key}`} target="_blank" rel="noreferrer" className="text-sm font-semibold text-[var(--fv-brand)] hover:underline">{item.event.shortName || item.event.name} · {item.match_label}</a><span className="text-[10px] font-semibold uppercase text-slate-500">{item.kinds.join(" · ")}</span></div><ul className="mt-1 list-disc pl-4 text-xs leading-5 text-slate-600 dark:text-slate-300">{item.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul></article>)}</div> : <p className="mt-2 text-xs text-slate-500">No matches crossed the current review thresholds.</p>}
        </div>
        <div><h4 className="mb-2 text-base font-bold text-slate-900 dark:text-slate-100">Season review findings</h4>{findingsList(analysis.events)}</div>
        <div><h4 className="mb-2 text-base font-bold text-slate-900 dark:text-slate-100">Match-by-match EPA and score evidence</h4>{matchTable(allReviewMatches.filter((match) => match.actual_score !== null && match.opponent_actual_score !== null))}</div>
      </> : null}
    </div>
      </section>
    </details>;
  </>;
}

function TeamAnalysisTabs({analysis,records,eventKey,name,team,data}:{analysis:TeamMatchAnalysis;records:EventAnalyticsResponse["matches"];eventKey:string;name:string;team:TeamAnalyticsRow|undefined;data:EventAnalyticsResponse}) {
  const [activeTab,setActiveTab]=useState<TeamAnalysisTab>("qualification");
  const tabs:{id:TeamAnalysisTab;label:string}[]=[
    {id:"qualification",label:"Qualification Analysis"},
    {id:"playoffs",label:"Playoff Analysis"},
    {id:"season",label:"Season Analysis"},
    {id:"review",label:"Team Match Review"},
  ];
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-950">
    <div className="border-b border-slate-200 px-4 pt-4 dark:border-slate-700 sm:px-5">
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Team analysis</h3>
      <p className="mt-1 text-xs text-slate-500">Explore this team&apos;s event performance, season development, and matches worth a closer look.</p>
      <div role="tablist" aria-label="Team analysis sections" className="no-scrollbar mt-3 -mb-px flex gap-1 overflow-x-auto">
        {tabs.map((tab)=><button key={tab.id} type="button" role="tab" id={`team-analysis-tab-${tab.id}`} aria-controls={`team-analysis-panel-${tab.id}`} aria-selected={activeTab===tab.id} onClick={()=>setActiveTab(tab.id)} className={"shrink-0 border-b-2 px-3 py-3 text-sm font-semibold transition-colors "+(activeTab===tab.id?"border-[var(--fv-brand)] text-[var(--fv-brand-strong)] dark:text-[var(--fv-brand)]":"border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200")}>{tab.label}</button>)}
      </div>
    </div>
    <div role="tabpanel" id={`team-analysis-panel-${activeTab}`} aria-labelledby={`team-analysis-tab-${activeTab}`} className="space-y-4 p-4 sm:p-5">
      {activeTab==="qualification"?<>
        <TeamCurrentEventOutlook analysis={analysis} records={records} teamNumber={analysis.team} eventKey={eventKey} epaContributionPercent={team?.epaContributionPercent??null} epaContributionSamples={team?.epaContributionSamples??0} teamColors={data.teamColors}/>
        <PhasePerformancePanel analysis={analysis} phase="qualification"/>
      </>:null}
      {activeTab==="playoffs"?<>
        <PhasePerformancePanel analysis={analysis} phase="elimination"/>
        <EliminationShiftPanel analysis={analysis}/>
      </>:null}
      {activeTab==="season"?<MatchAnalysisSummary analysis={analysis} name={name}/>:null}
      {activeTab==="review"?<>
        <TeamRiskPanel analysis={analysis}/>
        <details className="rounded-lg border border-slate-200 dark:border-slate-700">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200">Match-by-match EPA and score evidence</summary>
          <div className="p-3"><TeamMatchEpaLedger analysis={analysis} name={name}/></div>
        </details>
      </>:null}
    </div>
  </section>;
}

function EliminationShiftPanel({analysis}:{analysis:TeamMatchAnalysis}) {
  const result = analysis.eliminationShift;
  const recurring = result.interpretation === "recurring-negative-shift";
  const label = result.interpretation === "no-elimination-matches" ? "No elimination matches played"
    : result.interpretation === "single-event-shift" ? "Single-event comparison"
    : recurring ? "Recurring decline signal"
    : result.interpretation === "insufficient-history" ? "More match data needed" : "No established recurring direction";
  const negativeCount = result.events.filter((item) => item.shift < 0).length;
  const positiveCount = result.events.filter((item) => item.shift > 0).length;
  const unchangedCount = result.events.length - negativeCount - positiveCount;
  const signed = (value:number|null) => value === null ? "—" : (value > 0 ? "+" : "") + fmt(value) + " pts";
  return <section className="mt-4 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-2xl">
        <h4 className="text-base font-bold text-slate-900">Elimination performance shift</h4>
        <p className="mt-1 text-sm leading-6 text-slate-600">Did the team&apos;s alliance results move up or down from qualification matches to elimination matches at the same events?</p>
      </div>
      <span className={"rounded-full px-3 py-1.5 text-xs font-bold " + (recurring ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700")}>{label}</span>
    </div>

    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-xs font-semibold text-slate-500">Typical event shift</p>
        <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{signed(result.medianShift)}</p>
        <p className="mt-1 text-xs text-slate-500">Median change, qual. → elims.</p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-xs font-semibold text-slate-500">Average event shift</p>
        <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{signed(result.meanShift)}</p>
        <p className="mt-1 text-xs text-slate-500">Mean change across events</p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-xs font-semibold text-slate-500">Events with a decline</p>
        <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{negativeCount} <span className="text-sm font-semibold text-slate-400">/ {result.eligibleEventCount}</span></p>
        <p className="mt-1 text-xs text-slate-500">Negative shift, regardless of size</p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-xs font-semibold text-slate-500">Recurrence test</p>
        <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{fmt(result.signTestPValue, 3)}</p>
        <p className="mt-1 text-xs text-slate-500">One-sided sign test across {result.directionalEventCount} non-tied events; smaller means stronger evidence of a recurring decline</p>
      </div>
    </div>

    {result.events.length ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-bold text-slate-900">Event-by-event comparison</h5>
        <p className="text-xs text-slate-500">{result.events.length} eligible events · {positiveCount} increased · {negativeCount} decreased · {unchangedCount} unchanged</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {result.events.map((item) => {
          const declined = item.shift < 0;
          return <article key={item.event.key} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a className="font-bold text-[var(--fv-brand)] hover:underline" href={"https://www.thebluealliance.com/event/" + item.event.key} target="_blank" rel="noreferrer">{item.event.name}</a>
              <span className={"rounded-md px-2 py-1 text-xs font-bold tabular-nums " + (declined ? "bg-rose-50 text-rose-800" : "bg-emerald-50 text-emerald-800")}>{declined ? "Down " : "Up "}{signed(item.shift)}</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Qualifications</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{signed(item.qualificationMeanResidual)}</p>
                <p className="mt-1 text-xs text-slate-500">{item.qualificationMatches} matches</p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Eliminations</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{signed(item.eliminationMeanResidual)}</p>
                <p className="mt-1 text-xs text-slate-500">{item.eliminationMatches} matches</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-500">Shift uncertainty: ±{fmt(item.shiftStandardError)} pts (1 SE)</p>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-500">Matches:</span>
                {item.qualificationMatchKeys.map((key) => <a key={key} className="rounded bg-slate-100 px-1.5 py-1 font-semibold text-[var(--fv-brand)] hover:bg-[var(--fv-brand-soft)]" href={"https://www.thebluealliance.com/match/" + key} target="_blank" rel="noreferrer" title="Open qualification match">{matchCode(key)}</a>)}
                {item.eliminationMatchKeys.map((key) => <a key={key} className="rounded bg-amber-50 px-1.5 py-1 font-semibold text-amber-800 hover:bg-amber-100" href={"https://www.thebluealliance.com/match/" + key} target="_blank" rel="noreferrer" title="Open elimination match">{matchCode(key)}</a>)}
              </div>
            </div>
          </article>;
        })}
      </div>
    </> : <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm leading-6 text-slate-600">No event has enough usable data yet. Each event needs at least {result.minimumQualificationMatchesPerEvent} scored qualification matches and {result.minimumEliminationMatchesPerEvent} scored elimination matches with predictions.</p>}

    <div className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
      <p><span className="font-semibold text-slate-800">How to read this:</span> residual = actual alliance score − predicted alliance score. A negative shift means the alliance scored closer to (or further below) its prediction in eliminations than in qualifications. It does not mean the team necessarily scored fewer points.</p>
      <p className="mt-1">The recurrence test uses the direction of every non-tied eligible event shift, regardless of qualification baseline or shift magnitude. The p-value tests whether declines recur more often than increases; it does not measure the size or certainty of any one event shift. Shift uncertainty is shown separately. p-values are not proof of cause. Partner and opponent strength are not adjusted for, and alliance results cannot isolate one robot&apos;s contribution. Treat this as exploratory evidence, not a team label.</p>
    </div>
  </section>;
}
function ResidualPatternPanel({analysis}:{analysis:TeamMatchAnalysis}) {
  const result = analysis.residualPattern;
  const total = result.negativeEventCount + result.positiveEventCount;
  const direction = result.positiveEventCount > result.negativeEventCount ? "above" : result.negativeEventCount > result.positiveEventCount ? "below" : "mixed";
  const status = total === 0 ? "Not enough data"
    : total === 1 ? (direction === "above" ? "Above baseline at this event" : direction === "below" ? "Below baseline at this event" : "At baseline")
    : direction === "above" ? `Above baseline at ${result.positiveEventCount} of ${total} events`
    : direction === "below" ? `Below baseline at ${result.negativeEventCount} of ${total} events`
    : "Mixed results across events";
  const meanGap = result.meanTeamResidual;
  return <section className="mt-3 rounded-lg border border-slate-200 p-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h4 className="text-sm font-bold text-slate-900">Score vs expected alliance performance</h4>
        <p className="mt-1 max-w-3xl text-xs text-slate-600">Did the team&apos;s alliances score more or fewer points than expected compared with the opposing alliances they actually faced?</p>
      </div>
      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{status}</span>
    </div>
    {total > 0 ? <>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-500">Average advantage vs baseline</p><p className="mt-1 text-xl font-bold tabular-nums">{meanGap===null?"—":`${meanGap>0?"+":""}${fmt(meanGap)} pts`}</p></div>
        <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-500">Events above baseline</p><p className="mt-1 text-xl font-bold tabular-nums">{result.positiveEventCount} of {total}</p></div>
        <div className="col-span-2 rounded-lg bg-slate-50 p-3 sm:col-span-1"><p className="text-[11px] text-slate-500">Events below baseline</p><p className="mt-1 text-xl font-bold tabular-nums">{result.negativeEventCount} of {total}</p></div>
      </div>
      <div className="mt-3 space-y-2">
        {result.events.map((item)=>{
          const gap=item.teamMeanResidual-item.baselineMeanResidual;
          return <div key={item.event.key} className="flex flex-col gap-1 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{item.event.name}</p><p className="text-xs text-slate-500">{item.teamMatches} team matches · Team residual {fmt(item.teamMeanResidual)} · Opposing-alliance residual {fmt(item.baselineMeanResidual)} (n={item.baselineAllianceSamples})</p></div>
            <span className={`shrink-0 text-sm font-bold tabular-nums ${gap>=0?"text-emerald-700":"text-rose-700"}`}>{gap>0?"+":""}{fmt(gap)} pts {gap>=0?"above":"below"}</span>
          </div>;
        })}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Positive means the team&apos;s alliance residual was higher than its opponents&apos; average residual; negative means it was lower. Every scored same-match opponent is included—no EPA similarity filter is applied. This is descriptive, not a causal comparison. This is an alliance-level comparison, not an individual-robot rating. Small event counts describe direction, not statistical certainty.</p>
    </> : <div className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      <p className="font-semibold">Not enough usable match data yet.</p>
      <p className="mt-1">No arbitrary sample minimum is applied. Every event with at least one scored team match and a usable opposing-alliance residual is included; sample counts are shown so small samples remain obvious.</p>
      {result.diagnostics?.length ? <div className="mt-2 space-y-1">{result.diagnostics.map((item)=><div key={item.event.key} className="flex flex-wrap justify-between gap-x-3"><span>{item.event.name}</span><span className="font-mono tabular-nums">{item.matches} matches · {item.scoredMatches} scored · {item.teamResidualSamples} team residuals · {item.baselineAllianceSamples} opponent samples</span></div>)}</div> : null}
    </div>}
  </section>;
}
function SharedMatchEpaComparison({first,second,nameA,nameB}:{first:TeamMatchAnalysis;second:TeamMatchAnalysis;nameA:string;nameB:string}) {
  const byKey=new Map(second.matches.map((m)=>[m.matchKey,m]));
  const shared=first.matches.flatMap((a)=>{const b=byKey.get(a.matchKey);return b&&a.preEPA!==null&&b.preEPA!==null?[{a,b}]:[];});
  if(!shared.length) return <section className="rounded-xl border border-slate-200 p-4"><h3 className="font-semibold text-slate-900">Same-match EPA comparison</h3><p className="mt-1 text-sm text-slate-500">These teams have no common matches with complete pre-match EPA data.</p></section>;
  const values=shared.flatMap(({a,b})=>[a.preEPA as number,b.preEPA as number]);
  const min=Math.min(0,...values),max=Math.max(1,...values),range=Math.max(1,max-min);
  const x=(i:number)=>shared.length<2?450:50+i*800/(shared.length-1);
  const y=(v:number)=>214-(v-min)/range*170;
  const lineA=shared.map(({a},i)=>`${x(i)},${y(a.preEPA as number)}`).join(" ");
  const lineB=shared.map(({b},i)=>`${x(i)},${y(b.preEPA as number)}`).join(" ");
  const mid=Math.floor((shared.length-1)/2);
  return <section className="rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">Same-match EPA comparison</h3><p className="text-xs text-slate-500">Pre-match ratings for both teams in the exact same matches · {shared.length} shared matches</p></div><div className="flex flex-wrap gap-3 text-xs"><span className="flex items-center gap-1"><i className="h-0.5 w-4 bg-slate-500"/>{nameA} · solid line</span><span className="flex items-center gap-1"><i className="h-0.5 w-4 border-t-2 border-dashed border-slate-400"/>{nameB} · dashed line</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-rose-600"/>Red alliance</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--fv-alliance-blue)]"/>Blue alliance</span></div></div>
    <svg viewBox="0 0 900 260" role="img" aria-label={`Pre-match EPA comparison between ${nameA} and ${nameB} across ${shared.length} common matches`} className="mt-3 w-full">
      {[0,1,2,3].map((n)=><g key={n}><line x1="48" x2="858" y1={40+n*56} y2={40+n*56} stroke="var(--insights-gridline)" strokeDasharray="3 4"/><text x="40" y={44+n*56} textAnchor="end" fontSize="10" fill="var(--insights-muted)">{(max-range*n/3).toFixed(0)}</text></g>)}
      <polyline points={lineA} fill="none" stroke="var(--fv-neutral-slate-line)" strokeWidth="2.5" strokeLinejoin="round"/><polyline points={lineB} fill="none" stroke="var(--fv-neutral-slate-line-light)" strokeWidth="2.5" strokeDasharray="5 4" strokeLinejoin="round"/>
      {shared.map(({a,b},i)=><g key={a.matchKey}><circle cx={x(i)} cy={y(a.preEPA as number)} r="4" fill={a.alliance==="red"?"var(--fv-alliance-red)":"var(--fv-alliance-blue)"}><title>{a.event.name} · {a.matchLabel} · {nameA}: {a.preEPA?.toFixed(2)} EPA · {a.alliance} alliance</title></circle><circle cx={x(i)} cy={y(b.preEPA as number)} r="4" fill={b.alliance==="red"?"var(--fv-alliance-red)":"var(--fv-alliance-blue)"}><title>{b.event.name} · {b.matchLabel} · {nameB}: {b.preEPA?.toFixed(2)} EPA · {b.alliance} alliance</title></circle></g>)}
      <text x="50" y="246" fontSize="10" fill="var(--insights-muted)">{shared[0].a.matchLabel}</text><text x={x(mid)} y="246" textAnchor="middle" fontSize="10" fill="var(--insights-muted)">{shared[mid].a.matchLabel}</text><text x="850" y="246" textAnchor="end" fontSize="10" fill="var(--insights-muted)">{shared[shared.length-1].a.matchLabel}</text>
    </svg>
    <p className="text-[10px] text-slate-500">Comparing ratings at the same point in the season controls for match and event timing. EPA is a model estimate, not a direct measure of robot performance. Hover points for exact values.</p>
  </section>;
}

function TeamMatchEpaLedger({analysis,name}:{analysis:TeamMatchAnalysis;name:string}) {
  const [phaseFilter,setPhaseFilter]=useState<"all"|"qualification"|"playoffs">("all");
  const [selectedComponents,setSelectedComponents]=useState<Array<"auto"|"teleop"|"endgame">>(["auto","teleop","endgame"]);
  const allMatches=[...analysis.matches].sort((a,b)=>a.event.startDate.localeCompare(b.event.startDate)||a.event.key.localeCompare(b.event.key)||a.matchKey.localeCompare(b.matchKey,undefined,{numeric:true}));
  const matches=allMatches.filter((match)=>phaseFilter==="all"||
    (phaseFilter==="qualification"?match.compLevel.toLowerCase()==="qm":["ef","qf","sf","f"].includes(match.compLevel.toLowerCase())));
  const epaValues=matches.flatMap((m)=>[m.preEPA,m.postEPA]).filter((v):v is number=>v!==null);
  const epaMin=Math.min(0,...epaValues), epaMax=Math.max(1,...epaValues);
  const epaRange=Math.max(1,epaMax-epaMin);
  const x=(i:number)=>matches.length<2?450:54+i*800/(matches.length-1);
  const y=(v:number)=>214-(v-epaMin)/epaRange*166;
  const residuals=matches.filter((m)=>m.residual!==null);
  const residualMax=Math.max(1,...residuals.map((m)=>Math.abs(m.residual??0)));
  const componentRows=[
    {key:"auto_epa",actual:"auto",label:"Auto",id:"auto" as const},
    {key:"teleop_epa",actual:"teleop",label:"Teleop",id:"teleop" as const},
  ].filter((row)=>selectedComponents.includes(row.id));
  const componentSeries=componentRows.map((row)=>({...row,points:matches.flatMap((m,i)=>{const estimate=m.alliancePreComponents?.[row.key],actual=m.actualComponents?.[row.actual];return typeof estimate==="number"&&typeof actual==="number"?[{i,estimate,actual,match:m}]:[];})}));
  const endgameSeries=selectedComponents.includes("endgame")?matches.flatMap((match)=>{const before=match.preComponents?.endgame_epa,after=match.postComponents?.endgame_epa;return typeof before==="number"&&typeof after==="number"?[{match,before,after,delta:after-before}]:[]}):[];
  const eventGroups=matches.reduce<{key:string;label:string;items:{match:TeamMatchRow;index:number}[]}[]>((groups,match,index)=>{
    let group=groups[groups.length-1];
    if(!group||group.key!==match.event.key){group={key:match.event.key,label:match.event.name,items:[]};groups.push(group);}
    group.items.push({match,index});return groups;
  },[]);
  const eventBoundaries=eventGroups.slice(1).map((group)=>x(group.items[0].index)-800/(Math.max(1,matches.length-1))/2);
  const allianceColor=(alliance:"red"|"blue")=>alliance==="red"?"var(--fv-alliance-red)":"var(--fv-alliance-blue)";
  const componentChartWidth=Math.max(900,componentSeries.reduce((max,s)=>Math.max(max,s.points.length*54+80),900));
  return <section className="min-w-0 rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold text-slate-900">{name}</h3><p className="text-xs text-slate-500">Season match analysis · {matches.length} of {allMatches.length} matches shown across {analysis.eventCount} events</p></div><a className="text-xs font-semibold text-slate-600 hover:underline" href={`https://www.thebluealliance.com/team/${analysis.team}/${analysis.year}`} target="_blank" rel="noreferrer">TBA history ↗</a></div>
    <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg bg-slate-50 p-3">
      <div><p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">Match phase</p><div className="flex flex-wrap gap-1">{([{id:"all",label:"All"},{id:"qualification",label:"Qualifications"},{id:"playoffs",label:"Playoffs"}] as const).map((option)=><button key={option.id} type="button" aria-pressed={phaseFilter===option.id} onClick={()=>setPhaseFilter(option.id)} className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold ${phaseFilter===option.id?"border-[var(--fv-brand-border)] bg-[var(--fv-brand-soft)] text-[var(--fv-brand-strong)]":"border-slate-200 bg-white text-slate-600 hover:bg-slate-100"}`}>{option.label}</button>)}</div></div>
      <div><p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">EPA components</p><div className="flex flex-wrap gap-1">{([{id:"auto",label:"Auto"},{id:"teleop",label:"Teleop"},{id:"endgame",label:"Endgame"}] as const).map((option)=><button key={option.id} type="button" aria-pressed={selectedComponents.includes(option.id)} onClick={()=>setSelectedComponents((current)=>current.includes(option.id)?current.filter((item)=>item!==option.id):[...current,option.id])} className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold ${selectedComponents.includes(option.id)?"border-teal-300 bg-teal-50 text-teal-800":"border-slate-200 bg-white text-slate-600 hover:bg-slate-100"}`}>{option.label}</button>)}</div></div>
    </div>
    <div className="mt-4 rounded-lg border border-slate-100 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-800">EPA progression</h4><p className="text-[11px] text-slate-500">Every point is labeled by match; vertical dividers mark event changes. Pre-match is dashed gray; post-match markers use the team&apos;s alliance color for that match.</p></div><div className="flex gap-3 text-[11px]"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-slate-400"/>Pre-match</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-slate-700"/>Post-match</span></div></div>
      <div className="mt-2 overflow-x-auto"><svg viewBox={`0 0 900 ${matches.length>18?310:270}`} role="img" aria-label={`${name} EPA progression across ${matches.length} matches`} className="w-full min-w-[900px] overflow-visible">
        {[0,1,2,3].map((n)=><g key={n}><line x1="48" x2="866" y1={40+n*56} y2={40+n*56} stroke="var(--insights-gridline)" strokeDasharray="3 4"/><text x="40" y={44+n*56} textAnchor="end" fontSize="10" fill="var(--insights-muted)">{(epaMax-(epaRange*n/3)).toFixed(0)}</text></g>)}
        {eventBoundaries.map((boundary,index)=><g key={index}><line x1={boundary} x2={boundary} y1="24" y2="246" stroke="var(--insights-muted)" strokeWidth="1.5" strokeDasharray="4 3"/><text x={boundary+5} y="17" fontSize="10" fill="var(--insights-muted)">{eventGroups[index+1].label}</text></g>)}
        {eventGroups.length>0&&<text x={Math.max(60,x(eventGroups[0].items[0].index))} y="17" fontSize="10" fill="var(--insights-muted)">{eventGroups[0].label}</text>}
        {eventGroups.map((group)=><g key={group.key}>
          <polyline points={group.items.flatMap(({match,index})=>match.preEPA===null?[]:[`${x(index)},${y(match.preEPA)}`]).join(" ")} fill="none" stroke="var(--fv-neutral-slate-line-light)" strokeWidth="2" strokeDasharray="5 4"/>
          <polyline points={group.items.flatMap(({match,index})=>match.postEPA===null?[]:[`${x(index)},${y(match.postEPA)}`]).join(" ")} fill="none" stroke="var(--fv-neutral-slate-line)" strokeWidth="2.5" strokeLinejoin="round"/>
        </g>)}
        {matches.map((m,i)=><g key={m.matchKey}>
          {m.preEPA!==null&&<circle cx={x(i)} cy={y(m.preEPA)} r="3.5" fill="var(--fv-neutral-slate-line-light)"><title>{m.event.name} · {m.matchLabel}: pre-match EPA {m.preEPA.toFixed(2)}</title></circle>}
          {m.postEPA!==null&&<circle cx={x(i)} cy={y(m.postEPA)} r="4.5" fill={allianceColor(m.alliance)} stroke="white" strokeWidth="1"><title>{m.event.name} · {m.matchLabel}: post-match EPA {m.postEPA.toFixed(2)}{m.sharedAllianceUpdate?" · shared alliance update":""} · {m.alliance} alliance</title></circle>}
          <text transform={`translate(${x(i)-2},258) rotate(-48)`} textAnchor="end" fontSize={matches.length>35?"7":"9"} fill="var(--insights-muted)">{m.matchLabel}</text>
        </g>)}
      </svg></div>
      <p className="text-[10px] text-slate-500">Post-match marker colors indicate the selected team&apos;s alliance in that match (red or blue). Each point is a model rating snapshot, not a direct measurement of robot contribution. Hover points for exact values.</p>
    </div>
    <div className="mt-3 rounded-lg border border-slate-100 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-800">Alliance score prediction residual</h4><p className="text-[11px] text-slate-500">Actual score minus predicted score; positive means the alliance scored above prediction</p></div><span className="text-xs text-slate-500">n={residuals.length}</span></div>
      <div className="mt-2 overflow-x-auto"><svg viewBox={`0 0 900 ${Math.max(190,Math.ceil(residuals.length/30)*35+150)}`} role="img" aria-label={`${name} alliance score prediction residuals by match`} className="w-full min-w-[900px]">
        <line x1="48" x2="866" y1="88" y2="88" stroke="var(--insights-muted)" strokeWidth="1.5"/>
        {residuals.map((m,i)=>{const step=812/Math.max(1,residuals.length);const barW=Math.max(4,Math.min(16,step-3));const bx=50+i*step;const h=Math.abs(m.residual??0)/residualMax*65;const positive=(m.residual??0)>=0;return <g key={m.matchKey}><rect x={bx} y={positive?88-h:88} width={barW} height={Math.max(1,h)} rx="1" fill={positive?"var(--fv-chart-teleop)":"var(--fv-alliance-red)"}><title>{m.event.name} · {m.matchLabel}: predicted {fmt(m.predicted)}, actual {fmt(m.actual)}, residual {fmt(m.residual)}</title></rect><text transform={`translate(${bx+barW/2},164) rotate(-55)`} textAnchor="end" fontSize="8" fill="var(--insights-muted)">{m.matchLabel}</text></g>;})}
      </svg></div>
      <div className="flex gap-4 text-[10px] text-slate-500"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-teal-600"/>Above prediction</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-rose-600"/>Below prediction</span></div>
    </div>
    <div className="mt-3 rounded-lg border border-slate-100 p-3">
      <h4 className="text-sm font-semibold text-slate-800">Alliance component estimates vs actual</h4>
      <p className="mt-1 text-[10px] text-slate-500">Select any combination of Auto, Teleop, and Endgame above. Phase selection filters all match-based charts and records.</p>
      <p className="text-[11px] text-slate-500">Auto and teleop compare pre-match alliance EPA estimates with TBA&apos;s recorded alliance scores. Endgame is shown separately as a change in the selected team&apos;s Statbotics EPA estimate.</p>
      {componentSeries.length===0&&!selectedComponents.includes("endgame")?<p className="mt-3 text-xs text-slate-500">Select at least one EPA component to display its match comparison.</p>:null}
      <div className="mt-3 space-y-5">{componentSeries.map((series)=><div key={series.key} className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold text-slate-800">{series.label}</span><span className="text-[10px] text-slate-400">n={series.points.length}</span></div>
        {series.points.length?<div className="overflow-x-auto"><svg viewBox={`0 0 ${componentChartWidth} 250`} role="img" aria-label={`${series.label} alliance EPA estimates versus actual scores by match`} className="w-full min-w-[900px]">
          {(() => {const values=series.points.flatMap((point)=>[point.estimate,point.actual]);const min=Math.min(0,...values),max=Math.max(1,...values),range=Math.max(1,max-min),baseline=190-(0-min)/range*140;const y=(value:number)=>190-(value-min)/range*140;return <>{[0,1,2,3].map((n)=>{const value=max-range*n/3,gridY=y(value);return <g key={n}><line x1="55" x2={componentChartWidth-20} y1={gridY} y2={gridY} stroke="var(--insights-gridline)" strokeDasharray="3 4"/><text x="48" y={gridY+4} textAnchor="end" fontSize="10" fill="var(--insights-muted)">{value.toFixed(0)}</text></g>;})}<line x1="55" x2={componentChartWidth-20} y1={baseline} y2={baseline} stroke="var(--insights-muted)" strokeWidth="1.5"/>{series.points.map((point,index)=>{const step=(componentChartWidth-90)/Math.max(1,series.points.length);const bw=Math.min(17,step*0.34);const base=60+index*step;const estimateY=y(point.estimate),actualY=y(point.actual);return <g key={point.match.matchKey}><rect x={base} y={Math.min(baseline,estimateY)} width={bw} height={Math.max(1,Math.abs(baseline-estimateY))} rx="2" fill={allianceColor(point.match.alliance)}><title>{point.match.event.shortName??point.match.event.name} · {point.match.matchLabel}: EPA estimate {point.estimate.toFixed(1)}</title></rect><rect x={base+bw+2} y={Math.min(baseline,actualY)} width={bw} height={Math.max(1,Math.abs(baseline-actualY))} rx="2" fill="var(--fv-neutral-slate-line-light)"><title>{point.match.event.shortName??point.match.event.name} · {point.match.matchLabel}: actual {point.actual.toFixed(1)}</title></rect><text transform={`translate(${base+bw},210) rotate(-45)`} textAnchor="end" fontSize="9" fill="var(--insights-muted)">{point.match.matchLabel}</text></g>;})}</>;})()}
        </svg></div>:<p className="text-xs text-slate-500">No complete {series.label.toLowerCase()} estimate/outcome pairs.</p>}
      </div>)}</div>
      <div className="flex flex-wrap gap-4 text-[10px] text-slate-500"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-rose-600"/>EPA estimate · red alliance</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-blue-600"/>EPA estimate · blue alliance</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-slate-400"/>Actual alliance score</span></div>
      <p className="mt-2 text-[10px] text-slate-500">Hover bars for match values. These are alliance-level auto/teleop comparisons, not individual robot scoring.</p>
      <div className="mt-5 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-slate-800">Endgame EPA change by match</h4><span className="text-[10px] text-slate-400">n={endgameSeries.length} · team-level estimate</span></div>
        <p className="mt-1 text-[11px] text-slate-500">Statbotics endgame EPA after the match minus before the match. Positive and negative changes indicate model movement, not actual endgame points scored.</p>
        {endgameSeries.length?<div className="mt-2 overflow-x-auto"><svg viewBox={`0 0 ${Math.max(900,endgameSeries.length*42+80)} 220`} role="img" aria-label={`${name} endgame EPA change by match`} className="w-full min-w-[900px]">
          {(() => {const width=Math.max(900,endgameSeries.length*42+80),maxAbs=Math.max(1,...endgameSeries.map((item)=>Math.abs(item.delta))),zero=92;return <><line x1="50" x2={width-20} y1={zero} y2={zero} stroke="var(--insights-muted)" strokeWidth="1.5"/>{endgameSeries.map((item,index)=>{const x=60+index*42,h=Math.abs(item.delta)/maxAbs*65,y=item.delta>=0?zero-h:zero;return <g key={item.match.matchKey}><rect x={x} y={y} width="20" height={Math.max(1,h)} rx="2" fill={item.delta>=0?"var(--fv-chart-teleop)":"var(--fv-alliance-red)"}><title>{item.match.event.name} · {item.match.matchLabel}: endgame EPA {item.before.toFixed(2)} → {item.after.toFixed(2)} ({item.delta>0?"+":""}{item.delta.toFixed(2)})</title></rect><text transform={`translate(${x+10},180) rotate(-48)`} textAnchor="end" fontSize="9" fill="var(--insights-muted)">{item.match.matchLabel}</text></g>;})}</>;})()}
        </svg></div>:<p className="mt-2 text-xs text-slate-500">{selectedComponents.includes("endgame")?"Statbotics endgame EPA snapshots are unavailable for these matches.":"Endgame is hidden by the component filter."}</p>}
      </div>
    </div>
    <details className="mt-3 rounded-lg border border-slate-200"><summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-600">Inspect match records ({matches.length})</summary><div className="max-h-96 overflow-auto"><table className="w-full min-w-[760px] text-xs"><thead className="sticky top-0 bg-white text-left text-slate-400"><tr><th className="p-2">Match</th><th>Partners / opponents</th><th>Pre → post EPA</th><th>Predicted / actual</th><th>Residual</th><th>Win chance</th></tr></thead><tbody>{matches.map((m)=><tr key={m.matchKey} className="border-t border-slate-100"><td className="p-2"><a className="font-semibold text-slate-800 hover:underline" href={`https://www.thebluealliance.com/match/${m.matchKey}`} target="_blank" rel="noreferrer">{m.matchLabel}</a><span className="block text-[10px] text-slate-400">{m.event.name}</span></td><td><div className="flex flex-wrap gap-x-1"><span className={m.alliance==="red"?"font-semibold text-rose-700":"font-semibold text-blue-700"}>{highlightedTeamNumbers(analysis.team,m.partners,", ")}</span><span className="text-slate-400">/</span><span className={m.alliance==="red"?"font-semibold text-blue-700":"font-semibold text-rose-700"}>{m.opponents.join(", ")||"—"}</span></div></td><td className="tabular-nums">{fmt(m.preEPA,2)} → {fmt(m.postEPA,2)}</td><td className="tabular-nums">{fmt(m.predicted)} / {fmt(m.actual)}</td><td className="tabular-nums">{fmt(m.residual)}</td><td className="tabular-nums">{m.teamWinProbability===null?"—":`${(m.teamWinProbability*100).toFixed(0)}%`}</td></tr>)}</tbody></table></div></details>
  </section>;
}
function TeamHistoryComparison({first,second}:{first:TeamSeasonHistory;second:TeamSeasonHistory}) {
  return <div className="mt-4 space-y-5">
    <div className="grid gap-4 xl:grid-cols-2">
      <TeamSeasonProfile history={first} accent="brand" />
      <TeamSeasonProfile history={second} accent="teal" />
    </div>
    <SharedEventComparison first={first} second={second} />
    <details className="rounded-xl border border-slate-200">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">Compare detailed EPA component estimates</summary>
      <div className="px-4 pb-4"><p className="mt-1 text-xs text-slate-500">Statbotics modeled contribution estimates. Negative values are below-baseline model estimates, not literal negative points scored. These component estimates describe the model, not independently observed robot scoring.</p><EpaBreakdownComparison first={first} second={second} /></div>
    </details>
  </div>;
}
function SharedEventComparison({first,second}:{first:TeamSeasonHistory;second:TeamSeasonHistory}) {
  const secondByKey=new Map(second.events.map((item)=>[item.event.key,item]));
  const shared=first.events.flatMap((a)=>{
    const b=secondByKey.get(a.event.key);
    const av=a.statbotics?.epa?.total_points, bv=b?.statbotics?.epa?.total_points;
    return b && typeof av==="number" && typeof bv==="number" ? [{a,b,av,bv,gap:av-bv}] : [];
  });
  if(!shared.length) return <section className="rounded-xl border border-slate-200 p-4"><h4 className="font-semibold text-slate-900">Events in common</h4><p className="mt-2 text-sm text-slate-500">No shared events have usable EPA snapshots for both teams.</p></section>;
  const averageGap=shared.reduce((sum,item)=>sum+item.gap,0)/shared.length;
  const winsA=shared.filter((item)=>item.gap>0).length;
  const winsB=shared.filter((item)=>item.gap<0).length;
  const max=Math.max(1,...shared.flatMap((item)=>[Math.abs(item.av),Math.abs(item.bv)]));
  const nameA=first.team.nickname || first.team.name || "Team A";
  const nameB=second.team.nickname || second.team.name || "Team B";
  return <section className="rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h4 className="font-semibold text-slate-900">How did they compare at the same events?</h4><p className="mt-1 text-xs text-slate-500">{shared.length} shared events with EPA data. These are event rating snapshots, not head-to-head match results.</p></div>
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-right"><p className="text-[10px] font-semibold uppercase text-slate-500">Average EPA gap</p><p className="text-xl font-black tabular-nums">{averageGap>0?"+":""}{fmt(averageGap)}</p><p className="text-[10px] text-slate-500">{nameA} minus {nameB}</p></div>
    </div>
    <p className="mt-3 text-sm text-slate-700">{averageGap===0?"Their average EPA was equal across these shared events.":averageGap>0?`${nameA} had the higher event EPA at ${winsA} of ${shared.length} shared events; ${nameB} was higher at ${winsB}.`:`${nameB} had the higher event EPA at ${winsB} of ${shared.length} shared events; ${nameA} was higher at ${winsA}.`} This compares the model&apos;s estimates, not the teams&apos; direct match outcomes.</p>
    <div className="mt-4 space-y-3">{shared.map(({a,av,bv})=>{
      const label=a.event.name;
      return <div key={a.event.key} className="grid grid-cols-[minmax(78px,110px)_1fr_1fr] items-center gap-3 text-xs">
        <span className="truncate font-medium text-slate-600" title={label}>{label}</span>
        {[{value:av,color:"bg-[var(--fv-chart-team-a)]"},{value:bv,color:"bg-[var(--fv-chart-team-b)]"}].map((item,index)=><div key={index} className="min-w-0"><div className="mb-1 flex justify-between gap-1"><span className="text-[10px] text-slate-400">{index===0?nameA:nameB}</span><strong className="tabular-nums">{fmt(item.value)}</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={"h-full rounded-full "+item.color} style={{width:`${Math.max(1,Math.abs(item.value)/max*100)}%`}} /></div></div>)}
      </div>;
    })}</div>
  </section>;
}
function TeamSeasonProfile({history,accent}:{history:TeamSeasonHistory;accent:"brand"|"teal"}) {
  const events=history.events.filter((item)=>typeof item.statbotics?.epa?.total_points==="number").sort((a,b)=>a.event.start_date.localeCompare(b.event.start_date));
  const first=events[0], last=events[events.length-1];
  const firstValue=first?.statbotics?.epa?.total_points ?? null;
  const lastValue=last?.statbotics?.epa?.total_points ?? null;
  const delta=firstValue!==null&&lastValue!==null?lastValue-firstValue:null;
  const record=history.season?.record?.total;
  const qual=history.season?.record?.qual;
  const name=history.team.nickname || history.team.name || "Team";
  const color=accent==="brand"?"bg-[var(--fv-chart-team-a)]":"bg-[var(--fv-chart-team-b)]";
  const changeText=delta===null?"Not enough event snapshots":delta===0?"EPA was unchanged across the available event snapshots":`EPA ${delta>0?"increased":"decreased"} by ${fmt(Math.abs(delta))} points from the first to last available event snapshot.`;
  const largest=events.reduce<{label:string;value:number}|null>((best,item)=>{
    const value=item.statbotics?.epa?.total_points;
    return typeof value==="number"&&(!best||value>best.value)?{label:item.event.name,value}:best;
  },null);
  const smallest=events.reduce<{label:string;value:number}|null>((best,item)=>{
    const value=item.statbotics?.epa?.total_points;
    return typeof value==="number"&&(!best||value<best.value)?{label:item.event.name,value}:best;
  },null);
  return <section className="min-w-0 rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-semibold text-slate-500">Team {history.season?.team ?? history.events[0]?.statbotics?.team ?? ""}</p><h4 className="text-lg font-bold text-slate-950">{name}</h4></div><span className="text-xs font-semibold text-slate-500">{events.length} event snapshots</span></div>
    <div className="mt-4 grid grid-cols-2 gap-2">
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Current season EPA</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{fmt(history.season?.epa?.total_points)}</p></div>
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Overall record</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{record?`${record.wins??0}-${record.losses??0}-${record.ties??0}`:"—"}</p></div>
    </div>
    <div className="mt-4 rounded-lg border-l-4 border-[var(--fv-brand)] bg-[var(--fv-brand-soft)]/70 p-3"><p className="text-sm font-semibold text-slate-900">{changeText}</p><p className="mt-1 text-xs text-slate-600">This is a change in Statbotics&apos; rating estimate, not a direct measurement of robot performance.</p></div>
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between"><h5 className="text-xs font-bold uppercase tracking-wide text-slate-500">Rating progression</h5><span className="text-[11px] text-slate-400">Earlier → later events</span></div>
      <EventEpaBars events={events} color={color} />
    </div>
    <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Highest event EPA</p><p className="mt-1 font-bold text-slate-900">{largest?fmt(largest.value):"—"}</p><p className="text-slate-500">{largest?.label??"No data"}</p></div>
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Lowest event EPA</p><p className="mt-1 font-bold text-slate-900">{smallest?fmt(smallest.value):"—"}</p><p className="text-slate-500">{smallest?.label??"No data"}</p></div>
    </div>
    <p className="mt-3 text-xs text-slate-500">{qual?`Qualification record: ${qual.wins??0} wins, ${qual.losses??0} losses · ${fmt(qual.rps_per_match,2)} ranking points per match`:"Qualification record unavailable"}.</p>
    <details className="mt-4 rounded-lg border border-slate-200">
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-700">Detailed event history and EPA components</summary>
      <div className="overflow-x-auto px-3 pb-3"><table className="w-full min-w-[540px] text-xs"><thead><tr className="border-b text-left text-slate-400"><th className="py-2">Event</th><th>EPA</th><th>Change</th><th>Qual W-L</th><th>RP / match</th><th>Rank</th></tr></thead><tbody>{history.events.map((item,index)=>{
        const epa=item.statbotics?.epa?.total_points;
        const previous=index>0?history.events[index-1].statbotics?.epa?.total_points:undefined;
        const change=typeof epa==="number"&&typeof previous==="number"?epa-previous:null;
        const eventQual=item.statbotics?.record?.qual;
        return <tr key={item.event.key} className="border-b border-slate-100"><th className="py-2 text-left font-medium">{item.event.name}</th><td className="tabular-nums">{fmt(epa)}</td><td className="tabular-nums">{change===null?"—":(change>0?"+":"")+fmt(change)}</td><td>{eventQual?`${eventQual.wins??0}-${eventQual.losses??0}`:"—"}</td><td>{fmt(eventQual?.rps_per_match,2)}</td><td>{eventQual?.rank!=null?`${eventQual.rank}${eventQual.num_teams?` / ${eventQual.num_teams}`:""}`:"—"}</td></tr>;
      })}</tbody></table>
      {events.length>0&&<div className="mt-3 grid gap-2 sm:grid-cols-2">{events.map((item)=><div key={item.event.key} className="rounded-lg bg-slate-50 p-2"><p className="text-xs font-semibold text-slate-700">{item.event.name}</p><div className="mt-1 flex flex-wrap gap-1">{Object.entries(item.statbotics?.epa?.breakdown??{}).filter(([key,value])=>typeof value==="number"&&!/^comp_\d+_epa$/.test(key)).map(([key,value])=><span key={key} className="rounded bg-white px-2 py-1 text-[10px] text-slate-600">{key.replaceAll("_"," ")} <strong>{fmt(value)}</strong></span>)}</div></div>)}</div>}
      </div>
    </details>
  </section>;
}
function HistoryMetric({label,value}:{label:string;value:string}) {
  return <div className="rounded-lg border border-slate-200 bg-white p-2.5"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-lg font-black tabular-nums text-slate-900">{value}</p></div>;
}
function EventEpaBars({events,color}:{events:TeamSeasonHistory["events"];color:string}) {
  const points=events.flatMap((item)=>typeof item.statbotics?.epa?.total_points==="number"?[{label:item.event.name,date:item.event.start_date,value:item.statbotics.epa.total_points}]:[]).sort((a,b)=>a.date.localeCompare(b.date));
  if(!points.length) return <p className="text-xs text-slate-400">No event EPA snapshots available.</p>;
  const max=Math.max(1,...points.map((point)=>Math.abs(point.value)));
  return <div className="space-y-2">{points.map((point,index)=><div key={index} className="grid grid-cols-[minmax(70px,110px)_1fr_42px] items-center gap-2 text-xs"><span className="truncate text-slate-500" title={point.label}>{point.label}</span><div className="h-3 overflow-hidden rounded-full bg-white"><div className={"h-full rounded-full " + (point.value < 0 ? "bg-rose-500" : color)} style={{width:`${Math.max(2,Math.abs(point.value)/max*100)}%`}} /></div><span className="text-right font-semibold tabular-nums text-slate-700">{fmt(point.value)}</span></div>)}</div>;
}
function EpaBreakdownComparison({first,second}:{first:TeamSeasonHistory;second:TeamSeasonHistory}) {
  const a=first.season?.epa?.breakdown ?? {};
  const b=second.season?.epa?.breakdown ?? {};
  const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].filter((key)=>typeof a[key]==="number"||typeof b[key]==="number").sort();
  if(!keys.length) return <p className="mt-3 text-sm text-slate-500">Component breakdowns are not available for both selected teams.</p>;
  const max=Math.max(1,...keys.flatMap((key)=>[Math.abs(a[key] ?? 0),Math.abs(b[key] ?? 0)]));
  return <div className="mt-3 space-y-3">{keys.map((key)=><div key={key} className="grid grid-cols-[110px_1fr_1fr] items-center gap-3 text-xs">
    <span className="break-words font-medium text-slate-600">{key.replaceAll("_"," ")}</span>
    {[{value:a[key],color:"bg-[var(--fv-chart-team-a)]"},{value:b[key],color:"bg-[var(--fv-chart-team-b)]"}].map((item,index)=><div key={index} className="min-w-0"><div className="mb-1 flex justify-between gap-1"><span className="text-[10px] text-slate-400">{index===0?first.team.nickname || first.team.name || "Team A":second.team.nickname || second.team.name || "Team B"}</span><span className="font-semibold tabular-nums">{fmt(item.value)}</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={"h-full rounded-full "+item.color} style={{width:`${Math.abs(item.value ?? 0)/max*100}%`}} /></div></div>)}
  </div>)}</div>;
}
function Metric({label,value,detail}:{label:string;value:string|number;detail:string}) {
  return <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{value}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>;
}
function Panel({title,description,children}:{title:string;description:string;children:ReactNode}) {
  return <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><h2 className="text-lg font-bold text-slate-900">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p><div className="mt-4">{children}</div></section>;
}
function TeamSelect({label,teams,value,onChange}:{label:string;teams:TeamAnalyticsRow[];value:string;onChange:(value:string)=>void}) {
  return <label className="block text-sm font-semibold text-slate-700">{label}<select value={value} onChange={(event)=>onChange(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2"><option value="">Choose a team</option>{teams.map((team)=><option key={team.teamKey} value={team.teamNumber}>{team.teamNumber} · {team.name}</option>)}</select></label>;
}
function TeamCard({team}:{team:TeamAnalyticsRow}) {
  return <div className="rounded-xl bg-slate-50 p-4"><div className="text-xs text-slate-500">Team {team.teamNumber}</div><div className="mt-1 text-xl font-bold text-slate-900">{team.name}</div><div className="mt-3 grid grid-cols-2 gap-3"><div><div className="text-xs text-slate-500">Statbotics EPA</div><div className="text-2xl font-black tabular-nums">{fmt(team.epa)}</div></div><div><div className="text-xs text-slate-500">TBA OPR</div><div className="text-2xl font-black tabular-nums">{fmt(team.opr)}</div></div></div><div className="mt-2 text-xs text-slate-500">{team.matchesSeen} matches represented · EPA event percentile {percentileLabel(team.epaPercentile)}</div></div>;
}
function TeamTable({teams}:{teams:TeamAnalyticsRow[]}) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-sm"><thead><tr className="border-b text-left text-[11px] uppercase text-slate-400"><th className="py-2">Team</th><th>EPA</th><th>OPR</th><th>DPR</th><th>CCWM</th><th>EPA %ile</th></tr></thead><tbody>{teams.map((team)=><tr key={team.teamKey} className="border-b border-slate-100"><th className="py-2 text-left"><Link className="font-semibold text-slate-800 hover:text-[var(--fv-brand-strong)]" href={`/team/${team.teamNumber}`}>{team.teamNumber} · {team.name}</Link></th><td>{fmt(team.epa)}</td><td>{fmt(team.opr)}</td><td>{fmt(team.dpr)}</td><td>{fmt(team.ccwm)}</td><td>{percentileLabel(team.epaPercentile)}</td></tr>)}</tbody></table></div>;
}
function EventOverview({ data }: { data: EventAnalyticsResponse }) {
  type SortKey = "qualRank" | "epaRank" | "teamNumber" | "qualRecord" | "epa" | "epaShare" | "auto" | "teleop" | "endgame" | "performance";
  type SortRule = { key: SortKey; direction: "asc" | "desc" };
  const [sortRules, setSortRules] = useState<SortRule[]>([{ key: "qualRank", direction: "asc" }]);
  const teamByKey=new Map(data.teams.map((team)=>[team.teamKey,team]));
  const rankings=data.rankings?.rankings??[];
  const completedMatches=data.matches.filter(({match})=>match.alliances.red.score>=0&&match.alliances.blue.score>=0).length;
  const rankedTeams=rankings.map((ranking)=>({ranking,team:teamByKey.get(ranking.team_key)})).filter((item)=>item.team).sort((a,b)=>a.ranking.rank-b.ranking.rank);
  const epaTeams=[...data.teams].sort((a,b)=>(b.epa??-Infinity)-(a.epa??-Infinity));
  const qualificationLeader=rankedTeams[0];
  const highestEpaTeam=epaTeams.find((team)=>team.epa!==null);
  const leadFinding=data.findings[0];
  const insights=data.teamInsights??[];
  const comparisons=(data.teamComparison?.rankings??[]).map((item)=>({
    teamNumber:item.team_number,
    comparison:{
      priorEvent:{short_name:item.prior_event.short_name,name:item.prior_event.event_name},
      comparisonRank:item.rank,
      comparisonSize:item.population_size,
      change:item.change,
    },
  }));
  const improved=comparisons.slice(0,5);
  const declined=[...comparisons].reverse().slice(0,5);
  const predictionResidualValues=data.allianceResults.filter((item)=>item.actual!==null&&item.residual!==null).map((item)=>item.residual as number);
  const predictionResidualMean=predictionResidualValues.length?predictionResidualValues.reduce((sum,value)=>sum+value,0)/predictionResidualValues.length:null;
  const predictionResidualSampleSd=predictionResidualValues.length>1&&predictionResidualMean!==null?Math.sqrt(predictionResidualValues.reduce((sum,value)=>sum+(value-predictionResidualMean)**2,0)/(predictionResidualValues.length-1)):null;
  const residualDiagnostics=data.teams.map((team)=>{
    const values=data.allianceResults
      .filter((item)=>item.teamKeys.includes(team.teamKey)&&item.actual!==null&&item.residual!==null)
      .map((item)=>item.residual as number);
    const count=values.length;
    const mean=count?values.reduce((sum,value)=>sum+value,0)/count:null;
    const variance=count>1?values.reduce((sum,value)=>sum+(value-(mean as number))**2,0)/(count-1):null;
    // Small samples need a wider interval than the normal 1.96 multiplier.
    const tCritical=[0,12.706,4.303,3.182,2.776,2.571,2.447,2.365,2.306,2.262,2.228,2.201,2.179,2.160,2.145,2.131,2.120,2.110,2.101,2.093,2.086,2.080,2.074,2.069,2.064,2.060,2.056,2.052,2.048,2.045,2.042];
    const multiplier=count>=32?1.96:tCritical[count-1]??1.96;
    const margin=variance===null?null:multiplier*Math.sqrt(variance/count);
    const significant=count>=3&&mean!==null&&margin!==null&&Math.abs(mean)>margin;
    return {team,mean,margin,count,significant};
  });
  const residuals=residualDiagnostics.flatMap((item)=>item.significant&&item.mean!==null&&item.margin!==null?[{...item,mean:item.mean,margin:item.margin}]:[]);
  const over=residuals.filter((item)=>(item.mean??0)>0).sort((a,b)=>(b.mean??0)-(a.mean??0)).slice(0,5);
  const under=residuals.filter((item)=>(item.mean??0)<0).sort((a,b)=>(a.mean??0)-(b.mean??0)).slice(0,5);
  const performanceStatus=(teamKey:string)=>{
    const item=residualDiagnostics.find((entry)=>entry.team.teamKey===teamKey);
    if(!item||item.count===0)return {label:"No usable samples",tone:"bg-slate-100 text-slate-700"};
    if(item.count<3)return {label:"Insufficient sample",tone:"bg-slate-100 text-slate-700"};
    if(item.significant&&item.mean!==null&&item.mean>0)return {label:"Above prediction",tone:"bg-emerald-50 text-emerald-800"};
    if(item.significant&&item.mean!==null&&item.mean<0)return {label:"Below prediction",tone:"bg-rose-50 text-rose-800"};
    if(item.mean!==null&&item.mean>0)return {label:"Above · inconclusive",tone:"bg-emerald-50 text-emerald-800"};
    if(item.mean!==null&&item.mean<0)return {label:"Below · inconclusive",tone:"bg-rose-50 text-rose-800"};
    return {label:"Near prediction",tone:"bg-slate-100 text-slate-700"};
  };
  const sortValue=(team:TeamAnalyticsRow,key:SortKey):number|string|null=>{
    const ranking=rankings.find((item)=>item.team_key===team.teamKey);
    const comparison=insights.find((item)=>item.teamNumber===team.teamNumber)?.seasonComparison;
    if(key==="qualRank")return ranking?.rank??null;
    if(key==="epaRank")return team.epa===null?null:1+epaTeams.filter((item)=>item.epa!==null&&item.epa>team.epa!).length;
    if(key==="teamNumber")return team.teamNumber;
    if(key==="qualRecord"){if(!ranking?.record)return null;const {wins,losses,ties}=ranking.record;const games=wins+losses+ties;return games?wins/games*1000000+wins*1000+ties:null;}
    if(key==="epa")return comparison?.currentEPA??team.epa;
    if(key==="epaShare")return team.epaContributionPercent;
    if(key==="auto")return comparison?.components.auto?.current??team.autoEpa;
    if(key==="teleop")return comparison?.components.teleop?.current??team.teleopEpa;
    if(key==="endgame")return comparison?.components.endgame?.current??team.endgameEpa;
    return residualDiagnostics.find((item)=>item.team.teamKey===team.teamKey)?.mean??null;
  };
  const sortedTeams=[...data.teams].sort((a,b)=>{
    for(const rule of sortRules){const av=sortValue(a,rule.key),bv=sortValue(b,rule.key);if(av===null||av===undefined){if(bv===null||bv===undefined)continue;return 1;}if(bv===null||bv===undefined)return -1;const result=typeof av==="string"&&typeof bv==="string"?av.localeCompare(bv):Number(av)-Number(bv);if(result!==0)return result*(rule.direction==="asc"?1:-1);}
    return a.teamNumber-b.teamNumber;
  });
  const sortLabels:Record<SortKey,string>={qualRank:"Qual Rank",epaRank:"EPA Rank",teamNumber:"Team Number",qualRecord:"Qual Record",epa:"EPA",epaShare:"Avg EPA Share",auto:"Auto",teleop:"Teleop",endgame:"Endgame",performance:"Performance"};
  const defaultSortDirection=(key:SortKey):"asc"|"desc"=>["epa","epaShare","auto","teleop","endgame","performance","qualRecord"].includes(key)?"desc":"asc";
  const changeSort=(key:SortKey,additive:boolean)=>setSortRules((current)=>{const existing=current.find((rule)=>rule.key===key);const nextDirection=existing?(existing.direction==="asc"?"desc":"asc"):defaultSortDirection(key);if(!additive)return [{key,direction:nextDirection}];if(!existing)return [...current,{key,direction:nextDirection}];return current.map((rule)=>rule.key===key?{...rule,direction:nextDirection}:rule);});
  const sortHeader=(key:SortKey)=>{const index=sortRules.findIndex((rule)=>rule.key===key);const rule=sortRules[index];return <button type="button" onClick={(event)=>changeSort(key,event.shiftKey)} title={index>=0?"Sort priority "+(index+1)+"; Shift-click to change secondary sorting":"Click to sort; Shift-click to add as a secondary sort"} className="inline-flex items-center justify-center gap-1 whitespace-nowrap text-center hover:text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--fv-brand)]"><span>{sortLabels[key]}</span>{rule?<span aria-hidden="true" className="inline-flex items-center gap-0.5">{rule.direction==="asc"?<ChevronUpIcon className="h-4 w-4"/>:<ChevronDownIcon className="h-4 w-4"/>}{index>0?<sup>{index+1}</sup>:null}</span>:<span aria-hidden="true" className="text-slate-300">↕</span>}</button>;};
  const movement=(items:typeof comparisons,empty:string)=><ol className="space-y-2">{items.length?items.map(({teamNumber,comparison})=><li key={teamNumber} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-0"><div className="min-w-0">{teamNumberLink(teamNumber)}<span className="ml-2 text-[10px] text-slate-400">{comparison.priorEvent.short_name ?? comparison.priorEvent.name}</span></div><div className="shrink-0 text-right"><span className="block text-[10px] text-slate-500">#{comparison.comparisonRank} of {comparison.comparisonSize}</span><strong className={"tabular-nums "+(comparison.change>=0?"text-emerald-700":"text-rose-700")}>{comparison.change>0?"+":""}{fmt(comparison.change)}</strong></div></li>):<li className="text-sm text-slate-500">{empty}</li>}</ol>;
  const residualList=(items:typeof residuals,empty:string)=><ol className="space-y-2">{items.length?items.map((item,index)=><li key={item.team.teamKey} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-0"><div className="min-w-0"><span className="mr-2 text-xs text-slate-400">#{index+1}</span>{teamNumberLink(item.team.teamNumber)}</div><strong className={"shrink-0 tabular-nums "+(item.mean>0?"text-emerald-700":"text-rose-700")}>{item.mean>0?"+":""}{fmt(item.mean)} pts</strong></li>):<li className="text-sm text-slate-500">{empty}</li>}</ol>;
  return <div className="space-y-5">
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-wide text-[var(--fv-brand)]">Event overview</p><h2 className="mt-1 text-lg font-bold text-slate-900">The competitive picture</h2><p className="mt-1 text-sm text-slate-500">Who is gaining ground, who is falling behind expectations, and where the model is being surprised.</p></div><span className="text-xs text-slate-500">{data.teams.length} teams · {completedMatches} scored matches represented</span></div>
      <div className="mt-4 rounded-lg bg-slate-50 p-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">At a glance</h3>
        <ul className="mt-2 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
          <li><span className="font-semibold text-slate-900">Qualification leader:</span> {qualificationLeader ? `Team ${qualificationLeader.team!.teamNumber} · rank ${qualificationLeader.ranking.rank}` : "Official rankings are not available yet."}</li>
          <li><span className="font-semibold text-slate-900">Highest available EPA:</span> {highestEpaTeam ? `Team ${highestEpaTeam.teamNumber} · ${fmt(highestEpaTeam.epa)} EPA` : "No team EPA estimates are available yet."}</li>
          <li><span className="font-semibold text-slate-900">Match coverage:</span> {completedMatches} scored matches represented; {data.collection.processedMatchCount} of {data.matchCount} scheduled matches processed for analysis.</li>
          <li><span className="font-semibold text-slate-900">Review signal:</span> {leadFinding ? leadFinding.title : "No findings currently meet the review thresholds."}</li>
        </ul>
      </div>
      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        <Panel title="EPA Change from Last Event" description="Every team is compared with its own most recent prior official event, regardless of whether that event was attended by other teams here."><div className="grid gap-4 sm:grid-cols-2"><div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-emerald-700">Largest EPA Change</p>{movement(improved,"No usable prior-event comparisons yet.")}</div><div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-rose-700">Smallest EPA Change</p>{movement(declined,"No usable prior-event comparisons yet.")}</div></div><p className="mt-3 text-[11px] leading-5 text-slate-500">{comparisons.length} of {data.teams.length} event teams have usable current and most-recent-prior-event EPA records. Others remain included in event standings and analysis. EPA is a predictive model estimate, not measured scoring improvement.</p></Panel>
        <Panel title="Outside the margin of error" description="Teams whose average alliance score residual is distinguishable from zero after accounting for sample size."><div className="grid gap-4 sm:grid-cols-2"><div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-emerald-700">Above prediction</p>{residualList(over,"No teams currently clear the positive uncertainty band.")}</div><div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-rose-700">Below prediction</p>{residualList(under,"No teams currently clear the negative uncertainty band.")}</div></div><p className="mt-3 text-[11px] leading-5 text-slate-500">Residual = actual alliance score − Statbotics predicted alliance score. Each observation belongs to the team&apos;s own alliance and includes its two alliance partners; it does not include the opposing alliance. The uncertainty margin uses a two-sided 95% t interval (minimum three scored samples). Alliance-level results cannot isolate one robot&apos;s contribution.</p></Panel>
      </div>
    </section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h3 className="text-base font-bold text-slate-900">Event standings and team performance</h3><p className="mt-1 text-xs text-slate-500">Qualification rank, current EPA standing, alliance contribution, component estimates, and performance against prediction.</p></div>
        <span className="text-xs text-slate-500">{data.teams.length} event teams</span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[1120px] table-fixed text-sm">
          
          <thead className="bg-white"><tr className="border-b text-[10px] uppercase tracking-wide text-slate-400">
            <th aria-sort={sortRules[0]?.key==="qualRank"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 py-2 text-center">{sortHeader("qualRank")}</th><th aria-sort={sortRules[0]?.key==="epaRank"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 text-center">{sortHeader("epaRank")}</th><th aria-sort={sortRules[0]?.key==="teamNumber"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 text-center">{sortHeader("teamNumber")}</th><th aria-sort={sortRules[0]?.key==="qualRecord"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 text-center">{sortHeader("qualRecord")}</th><th aria-sort={sortRules[0]?.key==="epa"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 text-center">{sortHeader("epa")}</th><th aria-sort={sortRules[0]?.key==="epaShare"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="hidden whitespace-nowrap px-1 text-center xl:table-cell">{sortHeader("epaShare")}</th><th aria-sort={sortRules[0]?.key==="auto"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="hidden whitespace-nowrap px-1 text-center xl:table-cell">{sortHeader("auto")}</th><th aria-sort={sortRules[0]?.key==="teleop"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="hidden whitespace-nowrap px-1 text-center xl:table-cell">{sortHeader("teleop")}</th><th aria-sort={sortRules[0]?.key==="endgame"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="hidden whitespace-nowrap px-1 text-center xl:table-cell">{sortHeader("endgame")}</th><th aria-sort={sortRules[0]?.key==="performance"?(sortRules[0].direction==="asc"?"ascending":"descending"):"none"} className="whitespace-nowrap px-1 text-center">{sortHeader("performance")}</th>
          </tr></thead>
          <tbody>{sortedTeams.map((team)=>{
            const ranking=rankings.find((item)=>item.team_key===team.teamKey);
            const epaRank=team.epa===null?null:1+epaTeams.filter((item)=>item.epa!==null&&item.epa>team.epa!).length;
            const comparison=insights.find((item)=>item.teamNumber===team.teamNumber)?.seasonComparison;
            const auto=comparison?.components.auto??null;
            const teleop=comparison?.components.teleop??null;
            const endgame=comparison?.components.endgame??null;
            const status=performanceStatus(team.teamKey);
            const trend=(change:number|null)=>change===null?<span aria-label="Previous event comparison unavailable" className="text-slate-400">—</span>:change===0?<span aria-label="No change since last event" className="text-slate-400">−</span>:<span aria-label={change>0?"Increased since last event":"Decreased since last event"} className={change>0?"text-emerald-600":"text-rose-600"}>{change>0?<ChevronUpIcon className="h-5 w-5"/>:<ChevronDownIcon className="h-5 w-5"/>}</span>;
            return <tr key={team.teamKey} className="border-b border-slate-100 last:border-0">
              <td className="whitespace-nowrap px-1 py-2 text-center font-bold tabular-nums">{ranking?.rank??"—"}</td>
              <td className="whitespace-nowrap px-1 text-center tabular-nums">{epaRank??"—"}</td>
              <th className="whitespace-nowrap px-1 text-center">{teamNumberLink(team.teamNumber)}</th>
              <td className="whitespace-nowrap px-1 text-center tabular-nums">{ranking?.record?ranking.record.wins+"–"+ranking.record.losses+"–"+ranking.record.ties:"—"}</td>
              <td className="whitespace-nowrap px-1 text-center font-semibold tabular-nums">{fmt(comparison?.currentEPA??team.epa)}</td>
              <td className="hidden whitespace-nowrap px-1 text-center tabular-nums xl:table-cell" title={`Based on ${team.epaContributionSamples} matches with complete pre-match EPA for all three alliance teams`}>{team.epaContributionPercent===null?"—":`${fmt(team.epaContributionPercent)}%`}<span className="block text-[9px] text-slate-400">n={team.epaContributionSamples}</span></td>
              <td className="hidden whitespace-nowrap px-1 text-center tabular-nums xl:table-cell"><span className="inline-flex items-center justify-center gap-1">{fmt(auto?.current??team.autoEpa)}{trend(auto?.change??null)}</span></td>
              <td className="px-2 text-right tabular-nums"><span className="inline-flex items-center justify-end gap-1">{fmt(teleop?.current??team.teleopEpa)}{trend(teleop?.change??null)}</span></td>
              <td className="px-2 text-right tabular-nums"><span className="inline-flex items-center justify-end gap-1">{fmt(endgame?.current??team.endgameEpa)}{trend(endgame?.change??null)}</span></td>
              <td className="whitespace-nowrap px-1 py-2 text-center"><span className={"inline-flex whitespace-nowrap rounded-full px-1.5 py-1 text-[9px] font-semibold "+status.tone}>{status.label}</span></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] leading-5 text-slate-500">Columns size to their contents without wrapping, and values are centered for consistency. EPA share and component columns are shown on extra-large screens to keep the table within narrower viewports. Click a column heading to sort by it; Shift-click additional headings to add secondary sort priorities. Click a selected heading again to reverse its direction. Component chevrons compare with the team&apos;s most recent preceding official event. Average EPA share is based on matches with complete pre-match EPA for all three alliance teams. Performance describes alliance score residuals versus Statbotics predictions and cannot isolate an individual robot.</p>
    </section>
    <Panel title="Prediction diagnostics" description="How well Statbotics predictions aligned with actual alliance scores and match winners in the loaded sample."><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><QualityMetric label="Mean absolute error" value={fmt(data.predictionStats.meanAbsoluteError)} unit="pts" detail="Average size of an alliance score miss"/><QualityMetric label="Root mean square error" value={fmt(data.predictionStats.rootMeanSquareError)} unit="pts" detail="Weights larger misses more heavily"/><QualityMetric label="Within ±25 points" value={data.predictionStats.allianceCount?(data.predictionStats.within25Count/data.predictionStats.allianceCount*100).toFixed(1)+"%":"—"} detail={data.predictionStats.within25Count+" of "+data.predictionStats.allianceCount+" alliance scores"}/><QualityMetric label="Winner accuracy" value={data.predictionStats.winPredictionAccuracy===null?"—":(data.predictionStats.winPredictionAccuracy*100).toFixed(1)+"%"} detail={data.predictionStats.winPredictionCount+" decided matches"}/></div><div className="mt-4 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-600">Prediction bias</p><p className="mt-1 text-xl font-black tabular-nums">{data.predictionStats.meanResidual===null?"—":(data.predictionStats.meanResidual>0?"+":"")+fmt(data.predictionStats.meanResidual)+" pts"}</p><p className="text-xs text-slate-500">Positive means predictions tended low; negative means predictions tended high. Sample residual SD: {fmt(predictionResidualSampleSd)} pts across {predictionResidualValues.length} alliance results.</p></div></Panel>
  </div>;
}


function ReviewQueue({data}:{data:EventAnalyticsResponse}) {
  const tabs:{id:"all"|MatchReviewFlag;label:string}[]=[
    {id:"all",label:"All flags"},
    {id:"model-upset",label:"Model upsets"},
    {id:"anomalous-score",label:"Anomalous scores"},
    {id:"large-residual",label:"Large residuals"},
    {id:"high-penalties",label:"High penalties"},
    {id:"high-alliance-epa",label:"High alliance EPA"},
  ];
  const [active,setActive]=useState<"all"|MatchReviewFlag>("all");
  const records=[...data.matches].map((record)=>({record,summary:buildMatchFlagSummary(data,record)}))
    .filter(({summary})=>summary.reviewFlags.length>0)
    .sort((a,b)=>{
      const at=a.record.match.time??a.record.match.actual_time??a.record.match.predicted_time;
      const bt=b.record.match.time??b.record.match.actual_time??b.record.match.predicted_time;
      if(at!==null&&at!==undefined&&bt!==null&&bt!==undefined&&at!==bt)return at-bt;
      const order=["qm","ef","qf","sf","f"];
      return order.indexOf(a.record.match.comp_level)-order.indexOf(b.record.match.comp_level)||a.record.match.set_number-b.record.match.set_number||a.record.match.match_number-b.record.match.match_number;
    });
  const visible=active==="all"?records:records.filter(({summary})=>summary.reviewFlags.includes(active));
  const counts=new Map(tabs.map((tab)=>[tab.id,tab.id==="all"?records.length:records.filter(({summary})=>summary.reviewFlags.some((flag)=>flag===tab.id)).length]));
  const flagReasons=(record:EventAnalyticsResponse["matches"][number],summary:MatchFlagSummary)=>{
    const reasons:string[]=[];
    const flags=record.flags;
    if(summary.modelUpset&&flags?.prediction&&flags.winner){
      const p=flags.prediction.red_win_probability;
      const favorite=flags.prediction.predicted_winner==="red"?"Red":"Blue";
      reasons.push(favorite+" was favored at "+Math.round(Math.max(p,1-p)*100)+"%, but "+(flags.winner==="red"?"Red":"Blue")+" won.");
    }
    for(const color of ["red","blue"] as const){
      for(const flag of flags?.alliances[color]??[]){
        const alliance=color==="red"?"Red":"Blue";
        if(flag.type==="anomalous-score"){
          const e=flag.evidence;
          reasons.push(alliance+" alliance residual "+(e.residual>0?"+":"")+fmt(e.residual)+" pts fell outside the phase baseline ("+(e.phase_median>0?"+":"")+fmt(e.phase_median)+" ± "+fmt(e.phase_margin)+" pts; n="+e.sample_size+").");
        }else if(flag.type==="large-score-delta"){
          const e=flag.evidence;
          reasons.push(alliance+" alliance score delta: "+(e.delta>0?"+":"")+fmt(e.delta)+" pts (absolute delta in the event-wide top decile; threshold "+fmt(e.event_threshold)+" pts).");
        }else if(flag.type==="high-penalties"){
          const e=flag.evidence;
          reasons.push(alliance+" alliance: "+e.penalty_points+" credited penalty points (above the alliance outlier threshold of "+fmt(e.event_threshold)+" points).");
        }else if(flag.type==="high-alliance-epa"){
          const e=flag.evidence;
          reasons.push(alliance+" alliance pre-match EPA: "+fmt(e.pre_match_alliance_epa)+" (top quartile; threshold "+fmt(e.event_threshold)+").");
        }
      }
    }
    return reasons;
  };
  return <Panel title="Suggested review" description="Flagged matches in event schedule order. Tabs group the matches by the reason they deserve a closer look; a match can appear in more than one group.">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">{records.length} flagged matches · {data.matches.length} matches evaluated</p><a href={"https://www.thebluealliance.com/event/"+data.event.key+"#matches"} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[var(--fv-brand)] hover:underline">Full event schedule ↗</a></div>
    <p className="mb-3 text-xs leading-5 text-slate-500">Anomalous Score uses an event- and match-phase baseline: actual-minus-predicted alliance residuals outside the median ± max(20 points, 3 × 1.4826 × MAD), with at least 8 usable alliance scores in that phase. Large Score Delta is alliance-specific: an absolute actual-minus-predicted score delta in the event-wide top decile, requiring at least 20 usable alliance scores. Model Upset means the pre-match favorite had at least 60% win probability and lost. These are review signals, not robot-level diagnoses.</p>
    <div role="tablist" aria-label="Review flags by type" className="no-scrollbar flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.filter((tab)=>tab.id==="all"||counts.get(tab.id)!>0).map((tab)=><button key={tab.id} type="button" role="tab" aria-selected={active===tab.id} onClick={()=>setActive(tab.id)} className={"shrink-0 border-b-2 px-3 py-2.5 text-xs font-semibold "+(active===tab.id?"border-[var(--fv-brand)] text-[var(--fv-brand-strong)]":"border-transparent text-slate-500 hover:text-slate-800")}>{tab.label} <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 tabular-nums text-slate-600">{counts.get(tab.id)}</span></button>)}
    </div>
    {!visible.length?<p className="py-8 text-center text-sm text-slate-500">No matches currently carry this flag.</p>:<div className="mt-3">
      <MatchAnalysisTable
        data={data}
        records={visible.map(({record})=>record)}
        playoff={visible.some(({record})=>record.match.comp_level!=="qm")}
        reviewReasons={new Map(visible.map(({record,summary})=>[record.match.key,flagReasons(record,summary)]))}
      />
    </div>}
  </Panel>;
}

function ResidualBars({residuals}:{residuals:{matchKey:string;matchLabel:string;color:string;teamKeys:string[];predicted:number|null;actual:number|null;residual:number|null}[]}) {
  const points=[...residuals].filter((item)=>item.residual!==null&&item.predicted!==null&&item.actual!==null).sort((a,b)=>Math.abs(b.residual??0)-Math.abs(a.residual??0)).slice(0,15);
  if (!points.length) return <p className="text-sm text-slate-500">No completed alliances with both a prediction and an actual score are available in the loaded sample.</p>;
  const maxAbs=Math.max(1,...points.map((item)=>Math.abs(item.residual??0)));
  const positive=points.filter((item)=>(item.residual??0)>0).length;
  const negative=points.filter((item)=>(item.residual??0)<0).length;
  return <div>
    <div className="mb-4 grid grid-cols-3 gap-2">
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-500">Alliances shown</p><p className="text-xl font-bold tabular-nums">{points.length}</p></div>
      <div className="rounded-lg bg-emerald-50 p-3"><p className="text-[11px] text-emerald-700">Above prediction</p><p className="text-xl font-bold tabular-nums text-emerald-800">{positive}</p></div>
      <div className="rounded-lg bg-rose-50 p-3"><p className="text-[11px] text-rose-700">Below prediction</p><p className="text-xl font-bold tabular-nums text-rose-800">{negative}</p></div>
    </div>
    <div className="mb-2 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500"><span>Largest differences first · actual score − predicted score</span><span>Bar length shows size of difference</span></div>
    <div className="space-y-3">
      {points.map((item)=> {
        const value=item.residual??0;
        const width=Math.abs(value)/maxAbs*100;
        return <a key={item.matchKey+item.color} href={`https://www.thebluealliance.com/match/${item.matchKey}`} target="_blank" rel="noreferrer" className="block rounded-lg border border-slate-100 p-3 transition-colors hover:border-slate-400 hover:bg-slate-50">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><span className="font-semibold text-slate-900">{item.matchLabel}</span><span className={`ml-2 text-xs font-semibold uppercase ${item.color==="red"?"text-rose-700":"text-blue-700"}`}>{item.color} alliance</span><p className="mt-0.5 text-xs text-slate-500"><span className={item.color==="red"?"font-semibold text-rose-700":"font-semibold text-blue-700"}>{item.teamKeys.map((key)=>key.replace(/^frc/i,"")).join(" · ")}</span></p></div>
            <span className={`text-sm font-bold tabular-nums ${value>=0?"text-emerald-700":"text-rose-700"}`}>{value>0?"+":""}{fmt(value)} pts</span>
          </div>
          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[11px] text-slate-500"><span className="text-right">Predicted {fmt(item.predicted)}</span><span>→</span><span>Actual {fmt(item.actual)}</span></div>
          <div className="mt-2 flex h-3 items-center rounded-full bg-slate-100">
            <div className="flex h-full w-1/2 justify-end"><div className={`h-full rounded-l-full ${value<0?"bg-rose-500":"bg-transparent"}`} style={{width:value<0?`${width}%`:"0%"}} /></div>
            <div className="h-5 w-px shrink-0 bg-slate-400" />
            <div className="flex h-full w-1/2"><div className={`h-full rounded-r-full ${value>0?"bg-emerald-500":"bg-transparent"}`} style={{width:value>0?`${width}%`:"0%"}} /></div>
          </div>
        </a>;
      })}
    </div>
    <p className="mt-3 text-xs text-slate-500">This ranks alliance-level score differences. It cannot identify which robot caused the difference.</p>
  </div>;
}
function PredictionQuality({stats,residualStats}:{stats:EventAnalyticsResponse["predictionStats"];residualStats:EventAnalyticsResponse["residualStats"]}) {
  const pct = (value:number|null) => value === null ? "—" : (value*100).toFixed(1) + "%";
  const within = stats.allianceCount ? stats.within25Count / stats.allianceCount : null;
  return <div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <QualityMetric label="Mean absolute error" value={fmt(stats.meanAbsoluteError)} unit="pts" detail="Average size of a score prediction miss" />
      <QualityMetric label="Root mean square error" value={fmt(stats.rootMeanSquareError)} unit="pts" detail="Penalizes large misses more heavily" />
      <QualityMetric label="Within ±25 points" value={pct(within)} detail={stats.within25Count + " of " + stats.allianceCount + " alliance scores"} />
      <QualityMetric label="Winner prediction accuracy" value={pct(stats.winPredictionAccuracy)} detail={stats.winPredictionCount + " matches with prediction and result"} />
    </div>
    <div className="mt-5 rounded-lg border border-slate-100 p-4">
      <h3 className="text-sm font-semibold text-slate-900">Prediction bias</h3>
      <p className="mt-1 text-xs text-slate-500">Mean residual = actual score − predicted score. Positive means predictions tended low; negative means predictions tended high.</p>
      <p className={"mt-2 text-2xl font-black tabular-nums " + ((stats.meanResidual ?? 0) >= 0 ? "text-emerald-700" : "text-rose-700")}>{stats.meanResidual === null ? "—" : (stats.meanResidual > 0 ? "+" : "") + fmt(stats.meanResidual) + " pts"}</p>
      <p className="mt-1 text-xs text-slate-500">Residual standard deviation: {fmt(residualStats.standardDeviation)} pts across {residualStats.sampleSize} alliance scores.</p>
    </div>
    <p className="mt-3 text-xs text-slate-500">Score metrics use alliances with both a Statbotics prediction and completed TBA score. Winner accuracy uses matches with a predicted red win probability and recorded winner. This describes this event&apos;s sample, not universal model accuracy.</p>
  </div>;
}
function QualityMetric({label,value,unit,detail}:{label:string;value:string;unit?:string;detail:string}) {
  return <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{value}{unit ? <span className="ml-1 text-sm font-semibold text-slate-500">{unit}</span> : null}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>;
}
function AlliancePatterns({findings}:{findings:ReviewFinding[]}) {
  if (!findings.length) return <p className="text-sm text-slate-500">No repeated three-team combinations with a notable average score residual have been identified yet.</p>;
  return <div className="space-y-3">{findings.map((finding)=><article key={finding.id} className="rounded-lg border border-slate-100 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-900">{finding.subject}</h3><span className="text-xs text-slate-500">{finding.sampleSize} matches</span></div>
    <p className="mt-1 text-sm text-slate-700">{finding.description}</p>
    <div className="mt-2 flex flex-wrap gap-2">{finding.evidence.map((item)=><span key={item} className="rounded-md bg-slate-50 px-2 py-1 text-xs tabular-nums text-slate-600">{item}</span>)}</div>
    <p className="mt-2 text-xs text-slate-500">{finding.suggestedAction}</p>
  </article>)}</div>;
}
