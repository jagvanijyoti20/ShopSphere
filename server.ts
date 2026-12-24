import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { z } from 'zod';
import {
  LOGIN_LOCK_DURATION_MS,
  MAX_LOGIN_FAILURES,
  createSession,
  getResendCooldownRemaining,
  hashPassword,
  issueOtp,
  requireAuth,
  revokeAllUserSessions,
  revokeSession,
  toPublicUser,
  verifyOtp,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  CATALOG,
  COUPONS,
  FREE_SHIPPING_THRESHOLD,
  STANDARD_SHIPPING_FEE,
  findProductById,
} from './server/catalog.ts';
import { dispatchOtpEmail, getMailConfigStatus } from './server/mail.ts';
import type { EmailMessageRecord, OrderItem, OrderRecord } from './server/types.ts';
import {
  countActiveSessionsForUser,
  countUnreadEmails,
  findOrderForUser,
  findUserByEmail,
  getEmailsForRecipient,
  getOrdersForUser,
  getRecentAuthEvents,
  insertOrder,
  logAuthEvent,
  markEmailAsRead,
  markOrderOtpVerified,
  markUserVerified,
  recordLoginFailure,
  recordLoginSuccess,
  toggleWishlistItem,
  updateUserPassword,
  updateUserProfile,
  upsertUnverifiedUser,
} from './src/db/repository.ts';

dotenv.config();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Simple in-memory rate limiter for auth / OTP endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt < now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= maxRequests) {
    return false;
  }
  current.count += 1;
  return true;
}

function getSafePreviewPayload(email: EmailMessageRecord) {
  if (email.deliveryMode !== 'preview') {
    return undefined;
  }
  return {
    id: email.id,
    recipientEmail: email.recipientEmail,
    subject: email.subject,
    category: email.category,
    bodyText: email.bodyText,
    otpCode: email.otpCode,
    deliveryMode: email.deliveryMode,
    createdAt: email.createdAt,
    orderNumber: email.orderNumber,
    orderTotal: email.orderTotal,
    itemSummary: email.itemSummary,
  };
}

function sendRouteError(res: express.Response, context: string, error: unknown): void {
  console.error(`${context}:`, error);
  const message =
    error instanceof Error ? error.message : 'Something went wrong. Please try again later.';
  res.status(500).json({ error: message });
}

// Validation schemas
const signupSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(80),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[+\d][\d\s-]{7,15}$/, 'Enter a valid mobile number.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(100)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/\d/, 'Password must contain at least one number.'),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(120),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP code.'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(120),
  password: z.string().min(1, 'Enter your password.').max(100),
});

const emailOnlySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(120),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(120),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP code.'),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(100)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/\d/, 'Password must contain at least one number.'),
});

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(80),
  phone: z
    .string()
    .trim()
    .regex(/^$|^[+\d][\d\s-]{7,15}$/, 'Enter a valid mobile number.'),
});

const wishlistSchema = z.object({
  productId: z.string().trim().min(1).max(80),
});

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(80),
        size: z.string().trim().min(1).max(20),
        quantity: z.number().int().min(1).max(10),
      })
    )
    .min(1, 'Your shopping bag is empty.')
    .max(25),
  address: z.object({
    fullName: z.string().trim().min(2, 'Enter recipient full name.').max(80),
    phone: z
      .string()
      .trim()
      .regex(/^[+\d][\d\s-]{7,15}$/, 'Enter a valid contact number.'),
    line1: z.string().trim().min(5, 'Enter street address.').max(140),
    line2: z.string().trim().max(120).optional(),
    city: z.string().trim().min(2, 'Enter city.').max(60),
    state: z.string().trim().min(2, 'Enter state.').max(60),
    postalCode: z
      .string()
      .trim()
      .regex(/^\d{5,6}$/, 'Enter a valid 5–6 digit postal code.'),
  }),
  paymentMethod: z.enum(['UPI', 'Card', 'COD']),
  couponCode: z.string().trim().max(24).optional(),
});

const verifyOrderOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP code.'),
});

function formatEstimatedDelivery(): string {
  const date = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);
  return date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

// ---------- Health ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ...getMailConfigStatus() });
});

// ---------- Catalog Routes ----------
app.get('/api/products', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'featured';
  const brand = typeof req.query.brand === 'string' ? req.query.brand.trim().toLowerCase() : '';

  let items = [...CATALOG];

  if (category && category !== 'All') {
    items = items.filter((p) => p.category.toLowerCase() === category.toLowerCase());
  }
  if (brand && brand !== 'all') {
    items = items.filter((p) => p.brand.toLowerCase() === brand);
  }
  if (query) {
    items = items.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        p.brand.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query) ||
        p.subCategory.toLowerCase().includes(query) ||
        p.color.toLowerCase().includes(query)
    );
  }

  switch (sort) {
    case 'price_asc':
      items.sort((a, b) => a.price - b.price);
      break;
    case 'price_desc':
      items.sort((a, b) => b.price - a.price);
      break;
    case 'rating':
      items.sort((a, b) => b.rating - a.rating);
      break;
    case 'discount':
      items.sort((a, b) => (b.mrp - b.price) / b.mrp - (a.mrp - a.price) / a.mrp);
      break;
    default:
      items.sort((a, b) => Number(b.featured) - Number(a.featured));
      break;
  }

  res.json({
    products: items,
    total: items.length,
    categories: ['All', 'Women', 'Men', 'Footwear', 'Accessories'],
    coupons: Object.values(COUPONS),
    freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
    standardShippingFee: STANDARD_SHIPPING_FEE,
  });
});

app.get('/api/products/:id', (req, res) => {
  const product = findProductById(req.params.id);
  if (!product) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }
  res.json({ product });
});

// ---------- Firebase Google Sign-In Sync ----------
app.post('/api/auth/google', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    await logAuthEvent({
      userId: user.id,
      email: user.email,
      eventType: 'login_password',
      detail: 'Signed in with Google',
    });
    const [unreadEmailCount, activeSessions] = await Promise.all([
      countUnreadEmails(user.email),
      countActiveSessionsForUser(user.id),
    ]);
    res.json({
      user: toPublicUser(user),
      unreadEmailCount,
      activeSessions: Math.max(1, activeSessions),
    });
  } catch (error) {
    sendRouteError(res, 'Google sign-in sync failed', error);
  }
});

// ---------- Authentication & Email OTP Routes ----------
app.post('/api/auth/signup', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`signup:${clientIp}`, 25, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many signup attempts. Please wait a few minutes.' });
    return;
  }

  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup details.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const existing = await findUserByEmail(email);

    if (existing && existing.emailVerified) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const { hash, salt } = hashPassword(parsed.data.password);
    const userId = existing ? existing.id : crypto.randomUUID();

    await upsertUnverifiedUser({
      id: userId,
      name: parsed.data.name,
      email,
      phone: parsed.data.phone,
      passwordHash: hash,
      passwordSalt: salt,
      isExisting: Boolean(existing),
    });

    const { otpCode, expiresAt } = await issueOtp(email, 'signup', userId);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: email,
      recipientName: parsed.data.name,
      category: 'Signup Verification',
      subject: 'Verify your ShopSphere account',
      intro:
        'Welcome to ShopSphere. Use the one-time code below to verify your email address and activate your account.',
      otpCode,
      footerNote: 'If you did not create a ShopSphere account, you can safely ignore this email.',
    });

    await logAuthEvent({
      userId,
      email,
      eventType: 'signup_started',
      detail: `Verification OTP dispatched (${mailRecord.deliveryMode})`,
    });

    res.status(201).json({
      requiresOtp: true,
      purpose: 'signup',
      email,
      expiresAt,
      resendCooldownSeconds: 30,
      deliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `Verification OTP sent to ${email}.`
          : `Verification email queued in the Mail Inbox for ${email}.`,
      previewEmail: getSafePreviewPayload(mailRecord),
    });
  } catch (error) {
    sendRouteError(res, 'Signup failed', error);
  }
});

app.post('/api/auth/verify-signup-otp', async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'Account not found for this email.' });
      return;
    }

    const result = await verifyOtp(email, 'signup', user.id, parsed.data.otp);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const verifiedUser = await markUserVerified(user.id);
    if (!verifiedUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    await logAuthEvent({
      userId: verifiedUser.id,
      email,
      eventType: 'email_verified',
      detail: 'Account activated via email OTP',
    });

    const token = await createSession(verifiedUser.id, req.get('user-agent'));
    const [unreadEmailCount, activeSessions] = await Promise.all([
      countUnreadEmails(email),
      countActiveSessionsForUser(verifiedUser.id),
    ]);

    res.json({
      token,
      user: toPublicUser(verifiedUser),
      unreadEmailCount,
      activeSessions,
      message: 'Email verified. Welcome to ShopSphere.',
    });
  } catch (error) {
    sendRouteError(res, 'Verify signup OTP failed', error);
  }
});

app.post('/api/auth/login', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`login:${clientIp}`, 40, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login details.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }

    if (!user.passwordHash || !user.passwordSalt) {
      res.status(401).json({
        error: 'This account uses Google sign-in or Email OTP. Choose Google or Email OTP to continue.',
      });
      return;
    }

    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      const minutesLeft = Math.max(
        1,
        Math.ceil((new Date(user.lockedUntil).getTime() - Date.now()) / 60000)
      );
      res.status(423).json({
        error: `Account temporarily locked after too many failed attempts. Try again in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'} or reset your password via OTP.`,
      });
      return;
    }

    if (!verifyPassword(parsed.data.password, user.passwordHash, user.passwordSalt)) {
      const failure = await recordLoginFailure(
        user.id,
        MAX_LOGIN_FAILURES,
        LOGIN_LOCK_DURATION_MS
      );
      if (failure.lockedUntil) {
        await logAuthEvent({
          userId: user.id,
          email,
          eventType: 'account_locked',
          detail: 'Locked for 15 minutes after 5 failed password attempts',
        });
        res.status(423).json({
          error:
            'Too many incorrect password attempts. Account locked for 15 minutes. Use Forgot password or Email OTP.',
        });
        return;
      }
      const remaining = Math.max(0, MAX_LOGIN_FAILURES - failure.attempts);
      await logAuthEvent({
        userId: user.id,
        email,
        eventType: 'login_failed',
        detail: `Incorrect password (${remaining} attempts left)`,
      });
      res.status(401).json({
        error: `Incorrect email or password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before temporary lock.`,
      });
      return;
    }

    if (!user.emailVerified) {
      const { otpCode, expiresAt } = await issueOtp(email, 'signup', user.id);
      const mailRecord = await dispatchOtpEmail({
        recipientEmail: email,
        recipientName: user.name,
        category: 'Signup Verification',
        subject: 'Verify your ShopSphere account',
        intro:
          'Your account needs email verification before signing in. Enter the OTP below to continue.',
        otpCode,
        footerNote: 'If you did not try to sign in, you can safely ignore this message.',
      });

      res.status(403).json({
        requiresOtp: true,
        purpose: 'signup',
        email,
        expiresAt,
        resendCooldownSeconds: 30,
        deliveryMode: mailRecord.deliveryMode,
        error: 'Please verify your email address with the OTP sent to you.',
        previewEmail: getSafePreviewPayload(mailRecord),
      });
      return;
    }

    const updated = (await recordLoginSuccess(user.id)) || user;
    await logAuthEvent({
      userId: updated.id,
      email,
      eventType: 'login_password',
      detail: 'Signed in with email and password',
    });

    const token = await createSession(updated.id, req.get('user-agent'));
    const [unreadEmailCount, activeSessions] = await Promise.all([
      countUnreadEmails(email),
      countActiveSessionsForUser(updated.id),
    ]);

    res.json({
      token,
      user: toPublicUser(updated),
      unreadEmailCount,
      activeSessions,
    });
  } catch (error) {
    sendRouteError(res, 'Login failed', error);
  }
});

app.post('/api/auth/request-login-otp', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`login-otp:${clientIp}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
    return;
  }

  const parsed = emailOnlySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid email.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res
        .status(404)
        .json({ error: 'No ShopSphere account found for this email. Create an account first.' });
      return;
    }

    const { otpCode, expiresAt } = await issueOtp(email, 'login', user.id);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: email,
      recipientName: user.name,
      category: 'Login OTP',
      subject: 'Your ShopSphere sign-in code',
      intro: 'Use the one-time password below to sign in securely to your ShopSphere account.',
      otpCode,
      footerNote: 'Never share this OTP with anyone. ShopSphere will never ask for your code by phone.',
    });

    res.json({
      requiresOtp: true,
      purpose: 'login',
      email,
      expiresAt,
      resendCooldownSeconds: 30,
      deliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `Sign-in OTP sent to ${email}.`
          : `Sign-in OTP queued in the Mail Inbox for ${email}.`,
      previewEmail: getSafePreviewPayload(mailRecord),
    });
  } catch (error) {
    sendRouteError(res, 'Request login OTP failed', error);
  }
});

app.post('/api/auth/verify-login-otp', async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const result = await verifyOtp(email, 'login', user.id, parsed.data.otp);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const verifiedUser = (await markUserVerified(user.id)) || user;
    await logAuthEvent({
      userId: verifiedUser.id,
      email,
      eventType: 'login_otp',
      detail: 'Signed in via 6-digit email OTP',
    });

    const token = await createSession(verifiedUser.id, req.get('user-agent'));
    const [unreadEmailCount, activeSessions] = await Promise.all([
      countUnreadEmails(email),
      countActiveSessionsForUser(verifiedUser.id),
    ]);

    res.json({
      token,
      user: toPublicUser(verifiedUser),
      unreadEmailCount,
      activeSessions,
    });
  } catch (error) {
    sendRouteError(res, 'Verify login OTP failed', error);
  }
});

app.post('/api/auth/request-password-reset', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`reset:${clientIp}`, 15, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many reset requests. Please wait a few minutes.' });
    return;
  }

  const parsed = emailOnlySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid email.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'No ShopSphere account found for this email.' });
      return;
    }

    const { otpCode, expiresAt } = await issueOtp(email, 'reset_password', user.id);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: email,
      recipientName: user.name,
      category: 'Password Reset',
      subject: 'Reset your ShopSphere password',
      intro:
        'We received a request to reset your ShopSphere password. Enter the 6-digit code below along with your new password.',
      otpCode,
      footerNote:
        'If you did not request a password reset, you can safely ignore this email. Your existing password remains unchanged.',
    });

    await logAuthEvent({
      userId: user.id,
      email,
      eventType: 'password_reset_requested',
      detail: 'Reset OTP sent to registered email',
    });

    res.json({
      requiresOtp: true,
      purpose: 'reset_password',
      email,
      expiresAt,
      resendCooldownSeconds: 30,
      deliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `Password reset OTP sent to ${email}.`
          : `Password reset OTP queued in the Mail Inbox for ${email}.`,
      previewEmail: getSafePreviewPayload(mailRecord),
    });
  } catch (error) {
    sendRouteError(res, 'Request password reset failed', error);
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: parsed.error.issues[0]?.message || 'Invalid password reset request.' });
    return;
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const result = await verifyOtp(email, 'reset_password', user.id, parsed.data.otp);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const { hash, salt } = hashPassword(parsed.data.newPassword);
    await updateUserPassword(user.id, hash, salt);
    await revokeAllUserSessions(user.id);
    await markUserVerified(user.id);

    await logAuthEvent({
      userId: user.id,
      email,
      eventType: 'password_reset_completed',
      detail: 'Password updated and prior sessions revoked',
    });

    res.json({
      ok: true,
      message: 'Password updated successfully. Please sign in with your new password.',
    });
  } catch (error) {
    sendRouteError(res, 'Reset password failed', error);
  }
});

app.post('/api/auth/resend-otp', async (req, res) => {
  const schema = z.object({
    email: z.string().trim().email().max(120),
    purpose: z.enum(['signup', 'login', 'reset_password']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resend request.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  if (!checkRateLimit(`resend:${email}`, 8, 5 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many resend requests. Please wait a minute.' });
    return;
  }

  try {
    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const cooldownLeft = await getResendCooldownRemaining(email, parsed.data.purpose, user.id);
    if (cooldownLeft > 0) {
      res.status(429).json({
        error: `Please wait ${cooldownLeft}s before requesting another OTP.`,
        cooldownLeft,
      });
      return;
    }

    const { otpCode, expiresAt } = await issueOtp(email, parsed.data.purpose, user.id);
    const categoryMap = {
      signup: 'Signup Verification',
      login: 'Login OTP',
      reset_password: 'Password Reset',
    } as const;
    const subjectMap = {
      signup: 'Your new ShopSphere verification code',
      login: 'Your new ShopSphere sign-in code',
      reset_password: 'Your new ShopSphere password reset code',
    } as const;

    const mailRecord = await dispatchOtpEmail({
      recipientEmail: email,
      recipientName: user.name,
      category: categoryMap[parsed.data.purpose],
      subject: subjectMap[parsed.data.purpose],
      intro: 'Here is a fresh one-time code as requested. Previous codes are no longer valid.',
      otpCode,
      footerNote: 'Valid for 10 minutes.',
    });

    res.json({
      expiresAt,
      resendCooldownSeconds: 30,
      deliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `A fresh OTP was sent to ${email}.`
          : `A fresh OTP email is ready in your Mail Inbox.`,
      previewEmail: getSafePreviewPayload(mailRecord),
    });
  } catch (error) {
    sendRouteError(res, 'Resend OTP failed', error);
  }
});

app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    if (req.authProvider === 'session' && req.sessionToken) {
      await revokeSession(req.sessionToken);
    }
    await logAuthEvent({
      userId: req.user!.id,
      email: req.user!.email,
      eventType: 'logout',
      detail: 'Signed out from current session',
    });
    res.json({ ok: true });
  } catch (error) {
    sendRouteError(res, 'Logout failed', error);
  }
});

app.post('/api/auth/logout-all', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const revoked = await revokeAllUserSessions(req.user!.id);
    await logAuthEvent({
      userId: req.user!.id,
      email: req.user!.email,
      eventType: 'logout_all',
      detail: `Signed out from ${revoked} session${revoked === 1 ? '' : 's'}`,
    });
    res.json({ ok: true, revoked });
  } catch (error) {
    sendRouteError(res, 'Logout all failed', error);
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const [unreadEmailCount, activeSessions, recentEvents] = await Promise.all([
      countUnreadEmails(user.email),
      countActiveSessionsForUser(user.id),
      getRecentAuthEvents(user.id, 6),
    ]);
    res.json({
      user: toPublicUser(user),
      unreadEmailCount,
      activeSessions: req.authProvider === 'firebase' ? Math.max(1, activeSessions) : activeSessions,
      recentEvents,
    });
  } catch (error) {
    sendRouteError(res, 'Fetch account failed', error);
  }
});

app.patch('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile details.' });
    return;
  }

  try {
    const updated = await updateUserProfile(req.user!.id, parsed.data.name, parsed.data.phone);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    await logAuthEvent({
      userId: updated.id,
      email: updated.email,
      eventType: 'profile_updated',
      detail: 'Updated name and phone number',
    });

    res.json({
      user: toPublicUser(updated),
      message: 'Profile updated.',
    });
  } catch (error) {
    sendRouteError(res, 'Profile update failed', error);
  }
});

// ---------- Wishlist ----------
app.post('/api/wishlist/toggle', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = wishlistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product.' });
    return;
  }

  const product = findProductById(parsed.data.productId);
  if (!product) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  try {
    const wishlist = await toggleWishlistItem(req.user!.id, product.id);
    res.json({ wishlist });
  } catch (error) {
    sendRouteError(res, 'Wishlist update failed', error);
  }
});

// ---------- Orders & Order Confirmation OTP ----------
app.post('/api/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order details.' });
    return;
  }

  const orderItems: OrderItem[] = [];
  let subtotal = 0;
  let mrpTotal = 0;

  for (const line of parsed.data.items) {
    const product = findProductById(line.productId);
    if (!product) {
      res.status(400).json({ error: 'One or more items in your bag are no longer available.' });
      return;
    }
    if (!product.sizes.includes(line.size)) {
      res.status(400).json({ error: `Invalid size selected for ${product.name}.` });
      return;
    }
    subtotal += product.price * line.quantity;
    mrpTotal += product.mrp * line.quantity;
    orderItems.push({
      productId: product.id,
      brand: product.brand,
      name: product.name,
      category: product.category,
      size: line.size,
      color: product.color,
      quantity: line.quantity,
      unitPrice: product.price,
      mrp: product.mrp,
      imageUrl: product.imageUrl,
      visualTone: product.visualTone,
      garmentMotif: product.garmentMotif,
    });
  }

  let couponCode: string | undefined;
  let couponDiscount = 0;
  if (parsed.data.couponCode) {
    const normalized = parsed.data.couponCode.trim().toUpperCase();
    const coupon = COUPONS[normalized];
    if (!coupon) {
      res.status(400).json({ error: `Coupon code "${normalized}" is invalid.` });
      return;
    }
    if (subtotal < coupon.minSubtotal) {
      res.status(400).json({
        error: `${coupon.code} requires a minimum bag subtotal of ₹${coupon.minSubtotal.toLocaleString('en-IN')}.`,
      });
      return;
    }
    couponCode = coupon.code;
    couponDiscount =
      coupon.type === 'percent' ? Math.round((subtotal * coupon.value) / 100) : coupon.value;
  }

  const discountedSubtotal = Math.max(0, subtotal - couponDiscount);
  const shippingFee = discountedSubtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
  const total = discountedSubtotal + shippingFee;

  try {
    const orderId = crypto.randomUUID();
    const orderNumber = `SS-${new Date().getFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
    const order: OrderRecord = {
      id: orderId,
      orderNumber,
      userId: user.id,
      email: user.email,
      items: orderItems,
      address: parsed.data.address,
      paymentMethod: parsed.data.paymentMethod,
      couponCode,
      subtotal,
      mrpTotal,
      couponDiscount,
      shippingFee,
      total,
      status: 'Awaiting OTP Verification',
      otpVerified: false,
      emailDeliveryMode: 'preview',
      estimatedDelivery: formatEstimatedDelivery(),
      createdAt: new Date().toISOString(),
    };

    const { otpCode } = await issueOtp(user.email, 'order', order.id);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: user.email,
      recipientName: parsed.data.address.fullName,
      category: 'Order Confirmation',
      subject: `Order ${orderNumber} placed — confirmation OTP inside`,
      intro: `Thank you for shopping with ShopSphere. Your order ${orderNumber} has been received. Enter the 6-digit OTP below to confirm your order and release it for dispatch, or keep it handy for delivery verification.`,
      otpCode,
      order,
      footerNote: `Shipping to: ${parsed.data.address.line1}, ${parsed.data.address.city}, ${parsed.data.address.state} ${parsed.data.address.postalCode}.`,
    });

    order.emailDeliveryMode = mailRecord.deliveryMode;
    await insertOrder(order);

    const unreadEmailCount = await countUnreadEmails(user.email);
    res.status(201).json({
      order,
      unreadEmailCount,
      emailDeliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `Order ${orderNumber} placed. Confirmation email and OTP sent to ${user.email}.`
          : `Order ${orderNumber} placed. Check your Mail Inbox for the confirmation email and 6-digit OTP.`,
    });
  } catch (error) {
    sendRouteError(res, 'Order placement failed', error);
  }
});

app.get('/api/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ orders: await getOrdersForUser(req.user!.id) });
  } catch (error) {
    sendRouteError(res, 'Fetch orders failed', error);
  }
});

app.get('/api/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const order = await findOrderForUser(req.params.id, req.user!.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    res.json({ order });
  } catch (error) {
    sendRouteError(res, 'Fetch order failed', error);
  }
});

app.post('/api/orders/:id/verify-otp', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const parsed = verifyOrderOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  try {
    const order = await findOrderForUser(req.params.id, user.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.otpVerified) {
      res.json({ order, message: 'This order is already verified.' });
      return;
    }

    const result = await verifyOtp(user.email, 'order', order.id, parsed.data.otp);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const updated = await markOrderOtpVerified(order.id, user.id);
    res.json({
      order: updated,
      message: `Order ${order.orderNumber} verified and confirmed for dispatch.`,
    });
  } catch (error) {
    sendRouteError(res, 'Verify order OTP failed', error);
  }
});

app.post('/api/orders/:id/resend-otp', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  try {
    const order = await findOrderForUser(req.params.id, user.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.otpVerified) {
      res.status(400).json({ error: 'Order is already verified.' });
      return;
    }

    const { otpCode } = await issueOtp(user.email, 'order', order.id);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: user.email,
      recipientName: order.address.fullName,
      category: 'Order Confirmation',
      subject: `New OTP for order ${order.orderNumber}`,
      intro: `Here is your new 6-digit verification code for order ${order.orderNumber}.`,
      otpCode,
      order,
      footerNote: 'Previous OTP codes for this order have expired.',
    });

    res.json({
      unreadEmailCount: await countUnreadEmails(user.email),
      deliveryMode: mailRecord.deliveryMode,
      message:
        mailRecord.deliveryMode === 'smtp'
          ? `A fresh OTP was emailed to ${user.email}.`
          : `A fresh OTP email was delivered to your Mail Inbox.`,
    });
  } catch (error) {
    sendRouteError(res, 'Resend order OTP failed', error);
  }
});

// ---------- Mail & OTP Inbox (Owner-only) ----------
app.get('/api/emails', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    res.json({ emails: await getEmailsForRecipient(user.email), ...getMailConfigStatus() });
  } catch (error) {
    sendRouteError(res, 'Fetch emails failed', error);
  }
});

app.post('/api/emails/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const updated = await markEmailAsRead(req.params.id, user.email);
    if (!updated) {
      res.status(404).json({ error: 'Email not found.' });
      return;
    }
    res.json({ ok: true, unreadEmailCount: await countUnreadEmails(user.email) });
  } catch (error) {
    sendRouteError(res, 'Mark email read failed', error);
  }
});

// ---------- Vite Dev Middleware / Production Static Assets ----------
async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ShopSphere server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ShopSphere server:', err);
  process.exit(1);
});
