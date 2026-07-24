import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import {
  articleSchema,
  agentFindingSchema,
  eventSchema,
  recommendationSchema,
  type AgentFinding,
  type Article,
  type MarketEvent,
  type Recommendation,
} from "../domain/index.js";

export interface RunRecord {
  id: string;
  kind: string;
  status: "running" | "complete" | "partial" | "failed";
  startedAt: string;
  completedAt?: string;
  manifest: Record<string, unknown>;
}

export class TradeAgentsStore {
  readonly db: Database.Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(path), 0o700);
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    chmodSync(path, 0o600);
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = `${path}${suffix}`;
      if (existsSync(sidecar)) chmodSync(sidecar, 0o600);
    }
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS articles (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        published_at TEXT NOT NULL,
        retrieved_at TEXT NOT NULL,
        canonical_url TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS articles_provider_url
        ON articles(provider, canonical_url);
      CREATE INDEX IF NOT EXISTS articles_published_at
        ON articles(published_at);
      CREATE TABLE IF NOT EXISTS market_events (
        id TEXT PRIMARY KEY,
        occurred_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS market_events_updated_at
        ON market_events(updated_at);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        manifest_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agent_findings (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id),
        event_id TEXT NOT NULL REFERENCES market_events(id),
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS recommendations (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id),
        event_id TEXT NOT NULL REFERENCES market_events(id),
        ticker TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_locks (
        name TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        acquired_at_ms INTEGER NOT NULL
      );
      INSERT OR IGNORE INTO schema_migrations(version, applied_at)
        VALUES (1, datetime('now'));
    `);
  }

  upsertArticles(articles: readonly Article[]): number {
    const statement = this.db.prepare(`
      INSERT INTO articles(
        id, provider, published_at, retrieved_at, canonical_url, payload_json
      ) VALUES (
        @id, @provider, @publishedAt, @retrievedAt, @canonicalUrl, @payload
      )
      ON CONFLICT(id) DO UPDATE SET
        retrieved_at = excluded.retrieved_at,
        payload_json = excluded.payload_json
    `);
    const insertMany = this.db.transaction((items: readonly Article[]) => {
      let changes = 0;
      for (const raw of items) {
        const article = articleSchema.parse(raw);
        const result = statement.run({
          id: article.id,
          provider: article.provider,
          publishedAt: article.publishedAt,
          retrievedAt: article.retrievedAt,
          canonicalUrl: article.canonicalUrl,
          payload: JSON.stringify(article),
        });
        changes += result.changes;
      }
      return changes;
    });
    return insertMany(articles);
  }

  listArticles(options: {
    since?: string;
    ticker?: string;
    limit?: number;
  } = {}): Article[] {
    const clauses: string[] = [];
    const parameters: Record<string, string | number> = {
      limit: options.limit ?? 1_000,
    };
    if (options.since !== undefined) {
      clauses.push("published_at >= @since");
      parameters["since"] = options.since;
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM articles ${where}
         ORDER BY published_at DESC LIMIT @limit`,
      )
      .all(parameters) as Array<{ payload_json: string }>;
    const articles = rows.map((row) =>
      articleSchema.parse(JSON.parse(row.payload_json)),
    );
    const ticker = options.ticker?.toUpperCase();
    return ticker === undefined
      ? articles
      : articles.filter((article) => article.tickers.includes(ticker));
  }

  getArticlesByIds(ids: readonly string[]): Article[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM articles WHERE id IN (${placeholders})`,
      )
      .all(...ids) as Array<{ payload_json: string }>;
    const byId = new Map(
      rows.map((row) => {
        const article = articleSchema.parse(JSON.parse(row.payload_json));
        return [article.id, article] as const;
      }),
    );
    return ids.flatMap((id) => {
      const article = byId.get(id);
      return article === undefined ? [] : [article];
    });
  }

  upsertEvents(events: readonly MarketEvent[]): number {
    const statement = this.db.prepare(`
      INSERT INTO market_events(id, occurred_at, updated_at, payload_json)
      VALUES (@id, @occurredAt, @updatedAt, @payload)
      ON CONFLICT(id) DO UPDATE SET
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `);
    const insertMany = this.db.transaction((items: readonly MarketEvent[]) => {
      let changes = 0;
      for (const raw of items) {
        const event = eventSchema.parse(raw);
        changes += statement.run({
          id: event.id,
          occurredAt: event.occurredAt,
          updatedAt: event.updatedAt,
          payload: JSON.stringify(event),
        }).changes;
      }
      return changes;
    });
    return insertMany(events);
  }

  listEvents(since?: string): MarketEvent[] {
    const rows = (
      since === undefined
        ? this.db
            .prepare(
              "SELECT payload_json FROM market_events ORDER BY occurred_at DESC",
            )
            .all()
        : this.db
            .prepare(
              `SELECT payload_json FROM market_events
               WHERE occurred_at >= ? ORDER BY occurred_at DESC`,
            )
            .all(since)
    ) as Array<{ payload_json: string }>;
    return rows.map((row) => eventSchema.parse(JSON.parse(row.payload_json)));
  }

  saveRun(run: RunRecord): void {
    this.db
      .prepare(
        `INSERT INTO runs(
          id, kind, status, started_at, completed_at, manifest_json
        ) VALUES (@id, @kind, @status, @startedAt, @completedAt, @manifest)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          completed_at = excluded.completed_at,
          manifest_json = excluded.manifest_json`,
      )
      .run({
        id: run.id,
        kind: run.kind,
        status: run.status,
        startedAt: run.startedAt,
        completedAt: run.completedAt ?? null,
        manifest: JSON.stringify(run.manifest),
      });
  }

  saveFinding(finding: AgentFinding): void {
    const validated = agentFindingSchema.parse(finding);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO agent_findings(id, run_id, event_id, payload_json)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        validated.id,
        validated.runId,
        validated.eventId,
        JSON.stringify(validated),
      );
  }

  saveRecommendation(recommendation: Recommendation): void {
    const validated = recommendationSchema.parse(recommendation);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO recommendations(
          id, run_id, event_id, ticker, payload_json
        ) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        validated.id,
        validated.runId,
        validated.eventId,
        validated.ticker,
        JSON.stringify(validated),
      );
  }

  acquireRunLock(
    name: string,
    owner: string,
    staleAfterMs = 2 * 60 * 60 * 1_000,
    now = Date.now(),
  ): boolean {
    const acquire = this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM run_locks WHERE acquired_at_ms < ?")
        .run(now - staleAfterMs);
      return (
        this.db
          .prepare(
            `INSERT OR IGNORE INTO run_locks(name, owner, acquired_at_ms)
             VALUES (?, ?, ?)`,
          )
          .run(name, owner, now).changes === 1
      );
    });
    return acquire();
  }

  releaseRunLock(name: string, owner: string): boolean {
    return (
      this.db
        .prepare("DELETE FROM run_locks WHERE name = ? AND owner = ?")
        .run(name, owner).changes === 1
    );
  }
}
