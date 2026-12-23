import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSchema } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'shopsphere-store.json');

const EMPTY_DB: DatabaseSchema = {
  users: [],
  sessions: [],
  otps: [],
  orders: [],
  emails: [],
};

let cache: DatabaseSchema | null = null;

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function readDb(): DatabaseSchema {
  if (cache) {
    return cache;
  }
  ensureDir();
  if (!fs.existsSync(DB_FILE)) {
    const initial: DatabaseSchema = structuredClone(EMPTY_DB);
    writeDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    cache = {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      otps: Array.isArray(parsed.otps) ? parsed.otps : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      emails: Array.isArray(parsed.emails) ? parsed.emails : [],
    };
    return cache;
  } catch {
    const recovered: DatabaseSchema = structuredClone(EMPTY_DB);
    writeDb(recovered);
    return recovered;
  }
}

export function writeDb(next: DatabaseSchema): void {
  ensureDir();
  const tempFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tempFile, DB_FILE);
  cache = next;
}

export function mutateDb<T>(updater: (db: DatabaseSchema) => T): T {
  const db = readDb();
  const result = updater(db);
  writeDb(db);
  return result;
}
