import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqliteDatabase } from '../../platform/fs/sqlite.js';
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
          'CREATE TABLE IF NOT EXISTS send_receipts (id TEXT PRIMARY KEY, value TEXT NOT NULL);',
      );
    } catch (error) {
      db.close();
      throw error;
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

  sentText({ sessionId, turnId }: AgentSendReceipt): string | undefined {
    const row = this.open(false)
      ?.prepare(
        'SELECT value FROM events WHERE session_id = ? AND turn_id = ? ORDER BY cursor LIMIT 1',
      )
      .get(sessionId, turnId);
    const event = json<AgentEventData>(row);
    return event?.type === 'user-message' ? event.text : undefined;
  }

  cursor(sessionId: string): number {
    const row = this.open(false)
      ?.prepare('SELECT max(cursor) AS cursor FROM events WHERE session_id = ?')
      .get(sessionId);
    return (row?.cursor as number | null) ?? 0;
  }

  readEvents(sessionId: string, afterCursor: number): AgentEvent[] {
    const rows = this.open(false)
      ?.prepare(
        'SELECT cursor, turn_id, value FROM events WHERE session_id = ? AND cursor > ? ORDER BY cursor',
      )
      .all(sessionId, afterCursor);
    return (
      rows?.map((row) => ({
        cursor: row.cursor as number,
        sessionId,
        turnId: row.turn_id as string,
        data: json<AgentEventData>(row)!,
      })) ?? []
    );
  }

  append(sessionId: string, turnId: string, data: AgentEventData): void {
    this.open(true)!
      .prepare('INSERT INTO events (session_id, turn_id, value) VALUES (?, ?, ?)')
      .run(sessionId, turnId, JSON.stringify(data));
  }
}
