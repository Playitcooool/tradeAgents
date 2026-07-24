import { Cron } from "croner";

export const MARKET_TIME_ZONE = "America/New_York";

export const BRIEF_SCHEDULES = [
  { kind: "morning", expression: "0 8 * * 1-5" },
  { kind: "close", expression: "30 16 * * 1-5" },
] as const;

export type ScheduledBriefKind = (typeof BRIEF_SCHEDULES)[number]["kind"];

export interface BriefSchedulerOptions {
  run: (kind: ScheduledBriefKind) => Promise<void>;
  onError?: (error: unknown, kind: ScheduledBriefKind) => void;
  onOverlap?: (kind: ScheduledBriefKind) => void;
  paused?: boolean;
}

export interface BriefSchedulerStatus {
  kind: ScheduledBriefKind;
  expression: string;
  timezone: typeof MARKET_TIME_ZONE;
  running: boolean;
  busy: boolean;
  nextRun: string | null;
}

export class BriefScheduler {
  readonly #jobs: Array<{
    kind: ScheduledBriefKind;
    expression: string;
    cron: Cron;
  }>;

  constructor(options: BriefSchedulerOptions) {
    this.#jobs = BRIEF_SCHEDULES.map(({ kind, expression }) => {
      const cron = new Cron(
        expression,
        {
          name: `tradeagents-${kind}`,
          timezone: MARKET_TIME_ZONE,
          paused: options.paused ?? false,
          protect: () => options.onOverlap?.(kind),
          catch: (error) => options.onError?.(error, kind),
        },
        async () => options.run(kind),
      );
      return { kind, expression, cron };
    });
  }

  start(): void {
    for (const { cron } of this.#jobs) {
      if (!cron.isStopped()) cron.resume();
    }
  }

  pause(): void {
    for (const { cron } of this.#jobs) cron.pause();
  }

  stop(): void {
    for (const { cron } of this.#jobs) cron.stop();
  }

  status(from?: Date): BriefSchedulerStatus[] {
    return this.#jobs.map(({ kind, expression, cron }) => ({
      kind,
      expression,
      timezone: MARKET_TIME_ZONE,
      running: cron.isRunning(),
      busy: cron.isBusy(),
      nextRun: cron.nextRun(from)?.toISOString() ?? null,
    }));
  }
}

export function nextBriefRuns(from = new Date(), countPerSchedule = 2): BriefSchedulerStatus[] {
  return BRIEF_SCHEDULES.map(({ kind, expression }) => {
    const cron = new Cron(expression, {
      timezone: MARKET_TIME_ZONE,
      paused: true,
    });
    const nextRun = cron.nextRuns(countPerSchedule, from)[0] ?? null;
    cron.stop();
    return {
      kind,
      expression,
      timezone: MARKET_TIME_ZONE,
      running: false,
      busy: false,
      nextRun: nextRun?.toISOString() ?? null,
    };
  });
}
