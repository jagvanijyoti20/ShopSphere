import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { readDb, mutateDb } from './db.ts';
import type { OtpPurpose, PublicUser, UserRecord } from './types.ts';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_OTP_ATTEMPTS = 5;

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt,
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

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  mutateDb((db) => {
    db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now.getTime());
    db.sessions.push({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      createdAt: now.toISOString(),
      expiresAt,
    });
  });

  return rawToken;
}

export function revokeSession(rawToken: string): void {
  const tokenHash = sha256(rawToken);
  mutateDb((db) => {
    db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
  });
}

export function issueOtp(email: string, purpose: OtpPurpose, targetId: string): { otpCode: string; expiresAt: string } {
  const normalizedEmail = email.trim().toLowerCase();
  const otpCode = generateOtpCode();
  const codeHash = sha256(`${normalizedEmail}:${purpose}:${targetId}:${otpCode}`);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();

  mutateDb((db) => {
    // Invalidate earlier unconsumed OTPs for the exact same purpose/target
    db.otps = db.otps.filter(
      (entry) =>
        !(entry.email === normalizedEmail && entry.purpose === purpose && entry.targetId === targetId && !entry.consumedAt)
    );
    db.otps.push({
      id: crypto.randomUUID(),
      email: normalizedEmail,
      purpose,
      targetId,
      codeHash,
      expiresAt,
      attempts: 0,
      createdAt: now.toISOString(),
    });
  });

  return { otpCode, expiresAt };
}

export function verifyOtp(
  email: string,
  purpose: OtpPurpose,
  targetId: string,
  submittedCode: string
): { ok: true } | { ok: false; error: string } {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanedCode = submittedCode.replace(/\s+/g, '');

  return mutateDb((db) => {
    const entry = db.otps.find(
      (item) =>
        item.email === normalizedEmail &&
        item.purpose === purpose &&
        item.targetId === targetId &&
        !item.consumedAt
    );

    if (!entry) {
      return { ok: false as const, error: 'No active verification code found. Request a new OTP.' };
    }
    if (new Date(entry.expiresAt).getTime() < Date.now()) {
      return { ok: false as const, error: 'This OTP has expired. Please request a fresh code.' };
    }
    if (entry.attempts >= MAX_OTP_ATTEMPTS) {
      return { ok: false as const, error: 'Too many incorrect attempts. Please request a new OTP.' };
    }

    const expectedBuf = Buffer.from(entry.codeHash, 'hex');
    const candidateBuf = Buffer.from(sha256(`${normalizedEmail}:${purpose}:${targetId}:${cleanedCode}`), 'hex');
    const matches =
      expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf);

    if (!matches) {
      entry.attempts += 1;
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - entry.attempts);
      return {
        ok: false as const,
        error:
          remaining > 0
            ? `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new OTP.',
      };
    }

    entry.consumedAt = new Date().toISOString();
    return { ok: true as const };
  });
}

export interface AuthenticatedRequest extends Request {
  user?: UserRecord;
  sessionToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 32 ? token : null;
}

export function getUserFromRequest(req: Request): { user: UserRecord; token: string } | null {
  const token = extractBearerToken(req);
  if (!token) {
    return null;
  }
  const tokenHash = sha256(token);
  const db = readDb();
  const session = db.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) {
    return null;
  }
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    return null;
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) {
    return null;
  }
  return { user, token };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const resolved = getUserFromRequest(req);
  if (!resolved) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }
  req.user = resolved.user;
  req.sessionToken = resolved.token;
  next();
}
