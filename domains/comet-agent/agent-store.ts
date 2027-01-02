import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqliteDatabase } from '../../platform/fs/sqlite.js';
import { protectAgentPreview } from '../../platform/agent/agent-content.js';
import { isProcessGone } from '../../platform/process/process-identity.js';
import type {
  AgentEvent,
  AgentEventData,
  AgentSession,
  AgentSendReceipt,
  AgentSettings,
  AgentTurn,
} from './types.js';

export const initialSettings: AgentSettings = { enabled: false, defaultConnection: null };

function json<T>(row: Record<string, unknown> | undefined): T | undefined {
  return row ? (JSON.parse(row.value as string) as T) : undefined;
}

export class AgentStore {
  private readonly file: string;
  private database?: DatabaseSync;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'agent.sqlite');
  }

  private open(create: boolean): DatabaseSync | undefined {
    if (this.database) return this.database;
    if (!create && !existsSync(this.file)) return undefined;
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const db = openSqliteDatabase(this.file, { timeout: 5_000 });
    try {
      db.exec(
        'CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, value TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, value TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS turn_connections (id INTEGER PRIMARY KEY, turn_id TEXT NOT NULL, pid INTEGER NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS events (cursor INTEGER PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT NOT NULL, value TEXT NOT NULL);' +
          'CREATE INDEX IF NOT EXISTS agent_session_events ON events (session_id, cursor);' +
          "CREATE INDEX IF NOT EXISTS agent_commands ON events(session_id,cursor) WHERE json_extract(value,'$.type')='commands';" +
          'CREATE TABLE IF NOT EXISTS agent_messages (session_id TEXT NOT NULL,cursor INTEGER NOT NULL,value TEXT NOT NULL,folded TEXT NOT NULL,indexed_through INTEGER NOT NULL,PRIMARY KEY(session_id,cursor));' +
          'CREATE TABLE IF NOT EXISTS send_receipts (id TEXT PRIMARY KEY, value TEXT NOT NULL);',
      );
    } catch (error) {
      db.close();
      throw error;
    }
    if (
      !db
        .prepare('PRAGMA table_info(events)')
        .all()
        .some((column) => column.name === 'recorded_at')
    ) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (
          !db
            .prepare('PRAGMA table_info(events)')
            .all()
            .some((column) => column.name === 'recorded_at')
        )
          db.exec('ALTER TABLE events ADD COLUMN recorded_at INTEGER');
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        db.close();
        throw error;
      }
    }
    this.database = db;
    return db;
  }

  close(): void {
    this.database?.close();
    this.database = undefined;
  }

  transaction<T>(operation: () => T): T {
    const db = this.open(true)!;
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  attach(turnId: string): number {
    const result = this.open(true)!
      .prepare('INSERT INTO turn_connections(turn_id, pid) VALUES (?, ?)')
      .run(turnId, process.pid);
    return Number(result.lastInsertRowid);
  }

  detach(id: number): void {
    this.open(true)!.prepare('DELETE FROM turn_connections WHERE id = ?').run(id);
  }

  hasConnection(turnId?: string): boolean {
    const db = this.open(false);
    if (!db) return false;
    const rows = turnId
      ? db.prepare('SELECT pid FROM turn_connections WHERE turn_id = ?').all(turnId)
      : db.prepare('SELECT DISTINCT pid FROM turn_connections').all();
    return rows.some(({ pid }) => pid === process.pid || !isProcessGone(Number(pid)));
  }

  settings(): AgentSettings {
    return (
      json(this.open(false)?.prepare('SELECT value FROM settings WHERE id = 1').get()) ??
      initialSettings
    );
  }

  saveSettings(settings: AgentSettings): void {
    this.open(true)!
      .prepare('INSERT OR REPLACE INTO settings VALUES (1, ?)')
      .run(JSON.stringify(settings));
  }

  session(id: string): AgentSession | undefined {
    return json(this.open(false)?.prepare('SELECT value FROM sessions WHERE id = ?').get(id));
  }

  sessions(): AgentSession[] {
    return (
      this.open(false)
        ?.prepare('SELECT value FROM sessions ORDER BY rowid DESC')
        .all()
        .map((row) => json<AgentSession>(row)!) ?? []
    );
  }

  saveSession(session: AgentSession): void {
    this.open(true)!
      .prepare(
        'INSERT INTO sessions VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
      )
      .run(session.id, JSON.stringify(session));
  }

  deleteSession(id: string): void {
    const db = this.open(true)!;
    db.prepare('DELETE FROM agent_messages WHERE session_id = ?').run(id);
    db.prepare('DELETE FROM events WHERE session_id = ?').run(id);
    db.prepare(
      "DELETE FROM turn_connections WHERE turn_id IN (SELECT id FROM turns WHERE json_extract(value, '$.sessionId') = ?)",
    ).run(id);
    db.prepare("DELETE FROM turns WHERE json_extract(value, '$.sessionId') = ?").run(id);
    db.prepare("DELETE FROM send_receipts WHERE json_extract(value, '$.sessionId') = ?").run(id);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  turn(id: string): AgentTurn | undefined {
    return json(this.open(false)?.prepare('SELECT value FROM turns WHERE id = ?').get(id));
  }

  saveTurn(turn: AgentTurn): void {
    this.open(true)!
      .prepare('INSERT OR REPLACE INTO turns VALUES (?, ?)')
      .run(turn.id, JSON.stringify(turn));
  }

  sendReceipt(id: string): AgentSendReceipt | undefined {
    return json(this.open(false)?.prepare('SELECT value FROM send_receipts WHERE id = ?').get(id));
  }

  saveSendReceipt(id: string, receipt: AgentSendReceipt): void {
    this.open(true)!
      .prepare('INSERT INTO send_receipts VALUES (?, ?)')
      .run(id, JSON.stringify(receipt));
  }

  sentMessage({ sessionId, turnId }: AgentSendReceipt) {
    const row = this.open(false)
      ?.prepare(
        'SELECT value FROM events WHERE session_id = ? AND turn_id = ? ORDER BY cursor LIMIT 1',
      )
      .get(sessionId, turnId);
    const event = json<AgentEventData>(row);
    return event?.type === 'user-message' ? event : undefined;
  }

  cursor(sessionId: string): number {
    const row = this.open(false)
      ?.prepare('SELECT max(cursor) AS cursor FROM events WHERE session_id = ?')
      .get(sessionId);
    return (row?.cursor as number | null) ?? 0;
  }

  history(sessionId: string, before: number) {
    const starts =
      this.open(false)
        ?.prepare(
          'SELECT min(cursor) AS first FROM events WHERE session_id=? AND cursor < ? GROUP BY turn_id ORDER BY first DESC LIMIT 21',
        )
        .all(sessionId, before) ?? [];
    const first = Number(starts[Math.min(19, starts.length - 1)]?.first ?? before);
    const commands =
      before === Number.MAX_SAFE_INTEGER
        ? json<Extract<AgentEventData, { type: 'commands' }>>(
            this.open(false)
              ?.prepare(
                "SELECT value FROM events WHERE session_id=? AND json_extract(value,'$.type')='commands' ORDER BY cursor DESC LIMIT 1",
              )
              .get(sessionId),
          )
        : undefined;
    return {
      events: this.readEvents(sessionId, first - 1, before),
      hasMore: starts.length > 20,
      ...(commands && { commands: commands.commands }),
    };
  }

  // Index each finished turn in the same transaction as its terminal event.
  // A live search or an old database can also need the last streamed block rebuilt.
  private refreshMessages(sessionId: string) {
    const db = this.open(false)!;
    const tail = db
      .prepare(
        'SELECT cursor,indexed_through FROM agent_messages WHERE session_id=? ORDER BY cursor DESC LIMIT 1',
      )
      .get(sessionId);
    const through = this.cursor(sessionId);
    if (Number(tail?.indexed_through ?? 0) === through) return;
    const insert = db.prepare(
      'INSERT OR REPLACE INTO agent_messages(session_id,cursor,value,folded,indexed_through) VALUES(?,?,?,?,?)',
    );
    for (const item of this.transcript(sessionId, Number(tail?.cursor ?? 1)))
      insert.run(sessionId, item.cursor, JSON.stringify(item), item.text.toLowerCase(), through);
  }

  search(sessionId: string, query: string, before: number, limit: number) {
    const db = this.open(false);
    if (!db) return [];
    const last = db
      .prepare(
        'SELECT indexed_through FROM agent_messages WHERE session_id=? ORDER BY cursor DESC LIMIT 1',
      )
      .get(sessionId);
    if (Number(last?.indexed_through ?? 0) !== this.cursor(sessionId))
      this.transaction(() => this.refreshMessages(sessionId));
    return db
      .prepare(
        'SELECT value FROM agent_messages WHERE session_id=? AND cursor<? AND instr(folded,?)>0 ORDER BY cursor DESC LIMIT ?',
      )
      .all(sessionId, before, query.toLowerCase(), limit)
      .map((row) => json<ReturnType<AgentStore['transcript']>[number]>(row)!);
  }

  sessionStorage(sessionId: string) {
    const db = this.open(false)!;
    const row = db
      .prepare(
        `SELECT count(*) AS events, coalesce(sum(length(CAST(value AS BLOB))),0) AS bytes FROM events WHERE session_id=?`,
      )
      .get(sessionId)!;
    const index = db
      .prepare(
        `SELECT coalesce(sum(length(CAST(value AS BLOB))+length(CAST(folded AS BLOB))),0) AS bytes FROM agent_messages WHERE session_id=?`,
      )
      .get(sessionId)!;
    return {
      events: Number(row.events),
      eventBytes: Number(row.bytes),
      indexBytes: Number(index.bytes),
    };
  }

  transcript(sessionId: string, start = 1) {
    const rows: {
      cursor: number;
      text: string;
      type: 'message' | 'user-message';
      steering?: boolean;
    }[] = [];
    const db = this.open(false);
    if (!db) return rows;
    let previous: string | undefined;
    const query = db.prepare(`SELECT cursor,turn_id,json_extract(value,'$.type') AS kind,
      json_extract(value,'$.messageId') AS message_id,json_extract(value,'$.text') AS text,
      json_extract(value,'$.steering') AS steering FROM events WHERE session_id=? AND cursor>=? ORDER BY cursor`);
    for (const row of query.iterate(sessionId, start)) {
      if (row.kind === 'usage' || row.kind === 'commands' || row.kind === 'session-config')
        continue;
      if ((row.kind !== 'message' && row.kind !== 'user-message') || typeof row.text !== 'string') {
        previous = undefined;
        continue;
      }
      const key = JSON.stringify([row.turn_id, row.message_id]);
      if (row.kind === 'message' && previous === key) rows[rows.length - 1].text += row.text;
      else
        rows.push({
          cursor: Number(row.cursor),
          text: row.text,
          type: row.kind,
          ...(row.steering ? { steering: true } : {}),
        });
      previous = row.kind === 'message' ? key : undefined;
    }
    return rows;
  }

  readEvents(
    sessionId: string,
    afterCursor: number,
    before = Number.MAX_SAFE_INTEGER,
  ): AgentEvent[] {
    const rows = this.open(false)
      ?.prepare(
        'SELECT cursor, turn_id, value, recorded_at FROM events WHERE session_id = ? AND cursor > ? AND cursor < ? ORDER BY cursor',
      )
      .all(sessionId, afterCursor, before);
    return (
      rows?.map((row) => {
        const data = protectAgentPreview(json<AgentEventData>(row)!);
        const turn =
          data.type === 'user-message' && !data.steering
            ? this.turn(String(row.turn_id))
            : undefined;
        return {
          cursor: row.cursor as number,
          ...(typeof row.recorded_at === 'number' && { recordedAt: row.recorded_at }),
          sessionId,
          turnId: row.turn_id as string,
          ...(turn && {
            turnSettings: {
              model: turn.model,
              executionScope: turn.executionScope,
              reasoningEffort: turn.reasoningEffort,
            },
          }),
          data,
        };
      }) ?? []
    );
  }

  append(sessionId: string, turnId: string, data: AgentEventData): void {
    this.open(true)!
      .prepare('INSERT INTO events (session_id, turn_id, value, recorded_at) VALUES (?, ?, ?, ?)')
      .run(sessionId, turnId, JSON.stringify(protectAgentPreview(data)), Date.now());
    if (data.type === 'terminal') this.refreshMessages(sessionId);
  }
}
