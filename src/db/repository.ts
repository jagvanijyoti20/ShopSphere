import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, lte, notInArray, sql } from 'drizzle-orm';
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
} from '../../server/types.ts';
import { db } from './index.ts';
import {
  authEvents,
  emails,
  orders,
  otpCodes,
  sessions,
  users,
  wishlistItems,
} from './schema.ts';

function wrapDbError(context: string, error: unknown): Error {
  console.error(`Database error (${context}):`, error);
  return new Error('Database request failed. Please try again later.', { cause: error });
}

// ---------- Wishlist Helpers ----------
export async function getUserWishlist(userId: string): Promise<string[]> {
  try {
    const rows = await db
      .select({ productId: wishlistItems.productId })
      .from(wishlistItems)
      .where(eq(wishlistItems.userId, userId))
      .orderBy(desc(wishlistItems.createdAt));
    return rows.map((r) => r.productId);
  } catch (error) {
    throw wrapDbError('getUserWishlist', error);
  }
}

export async function toggleWishlistItem(userId: string, productId: string): Promise<string[]> {
  try {
    const existing = await db
      .select({ productId: wishlistItems.productId })
      .from(wishlistItems)
      .where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.productId, productId)))
      .limit(1);

    if (existing.length > 0) {
      await db
        .delete(wishlistItems)
        .where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.productId, productId)));
    } else {
      await db
        .insert(wishlistItems)
        .values({ userId, productId })
        .onConflictDoNothing();
    }
    return await getUserWishlist(userId);
  } catch (error) {
    throw wrapDbError('toggleWishlistItem', error);
  }
}

// ---------- User Helpers ----------
async function mapUser(row: typeof users.$inferSelect): Promise<UserRecord> {
  const wishlist = await getUserWishlist(row.id);
  return {
    id: row.id,
    uid: row.uid ?? undefined,
    name: row.name,
    email: row.email,
    phone: row.phone,
    passwordHash: row.passwordHash ?? undefined,
    passwordSalt: row.passwordSalt ?? undefined,
    emailVerified: row.emailVerified,
    failedLoginAttempts: row.failedLoginAttempts,
    lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : undefined,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    wishlist,
  };
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  try {
    const normalized = email.trim().toLowerCase();
    const rows = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
    return rows[0] ? await mapUser(rows[0]) : null;
  } catch (error) {
    throw wrapDbError('findUserByEmail', error);
  }
}

export async function findUserByUid(uid: string): Promise<UserRecord | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ? await mapUser(rows[0]) : null;
  } catch (error) {
    throw wrapDbError('findUserByUid', error);
  }
}

export async function findUserById(userId: string): Promise<UserRecord | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return rows[0] ? await mapUser(rows[0]) : null;
  } catch (error) {
    throw wrapDbError('findUserById', error);
  }
}

export async function upsertFirebaseUser(params: {
  uid: string;
  email: string;
  name: string;
}): Promise<UserRecord> {
  try {
    const normalizedEmail = params.email.trim().toLowerCase();
    const now = new Date();

    // First check if a user already exists by Firebase UID
    const byUid = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);
    if (byUid[0]) {
      const updated = await db
        .update(users)
        .set({
          email: normalizedEmail,
          name: byUid[0].name || params.name,
          emailVerified: true,
          lastLoginAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, byUid[0].id))
        .returning();
      return await mapUser(updated[0]);
    }

    // Atomic upsert on email so an existing email+password account links cleanly to Firebase UID
    const result = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        uid: params.uid,
        name: params.name.trim() || normalizedEmail.split('@')[0],
        email: normalizedEmail,
        phone: '',
        emailVerified: true,
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          uid: params.uid,
          emailVerified: true,
          lastLoginAt: now,
          updatedAt: now,
        },
      })
      .returning();

    return await mapUser(result[0]);
  } catch (error) {
    throw wrapDbError('upsertFirebaseUser', error);
  }
}

export async function upsertUnverifiedUser(params: {
  id: string;
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  passwordSalt: string;
  isExisting: boolean;
}): Promise<UserRecord> {
  try {
    const now = new Date();
    const normalizedEmail = params.email.trim().toLowerCase();

    if (params.isExisting) {
      const updated = await db
        .update(users)
        .set({
          name: params.name,
          phone: params.phone,
          passwordHash: params.passwordHash,
          passwordSalt: params.passwordSalt,
          updatedAt: now,
        })
        .where(eq(users.id, params.id))
        .returning();
      return await mapUser(updated[0]);
    }

    const inserted = await db
      .insert(users)
      .values({
        id: params.id,
        name: params.name,
        email: normalizedEmail,
        phone: params.phone,
        passwordHash: params.passwordHash,
        passwordSalt: params.passwordSalt,
        emailVerified: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return await mapUser(inserted[0]);
  } catch (error) {
    throw wrapDbError('upsertUnverifiedUser', error);
  }
}

export async function markUserVerified(userId: string): Promise<UserRecord | null> {
  try {
    const now = new Date();
    const updated = await db
      .update(users)
      .set({
        emailVerified: true,
        lastLoginAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId))
      .returning();
    return updated[0] ? await mapUser(updated[0]) : null;
  } catch (error) {
    throw wrapDbError('markUserVerified', error);
  }
}

export async function recordLoginSuccess(userId: string): Promise<UserRecord | null> {
  try {
    const now = new Date();
    const updated = await db
      .update(users)
      .set({
        lastLoginAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId))
      .returning();
    return updated[0] ? await mapUser(updated[0]) : null;
  } catch (error) {
    throw wrapDbError('recordLoginSuccess', error);
  }
}

export async function recordLoginFailure(
  userId: string,
  maxAttempts: number,
  lockDurationMs: number
): Promise<{ attempts: number; lockedUntil?: string }> {
  try {
    const rows = await db
      .select({ failedLoginAttempts: users.failedLoginAttempts })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const attempts = Number(rows[0]?.failedLoginAttempts || 0) + 1;
    const lockedUntilDate =
      attempts >= maxAttempts ? new Date(Date.now() + lockDurationMs) : null;

    await db
      .update(users)
      .set({
        failedLoginAttempts: attempts,
        lockedUntil: lockedUntilDate,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));

    return {
      attempts,
      lockedUntil: lockedUntilDate ? lockedUntilDate.toISOString() : undefined,
    };
  } catch (error) {
    throw wrapDbError('recordLoginFailure', error);
  }
}

export async function updateUserPassword(
  userId: string,
  passwordHash: string,
  passwordSalt: string
): Promise<void> {
  try {
    await db
      .update(users)
      .set({
        passwordHash,
        passwordSalt,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    throw wrapDbError('updateUserPassword', error);
  }
}

export async function updateUserProfile(
  userId: string,
  name: string,
  phone: string
): Promise<UserRecord | null> {
  try {
    const updated = await db
      .update(users)
      .set({ name, phone, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return updated[0] ? await mapUser(updated[0]) : null;
  } catch (error) {
    throw wrapDbError('updateUserProfile', error);
  }
}

// ---------- Session Helpers ----------
export async function insertSession(params: {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  userAgent?: string;
}): Promise<void> {
  try {
    const now = new Date();
    await db.delete(sessions).where(lte(sessions.expiresAt, now));
    await db.insert(sessions).values({
      id: params.id,
      userId: params.userId,
      tokenHash: params.tokenHash,
      expiresAt: new Date(params.expiresAt),
      createdAt: now,
      lastSeenAt: now,
      userAgent: params.userAgent ? params.userAgent.slice(0, 180) : null,
    });
  } catch (error) {
    throw wrapDbError('insertSession', error);
  }
}

export async function findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
  try {
    const rows = await db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.userId,
      tokenHash: row.tokenHash,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      userAgent: row.userAgent ?? undefined,
    };
  } catch (error) {
    throw wrapDbError('findSessionByTokenHash', error);
  }
}

export async function touchSession(sessionId: string): Promise<void> {
  try {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, sessionId));
  } catch (error) {
    throw wrapDbError('touchSession', error);
  }
}

export async function deleteSessionByTokenHash(tokenHash: string): Promise<void> {
  try {
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  } catch (error) {
    throw wrapDbError('deleteSessionByTokenHash', error);
  }
}

export async function deleteAllSessionsForUser(userId: string): Promise<number> {
  try {
    const deleted = await db
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ id: sessions.id });
    return deleted.length;
  } catch (error) {
    throw wrapDbError('deleteAllSessionsForUser', error);
  }
}

export async function countActiveSessionsForUser(userId: string): Promise<number> {
  try {
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())));
    return Number(rows[0]?.count || 0);
  } catch (error) {
    throw wrapDbError('countActiveSessionsForUser', error);
  }
}

// ---------- OTP Helpers ----------
export async function replaceActiveOtp(params: {
  id: string;
  email: string;
  purpose: OtpPurpose;
  targetId: string;
  codeHash: string;
  expiresAt: string;
  maxAttempts: number;
}): Promise<void> {
  try {
    const normalizedEmail = params.email.trim().toLowerCase();
    await db
      .delete(otpCodes)
      .where(
        and(
          eq(otpCodes.email, normalizedEmail),
          eq(otpCodes.purpose, params.purpose),
          eq(otpCodes.targetId, params.targetId),
          isNull(otpCodes.consumedAt)
        )
      );
    await db.insert(otpCodes).values({
      id: params.id,
      email: normalizedEmail,
      purpose: params.purpose,
      targetId: params.targetId,
      codeHash: params.codeHash,
      expiresAt: new Date(params.expiresAt),
      attempts: 0,
      maxAttempts: params.maxAttempts,
    });
  } catch (error) {
    throw wrapDbError('replaceActiveOtp', error);
  }
}

export async function findActiveOtp(
  email: string,
  purpose: OtpPurpose,
  targetId: string
): Promise<OtpRecord | null> {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await db
      .select()
      .from(otpCodes)
      .where(
        and(
          eq(otpCodes.email, normalizedEmail),
          eq(otpCodes.purpose, purpose),
          eq(otpCodes.targetId, targetId),
          isNull(otpCodes.consumedAt)
        )
      )
      .orderBy(desc(otpCodes.createdAt))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      purpose: row.purpose as OtpPurpose,
      targetId: row.targetId,
      codeHash: row.codeHash,
      expiresAt: row.expiresAt.toISOString(),
      attempts: row.attempts,
      maxAttempts: row.maxAttempts,
      consumedAt: row.consumedAt ? row.consumedAt.toISOString() : undefined,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    throw wrapDbError('findActiveOtp', error);
  }
}

export async function incrementOtpAttempts(otpId: string): Promise<number> {
  try {
    const updated = await db
      .update(otpCodes)
      .set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(eq(otpCodes.id, otpId))
      .returning({ attempts: otpCodes.attempts });
    return Number(updated[0]?.attempts || 0);
  } catch (error) {
    throw wrapDbError('incrementOtpAttempts', error);
  }
}

export async function consumeOtp(otpId: string): Promise<void> {
  try {
    await db
      .update(otpCodes)
      .set({ consumedAt: new Date() })
      .where(eq(otpCodes.id, otpId));
  } catch (error) {
    throw wrapDbError('consumeOtp', error);
  }
}

// ---------- Auth Audit Events ----------
export async function logAuthEvent(params: {
  userId?: string;
  email: string;
  eventType: AuthEventRecord['eventType'];
  detail?: string;
}): Promise<void> {
  try {
    await db.insert(authEvents).values({
      id: crypto.randomUUID(),
      userId: params.userId ?? null,
      email: params.email.trim().toLowerCase(),
      eventType: params.eventType,
      detail: params.detail ?? null,
    });
  } catch (error) {
    throw wrapDbError('logAuthEvent', error);
  }
}

export async function getRecentAuthEvents(
  userId: string,
  limit = 8
): Promise<AuthEventRecord[]> {
  try {
    const rows = await db
      .select()
      .from(authEvents)
      .where(eq(authEvents.userId, userId))
      .orderBy(desc(authEvents.createdAt))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId ?? undefined,
      email: row.email,
      eventType: row.eventType as AuthEventRecord['eventType'],
      detail: row.detail ?? undefined,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    throw wrapDbError('getRecentAuthEvents', error);
  }
}

// ---------- Orders Helpers ----------
function mapOrderRow(row: typeof orders.$inferSelect): OrderRecord {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    userId: row.userId,
    email: row.email,
    items: JSON.parse(row.itemsJson) as OrderItem[],
    address: JSON.parse(row.addressJson) as ShippingAddress,
    paymentMethod: row.paymentMethod as PaymentMethod,
    couponCode: row.couponCode ?? undefined,
    subtotal: row.subtotal,
    mrpTotal: row.mrpTotal,
    couponDiscount: row.couponDiscount,
    shippingFee: row.shippingFee,
    total: row.total,
    status: row.status as OrderStatus,
    otpVerified: row.otpVerified,
    otpVerifiedAt: row.otpVerifiedAt ? row.otpVerifiedAt.toISOString() : undefined,
    emailDeliveryMode: row.emailDeliveryMode as 'smtp' | 'preview',
    estimatedDelivery: row.estimatedDelivery,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function insertOrder(order: OrderRecord): Promise<void> {
  try {
    await db.insert(orders).values({
      id: order.id,
      orderNumber: order.orderNumber,
      userId: order.userId,
      email: order.email.toLowerCase(),
      itemsJson: JSON.stringify(order.items),
      addressJson: JSON.stringify(order.address),
      paymentMethod: order.paymentMethod,
      couponCode: order.couponCode ?? null,
      subtotal: order.subtotal,
      mrpTotal: order.mrpTotal,
      couponDiscount: order.couponDiscount,
      shippingFee: order.shippingFee,
      total: order.total,
      status: order.status,
      otpVerified: order.otpVerified,
      otpVerifiedAt: order.otpVerifiedAt ? new Date(order.otpVerifiedAt) : null,
      emailDeliveryMode: order.emailDeliveryMode,
      estimatedDelivery: order.estimatedDelivery,
      createdAt: new Date(order.createdAt),
    });
  } catch (error) {
    throw wrapDbError('insertOrder', error);
  }
}

export async function getOrdersForUser(userId: string): Promise<OrderRecord[]> {
  try {
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt));
    return rows.map(mapOrderRow);
  } catch (error) {
    throw wrapDbError('getOrdersForUser', error);
  }
}

export async function findOrderForUser(
  orderId: string,
  userId: string
): Promise<OrderRecord | null> {
  try {
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);
    return rows[0] ? mapOrderRow(rows[0]) : null;
  } catch (error) {
    throw wrapDbError('findOrderForUser', error);
  }
}

export async function markOrderOtpVerified(
  orderId: string,
  userId: string
): Promise<OrderRecord | null> {
  try {
    const updated = await db
      .update(orders)
      .set({
        otpVerified: true,
        otpVerifiedAt: new Date(),
        status: 'Confirmed for Dispatch',
      })
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .returning();
    return updated[0] ? mapOrderRow(updated[0]) : null;
  } catch (error) {
    throw wrapDbError('markOrderOtpVerified', error);
  }
}

// ---------- Email Helpers ----------
function mapEmailRow(row: typeof emails.$inferSelect): EmailMessageRecord {
  return {
    id: row.id,
    recipientEmail: row.recipientEmail,
    recipientName: row.recipientName,
    subject: row.subject,
    category: row.category as EmailMessageRecord['category'],
    bodyText: row.bodyText,
    otpCode: row.otpCode,
    orderNumber: row.orderNumber ?? undefined,
    orderTotal: row.orderTotal ?? undefined,
    itemSummary: row.itemSummaryJson
      ? (JSON.parse(row.itemSummaryJson) as string[])
      : undefined,
    deliveryMode: row.deliveryMode as 'smtp' | 'preview',
    read: row.isRead,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function insertEmail(record: EmailMessageRecord): Promise<void> {
  try {
    await db.insert(emails).values({
      id: record.id,
      recipientEmail: record.recipientEmail.toLowerCase(),
      recipientName: record.recipientName,
      subject: record.subject,
      category: record.category,
      bodyText: record.bodyText,
      otpCode: record.otpCode,
      orderNumber: record.orderNumber ?? null,
      orderTotal: record.orderTotal ?? null,
      itemSummaryJson: record.itemSummary ? JSON.stringify(record.itemSummary) : null,
      deliveryMode: record.deliveryMode,
      isRead: record.read,
      createdAt: new Date(record.createdAt),
    });

    // Retain latest 250 messages
    const keepIds = await db
      .select({ id: emails.id })
      .from(emails)
      .orderBy(desc(emails.createdAt))
      .limit(250);
    if (keepIds.length >= 250) {
      await db.delete(emails).where(notInArray(emails.id, keepIds.map((k) => k.id)));
    }
  } catch (error) {
    throw wrapDbError('insertEmail', error);
  }
}

export async function getEmailsForRecipient(email: string): Promise<EmailMessageRecord[]> {
  try {
    const rows = await db
      .select()
      .from(emails)
      .where(eq(emails.recipientEmail, email.trim().toLowerCase()))
      .orderBy(desc(emails.createdAt))
      .limit(60);
    return rows.map(mapEmailRow);
  } catch (error) {
    throw wrapDbError('getEmailsForRecipient', error);
  }
}

export async function countUnreadEmails(email: string): Promise<number> {
  try {
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(emails)
      .where(
        and(eq(emails.recipientEmail, email.trim().toLowerCase()), eq(emails.isRead, false))
      );
    return Number(rows[0]?.count || 0);
  } catch (error) {
    throw wrapDbError('countUnreadEmails', error);
  }
}

export async function markEmailAsRead(emailId: string, recipientEmail: string): Promise<boolean> {
  try {
    const updated = await db
      .update(emails)
      .set({ isRead: true })
      .where(
        and(eq(emails.id, emailId), eq(emails.recipientEmail, recipientEmail.trim().toLowerCase()))
      )
      .returning({ id: emails.id });
    return updated.length > 0;
  } catch (error) {
    throw wrapDbError('markEmailAsRead', error);
  }
}
