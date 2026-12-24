import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  consumeOtp,
  deleteAllSessionsForUser,
  deleteSessionByTokenHash,
  findActiveOtp,
  findSessionByTokenHash,
  findUserById,
  incrementOtpAttempts,
  insertSession,
  replaceActiveOtp,
  touchSession,
  upsertFirebaseUser,
} from '../src/db/repository.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import type { OtpPurpose, PublicUser, UserRecord } from './types.ts';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_OTP_ATTEMPTS = 5;
export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_LOCK_DURATION_MS = 15 * 60 * 1000;
export const RESEND_COOLDOWN_SECONDS = 30;

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    wishlist: user.wishlist,
  };
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidate, expected);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export async function createSession(userId: string, userAgent?: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  await insertSession({
    id: crypto.randomUUID(),
    userId,
    tokenHash,
    expiresAt,
    userAgent,
  });

  return rawToken;
}

export async function revokeSession(rawToken: string): Promise<void> {
  await deleteSessionByTokenHash(sha256(rawToken));
}

export async function revokeAllUserSessions(userId: string): Promise<number> {
  return await deleteAllSessionsForUser(userId);
}

export async function issueOtp(
  email: string,
  purpose: OtpPurpose,
  targetId: string
): Promise<{ otpCode: string; expiresAt: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const otpCode = generateOtpCode();
  const codeHash = sha256(`${normalizedEmail}:${purpose}:${targetId}:${otpCode}`);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

  await replaceActiveOtp({
    id: crypto.randomUUID(),
    email: normalizedEmail,
    purpose,
    targetId,
    codeHash,
    expiresAt,
    maxAttempts: MAX_OTP_ATTEMPTS,
  });

  return { otpCode, expiresAt };
}

export async function getResendCooldownRemaining(
  email: string,
  purpose: OtpPurpose,
  targetId: string
): Promise<number> {
  const active = await findActiveOtp(email, purpose, targetId);
  if (!active) return 0;
  const elapsedSec = Math.floor((Date.now() - new Date(active.createdAt).getTime()) / 1000);
  return Math.max(0, RESEND_COOLDOWN_SECONDS - elapsedSec);
}

export async function verifyOtp(
  email: string,
  purpose: OtpPurpose,
  targetId: string,
  submittedCode: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanedCode = submittedCode.replace(/\s+/g, '');

  const entry = await findActiveOtp(normalizedEmail, purpose, targetId);
  if (!entry) {
    return { ok: false, error: 'No active verification code found. Request a new OTP.' };
  }
  if (new Date(entry.expiresAt).getTime() < Date.now()) {
    return { ok: false, error: 'This OTP has expired. Please request a fresh code.' };
  }
  if (entry.attempts >= entry.maxAttempts) {
    return { ok: false, error: 'Too many incorrect attempts. Please request a new OTP.' };
  }

  const expectedBuf = Buffer.from(entry.codeHash, 'hex');
  const candidateBuf = Buffer.from(
    sha256(`${normalizedEmail}:${purpose}:${targetId}:${cleanedCode}`),
    'hex'
  );
  const matches =
    expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf);

  if (!matches) {
    const newAttempts = await incrementOtpAttempts(entry.id);
    const remaining = Math.max(0, entry.maxAttempts - newAttempts);
    return {
      ok: false,
      error:
        remaining > 0
          ? `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many incorrect attempts. Please request a new OTP.',
    };
  }

  await consumeOtp(entry.id);
  return { ok: true };
}

export interface AuthenticatedRequest extends Request {
  user?: UserRecord;
  sessionToken?: string;
  sessionId?: string;
  authProvider?: 'firebase' | 'session';
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 32 ? token : null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }

  try {
    // 1. Check DB-backed session token first (for Email/Password & OTP accounts)
    if (token.length === 64 && /^[a-f0-9]+$/i.test(token)) {
      const session = await findSessionByTokenHash(sha256(token));
      if (!session) {
        res.status(401).json({ error: 'Please sign in to continue.' });
        return;
      }
      if (new Date(session.expiresAt).getTime() < Date.now()) {
        await deleteSessionByTokenHash(session.tokenHash);
        res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
        return;
      }
      const user = await findUserById(session.userId);
      if (!user) {
        res.status(401).json({ error: 'Please sign in to continue.' });
        return;
      }
      await touchSession(session.id);
      req.user = user;
      req.sessionToken = token;
      req.sessionId = session.id;
      req.authProvider = 'session';
      next();
      return;
    }

    // 2. Otherwise verify Firebase ID token cryptographically (zero IAM required)
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email) {
      res.status(401).json({ error: 'Google account must provide an email address.' });
      return;
    }
    const user = await upsertFirebaseUser({
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name || decoded.email.split('@')[0],
    });
    req.user = user;
    req.sessionToken = token;
    req.authProvider = 'firebase';
    next();
  } catch (error) {
    console.error('Authentication check failed:', error);
    res.status(401).json({ error: 'Please sign in to continue.' });
  }
}
