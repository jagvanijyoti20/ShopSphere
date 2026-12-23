import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuthEventRecord,
  EmailMessageRecord,
  OrderItem,
  OrderRecord,
  OrderStatus,
  OtpPurpose,
  OtpRecord,
  PaymentMethod,
  SessionRecord,
  ShippingAddress,
  UserRecord,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'shopsphere.db');
const LEGACY_JSON_PATH = path.join(DATA_DIR, 'shopsphere-store.json');

let instance: DatabaseSync | null = null;

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      user_agent TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE,
      purpose TEXT NOT NULL,
      target_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_lookup ON otp_codes(email, purpose, target_id, consumed_at);

    CREATE TABLE IF NOT EXISTS auth_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      email TEXT NOT NULL COLLATE NOCASE,
      event_type TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_events_user ON auth_events(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS wishlist_items (
      user_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE,
      items_json TEXT NOT NULL,
      address_json TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      coupon_code TEXT,
      subtotal INTEGER NOT NULL,
      mrp_total INTEGER NOT NULL,
      coupon_discount INTEGER NOT NULL,
      shipping_fee INTEGER NOT NULL,
      total INTEGER NOT NULL,
      status TEXT NOT NULL,
      otp_verified INTEGER NOT NULL DEFAULT 0,
      otp_verified_at TEXT,
      email_delivery_mode TEXT NOT NULL,
      estimated_delivery TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      recipient_email TEXT NOT NULL COLLATE NOCASE,
      recipient_name TEXT NOT NULL,
      subject TEXT NOT NULL,
      category TEXT NOT NULL,
      body_text TEXT NOT NULL,
      otp_code TEXT NOT NULL,
      order_number TEXT,
      order_total INTEGER,
      item_summary_json TEXT,
      delivery_mode TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_emails_recipient ON emails(recipient_email, created_at DESC);
  `);
}

function migrateLegacyJsonIfNeeded(db: DatabaseSync): void {
  if (!fs.existsSync(LEGACY_JSON_PATH)) {
    return;
  }
  const existingUsers = db.prepare('SELECT COUNT(*) as count FROM users').get() as
    | { count: number }
    | undefined;
  if (existingUsers && Number(existingUsers.count) > 0) {
    return;
  }

  try {
    const raw = fs.readFileSync(LEGACY_JSON_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      users?: Array<{
        id: string;
        name: string;
        email: string;
        phone: string;
        passwordHash: string;
        passwordSalt: string;
        emailVerified: boolean;
        createdAt: string;
        wishlist?: string[];
      }>;
      orders?: OrderRecord[];
      emails?: EmailMessageRecord[];
    };

    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users
        (id, name, email, phone, password_hash, password_salt, email_verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertWish = db.prepare(
      'INSERT OR IGNORE INTO wishlist_items (user_id, product_id, created_at) VALUES (?, ?, ?)'
    );
    const insertOrder = db.prepare(`
      INSERT OR IGNORE INTO orders
        (id, order_number, user_id, email, items_json, address_json, payment_method, coupon_code,
         subtotal, mrp_total, coupon_discount, shipping_fee, total, status, otp_verified, otp_verified_at,
         email_delivery_mode, estimated_delivery, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEmail = db.prepare(`
      INSERT OR IGNORE INTO emails
        (id, recipient_email, recipient_name, subject, category, body_text, otp_code,
         order_number, order_total, item_summary_json, delivery_mode, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const u of parsed.users || []) {
      insertUser.run(
        u.id,
        u.name,
        u.email.toLowerCase(),
        u.phone,
        u.passwordHash,
        u.passwordSalt,
        u.emailVerified ? 1 : 0,
        u.createdAt,
        u.createdAt
      );
      for (const pid of u.wishlist || []) {
        insertWish.run(u.id, pid, u.createdAt);
      }
    }
    for (const o of parsed.orders || []) {
      insertOrder.run(
        o.id,
        o.orderNumber,
        o.userId,
        o.email.toLowerCase(),
        JSON.stringify(o.items),
        JSON.stringify(o.address),
        o.paymentMethod,
        o.couponCode ?? null,
        o.subtotal,
        o.mrpTotal,
        o.couponDiscount,
        o.shippingFee,
        o.total,
        o.status,
        o.otpVerified ? 1 : 0,
        o.otpVerifiedAt ?? null,
        o.emailDeliveryMode,
        o.estimatedDelivery,
        o.createdAt
      );
    }
    for (const e of parsed.emails || []) {
      insertEmail.run(
        e.id,
        e.recipientEmail.toLowerCase(),
        e.recipientName,
        e.subject,
        e.category,
        e.bodyText,
        e.otpCode,
        e.orderNumber ?? null,
        e.orderTotal ?? null,
        e.itemSummary ? JSON.stringify(e.itemSummary) : null,
        e.deliveryMode,
        e.read ? 1 : 0,
        e.createdAt
      );
    }
  } catch {
    // Skip legacy migration if JSON is unreadable
  }
}

export function getDb(): DatabaseSync {
  if (instance) {
    return instance;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(DB_PATH);
  initSchema(db);
  migrateLegacyJsonIfNeeded(db);
  instance = db;
  return db;
}

// ---------- Wishlist Helpers ----------
export function getUserWishlist(userId: string): string[] {
  const rows = getDb()
    .prepare('SELECT product_id FROM wishlist_items WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Array<{ product_id: string }>;
  return rows.map((r) => r.product_id);
}

export function toggleWishlistItem(userId: string, productId: string): string[] {
  const db = getDb();
  const exists = db
    .prepare('SELECT 1 FROM wishlist_items WHERE user_id = ? AND product_id = ?')
    .get(userId, productId);
  if (exists) {
    db.prepare('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?').run(
      userId,
      productId
    );
  } else {
    db.prepare('INSERT INTO wishlist_items (user_id, product_id, created_at) VALUES (?, ?, ?)').run(
      userId,
      productId,
      new Date().toISOString()
    );
  }
  return getUserWishlist(userId);
}

// ---------- User Helpers ----------
function mapUserRow(row: Record<string, unknown>): UserRecord {
  const id = String(row.id);
  return {
    id,
    name: String(row.name),
    email: String(row.email),
    phone: String(row.phone),
    passwordHash: String(row.password_hash),
    passwordSalt: String(row.password_salt),
    emailVerified: Number(row.email_verified) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : undefined,
    failedLoginAttempts: Number(row.failed_login_attempts || 0),
    lockedUntil: row.locked_until ? String(row.locked_until) : undefined,
    wishlist: getUserWishlist(id),
  };
}

export function findUserByEmail(email: string): UserRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase());
  return row ? mapUserRow(row) : null;
}

export function findUserById(userId: string): UserRecord | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId);
  return row ? mapUserRow(row) : null;
}

export function upsertUnverifiedUser(params: {
  id: string;
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  passwordSalt: string;
  isExisting: boolean;
}): UserRecord {
  const now = new Date().toISOString();
  const normalizedEmail = params.email.trim().toLowerCase();
  const db = getDb();

  if (params.isExisting) {
    db.prepare(`
      UPDATE users
      SET name = ?, phone = ?, password_hash = ?, password_salt = ?, updated_at = ?
      WHERE id = ?
    `).run(params.name, params.phone, params.passwordHash, params.passwordSalt, now, params.id);
  } else {
    db.prepare(`
      INSERT INTO users
        (id, name, email, phone, password_hash, password_salt, email_verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      params.id,
      params.name,
      normalizedEmail,
      params.phone,
      params.passwordHash,
      params.passwordSalt,
      now,
      now
    );
  }

  return findUserById(params.id)!;
}

export function markUserVerified(userId: string): UserRecord | null {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      'UPDATE users SET email_verified = 1, last_login_at = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
    )
    .run(now, now, userId);
  return findUserById(userId);
}

export function recordLoginSuccess(userId: string): UserRecord | null {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      'UPDATE users SET last_login_at = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
    )
    .run(now, now, userId);
  return findUserById(userId);
}

export function recordLoginFailure(userId: string, maxAttempts: number, lockDurationMs: number): {
  attempts: number;
  lockedUntil?: string;
} {
  const db = getDb();
  const row = db
    .prepare('SELECT failed_login_attempts FROM users WHERE id = ?')
    .get(userId) as { failed_login_attempts: number } | undefined;
  const attempts = Number(row?.failed_login_attempts || 0) + 1;
  const lockedUntil =
    attempts >= maxAttempts ? new Date(Date.now() + lockDurationMs).toISOString() : undefined;
  db.prepare(
    'UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?'
  ).run(attempts, lockedUntil ?? null, new Date().toISOString(), userId);
  return { attempts, lockedUntil };
}

export function updateUserPassword(userId: string, passwordHash: string, passwordSalt: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
    )
    .run(passwordHash, passwordSalt, now, userId);
}

export function updateUserProfile(userId: string, name: string, phone: string): UserRecord | null {
  const now = new Date().toISOString();
  getDb()
    .prepare('UPDATE users SET name = ?, phone = ?, updated_at = ? WHERE id = ?')
    .run(name, phone, now, userId);
  return findUserById(userId);
}

// ---------- Session Helpers ----------
export function insertSession(params: {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  userAgent?: string;
}): void {
  const now = new Date().toISOString();
  const db = getDb();
  // Prune expired sessions
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.id,
    params.userId,
    params.tokenHash,
    params.expiresAt,
    now,
    now,
    params.userAgent ? params.userAgent.slice(0, 180) : null
  );
}

export function findSessionByTokenHash(tokenHash: string): SessionRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM sessions WHERE token_hash = ?')
    .get(tokenHash);
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tokenHash: String(row.token_hash),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    lastSeenAt: String(row.last_seen_at),
    userAgent: row.user_agent ? String(row.user_agent) : undefined,
  };
}

export function touchSession(sessionId: string): void {
  getDb()
    .prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .run(new Date().toISOString(), sessionId);
}

export function deleteSessionByTokenHash(tokenHash: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteAllSessionsForUser(userId: string): number {
  const result = getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(result.changes);
}

export function countActiveSessionsForUser(userId: string): number {
  const now = new Date().toISOString();
  const row = getDb()
    .prepare('SELECT COUNT(*) as count FROM sessions WHERE user_id = ? AND expires_at > ?')
    .get(userId, now) as { count: number } | undefined;
  return Number(row?.count || 0);
}

// ---------- OTP Helpers ----------
export function replaceActiveOtp(params: {
  id: string;
  email: string;
  purpose: OtpPurpose;
  targetId: string;
  codeHash: string;
  expiresAt: string;
  maxAttempts: number;
}): void {
  const db = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  db.prepare(
    'DELETE FROM otp_codes WHERE email = ? AND purpose = ? AND target_id = ? AND consumed_at IS NULL'
  ).run(normalizedEmail, params.purpose, params.targetId);
  db.prepare(`
    INSERT INTO otp_codes
      (id, email, purpose, target_id, code_hash, expires_at, attempts, max_attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    params.id,
    normalizedEmail,
    params.purpose,
    params.targetId,
    params.codeHash,
    params.expiresAt,
    params.maxAttempts,
    new Date().toISOString()
  );
}

export function findActiveOtp(
  email: string,
  purpose: OtpPurpose,
  targetId: string
): OtpRecord | null {
  const row = getDb()
    .prepare(`
      SELECT * FROM otp_codes
      WHERE email = ? AND purpose = ? AND target_id = ? AND consumed_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1
    `)
    .get(email.trim().toLowerCase(), purpose, targetId);
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    purpose: String(row.purpose) as OtpPurpose,
    targetId: String(row.target_id),
    codeHash: String(row.code_hash),
    expiresAt: String(row.expires_at),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    consumedAt: row.consumed_at ? String(row.consumed_at) : undefined,
    createdAt: String(row.created_at),
  };
}

export function incrementOtpAttempts(otpId: string): number {
  const db = getDb();
  db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(otpId);
  const row = db.prepare('SELECT attempts FROM otp_codes WHERE id = ?').get(otpId) as
    | { attempts: number }
    | undefined;
  return Number(row?.attempts || 0);
}

export function consumeOtp(otpId: string): void {
  getDb()
    .prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?')
    .run(new Date().toISOString(), otpId);
}

// ---------- Auth Audit Events ----------
export function logAuthEvent(params: {
  userId?: string;
  email: string;
  eventType: AuthEventRecord['eventType'];
  detail?: string;
}): void {
  getDb()
    .prepare(`
      INSERT INTO auth_events (id, user_id, email, event_type, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(
      crypto.randomUUID(),
      params.userId ?? null,
      params.email.trim().toLowerCase(),
      params.eventType,
      params.detail ?? null,
      new Date().toISOString()
    );
}

export function getRecentAuthEvents(userId: string, limit = 8): AuthEventRecord[] {
  const rows = getDb()
    .prepare(
      'SELECT * FROM auth_events WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(userId, limit);
  return rows.map((row) => ({
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : undefined,
    email: String(row.email),
    eventType: String(row.event_type) as AuthEventRecord['eventType'],
    detail: row.detail ? String(row.detail) : undefined,
    createdAt: String(row.created_at),
  }));
}

// ---------- Orders Helpers ----------
function mapOrderRow(row: Record<string, unknown>): OrderRecord {
  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    userId: String(row.user_id),
    email: String(row.email),
    items: JSON.parse(String(row.items_json)) as OrderItem[],
    address: JSON.parse(String(row.address_json)) as ShippingAddress,
    paymentMethod: String(row.payment_method) as PaymentMethod,
    couponCode: row.coupon_code ? String(row.coupon_code) : undefined,
    subtotal: Number(row.subtotal),
    mrpTotal: Number(row.mrp_total),
    couponDiscount: Number(row.coupon_discount),
    shippingFee: Number(row.shipping_fee),
    total: Number(row.total),
    status: String(row.status) as OrderStatus,
    otpVerified: Number(row.otp_verified) === 1,
    otpVerifiedAt: row.otp_verified_at ? String(row.otp_verified_at) : undefined,
    emailDeliveryMode: String(row.email_delivery_mode) as 'smtp' | 'preview',
    estimatedDelivery: String(row.estimated_delivery),
    createdAt: String(row.created_at),
  };
}

export function insertOrder(order: OrderRecord): void {
  getDb()
    .prepare(`
      INSERT INTO orders
        (id, order_number, user_id, email, items_json, address_json, payment_method, coupon_code,
         subtotal, mrp_total, coupon_discount, shipping_fee, total, status, otp_verified, otp_verified_at,
         email_delivery_mode, estimated_delivery, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      order.id,
      order.orderNumber,
      order.userId,
      order.email.toLowerCase(),
      JSON.stringify(order.items),
      JSON.stringify(order.address),
      order.paymentMethod,
      order.couponCode ?? null,
      order.subtotal,
      order.mrpTotal,
      order.couponDiscount,
      order.shippingFee,
      order.total,
      order.status,
      order.otpVerified ? 1 : 0,
      order.otpVerifiedAt ?? null,
      order.emailDeliveryMode,
      order.estimatedDelivery,
      order.createdAt
    );
}

export function getOrdersForUser(userId: string): OrderRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId);
  return rows.map(mapOrderRow);
}

export function findOrderForUser(orderId: string, userId: string): OrderRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, userId);
  return row ? mapOrderRow(row) : null;
}

export function markOrderOtpVerified(orderId: string, userId: string): OrderRecord | null {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      "UPDATE orders SET otp_verified = 1, otp_verified_at = ?, status = 'Confirmed for Dispatch' WHERE id = ? AND user_id = ?"
    )
    .run(now, orderId, userId);
  return findOrderForUser(orderId, userId);
}

// ---------- Email Helpers ----------
function mapEmailRow(row: Record<string, unknown>): EmailMessageRecord {
  return {
    id: String(row.id),
    recipientEmail: String(row.recipient_email),
    recipientName: String(row.recipient_name),
    subject: String(row.subject),
    category: String(row.category) as EmailMessageRecord['category'],
    bodyText: String(row.body_text),
    otpCode: String(row.otp_code),
    orderNumber: row.order_number ? String(row.order_number) : undefined,
    orderTotal: row.order_total !== null && row.order_total !== undefined ? Number(row.order_total) : undefined,
    itemSummary: row.item_summary_json
      ? (JSON.parse(String(row.item_summary_json)) as string[])
      : undefined,
    deliveryMode: String(row.delivery_mode) as 'smtp' | 'preview',
    read: Number(row.is_read) === 1,
    createdAt: String(row.created_at),
  };
}

export function insertEmail(record: EmailMessageRecord): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO emails
      (id, recipient_email, recipient_name, subject, category, body_text, otp_code,
       order_number, order_total, item_summary_json, delivery_mode, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    record.recipientEmail.toLowerCase(),
    record.recipientName,
    record.subject,
    record.category,
    record.bodyText,
    record.otpCode,
    record.orderNumber ?? null,
    record.orderTotal ?? null,
    record.itemSummary ? JSON.stringify(record.itemSummary) : null,
    record.deliveryMode,
    record.read ? 1 : 0,
    record.createdAt
  );
  // Retain latest 250 messages
  db.prepare(`
    DELETE FROM emails WHERE id NOT IN (
      SELECT id FROM emails ORDER BY created_at DESC LIMIT 250
    )
  `).run();
}

export function getEmailsForRecipient(email: string): EmailMessageRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM emails WHERE recipient_email = ? ORDER BY created_at DESC LIMIT 60')
    .all(email.trim().toLowerCase());
  return rows.map(mapEmailRow);
}

export function countUnreadEmails(email: string): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) as count FROM emails WHERE recipient_email = ? AND is_read = 0')
    .get(email.trim().toLowerCase()) as { count: number } | undefined;
  return Number(row?.count || 0);
}

export function markEmailAsRead(emailId: string, recipientEmail: string): boolean {
  const result = getDb()
    .prepare('UPDATE emails SET is_read = 1 WHERE id = ? AND recipient_email = ?')
    .run(emailId, recipientEmail.trim().toLowerCase());
  return Number(result.changes) > 0;
}

export function getDatabaseSummary(): { engine: string; ready: boolean } {
  getDb();
  return { engine: 'sqlite', ready: true };
}
