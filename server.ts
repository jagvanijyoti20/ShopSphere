import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { z } from 'zod';
import {
  createSession,
  hashPassword,
  issueOtp,
  requireAuth,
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
import { mutateDb, readDb } from './server/db.ts';
import { dispatchOtpEmail, getMailConfigStatus } from './server/mail.ts';
import type { EmailMessageRecord, OrderItem, OrderRecord } from './server/types.ts';

dotenv.config();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Basic security headers compatible with AI Studio iframe preview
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

// Validation schemas
const signupSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(80),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[+\d][\d\s-]{7,15}$/, 'Enter a valid mobile number.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(100),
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

// ---------- Health & Store Info ----------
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

// ---------- Authentication & OTP Routes ----------
app.post('/api/auth/signup', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`signup:${clientIp}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many signup attempts. Please wait a few minutes.' });
    return;
  }

  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup details.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = readDb();
  const existing = db.users.find((u) => u.email === email);

  if (existing && existing.emailVerified) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }

  const { hash, salt } = hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  const userId = existing ? existing.id : crypto.randomUUID();

  mutateDb((store) => {
    if (existing) {
      const target = store.users.find((u) => u.id === existing.id);
      if (target) {
        target.name = parsed.data.name;
        target.phone = parsed.data.phone;
        target.passwordHash = hash;
        target.passwordSalt = salt;
      }
    } else {
      store.users.push({
        id: userId,
        name: parsed.data.name,
        email,
        phone: parsed.data.phone,
        passwordHash: hash,
        passwordSalt: salt,
        emailVerified: false,
        createdAt: now,
        wishlist: [],
      });
    }
  });

  const { otpCode, expiresAt } = issueOtp(email, 'signup', userId);
  const mailRecord = await dispatchOtpEmail({
    recipientEmail: email,
    recipientName: parsed.data.name,
    category: 'Signup Verification',
    subject: 'Verify your ShopSphere account',
    intro: 'Welcome to ShopSphere. Use the one-time code below to verify your email address and activate your account.',
    otpCode,
    footerNote: 'If you did not create a ShopSphere account, you can safely ignore this email.',
  });

  res.status(201).json({
    requiresOtp: true,
    purpose: 'signup',
    email,
    expiresAt,
    deliveryMode: mailRecord.deliveryMode,
    message:
      mailRecord.deliveryMode === 'smtp'
        ? `Verification OTP sent to ${email}.`
        : `Verification email queued in the Mail Inbox for ${email}.`,
    previewEmail: getSafePreviewPayload(mailRecord),
  });
});

app.post('/api/auth/verify-signup-otp', (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = readDb();
  const user = db.users.find((u) => u.email === email);
  if (!user) {
    res.status(404).json({ error: 'Account not found for this email.' });
    return;
  }

  const result = verifyOtp(email, 'signup', user.id, parsed.data.otp);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }

  const verifiedUser = mutateDb((store) => {
    const target = store.users.find((u) => u.id === user.id);
    if (!target) {
      return null;
    }
    target.emailVerified = true;
    return target;
  });

  if (!verifiedUser) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const token = createSession(verifiedUser.id);
  const unreadEmailCount = readDb().emails.filter((e) => e.recipientEmail === email && !e.read).length;

  res.json({
    token,
    user: toPublicUser(verifiedUser),
    unreadEmailCount,
    message: 'Email verified. Welcome to ShopSphere.',
  });
});

app.post('/api/auth/login', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`login:${clientIp}`, 30, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login details.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = readDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash, user.passwordSalt)) {
    res.status(401).json({ error: 'Incorrect email or password.' });
    return;
  }

  if (!user.emailVerified) {
    const { otpCode, expiresAt } = issueOtp(email, 'signup', user.id);
    const mailRecord = await dispatchOtpEmail({
      recipientEmail: email,
      recipientName: user.name,
      category: 'Signup Verification',
      subject: 'Verify your ShopSphere account',
      intro: 'Your account needs email verification before signing in. Enter the OTP below to continue.',
      otpCode,
      footerNote: 'If you did not try to sign in, you can safely ignore this message.',
    });

    res.status(403).json({
      requiresOtp: true,
      purpose: 'signup',
      email,
      expiresAt,
      deliveryMode: mailRecord.deliveryMode,
      error: 'Please verify your email address with the OTP sent to you.',
      previewEmail: getSafePreviewPayload(mailRecord),
    });
    return;
  }

  const token = createSession(user.id);
  const unreadEmailCount = db.emails.filter((e) => e.recipientEmail === email && !e.read).length;

  res.json({
    token,
    user: toPublicUser(user),
    unreadEmailCount,
  });
});

app.post('/api/auth/request-login-otp', async (req, res) => {
  const clientIp = req.ip || 'local';
  if (!checkRateLimit(`login-otp:${clientIp}`, 15, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
    return;
  }

  const parsed = emailOnlySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid email.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const user = readDb().users.find((u) => u.email === email);
  if (!user) {
    res.status(404).json({ error: 'No ShopSphere account found for this email. Create an account first.' });
    return;
  }

  const { otpCode, expiresAt } = issueOtp(email, 'login', user.id);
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
    deliveryMode: mailRecord.deliveryMode,
    message:
      mailRecord.deliveryMode === 'smtp'
        ? `Sign-in OTP sent to ${email}.`
        : `Sign-in OTP queued in the Mail Inbox for ${email}.`,
    previewEmail: getSafePreviewPayload(mailRecord),
  });
});

app.post('/api/auth/verify-login-otp', (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const user = readDb().users.find((u) => u.email === email);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const result = verifyOtp(email, 'login', user.id, parsed.data.otp);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }

  if (!user.emailVerified) {
    mutateDb((store) => {
      const target = store.users.find((u) => u.id === user.id);
      if (target) target.emailVerified = true;
    });
  }

  const freshUser = readDb().users.find((u) => u.id === user.id)!;
  const token = createSession(freshUser.id);
  const unreadEmailCount = readDb().emails.filter((e) => e.recipientEmail === email && !e.read).length;

  res.json({
    token,
    user: toPublicUser(freshUser),
    unreadEmailCount,
  });
});

app.post('/api/auth/resend-otp', async (req, res) => {
  const schema = z.object({
    email: z.string().trim().email().max(120),
    purpose: z.enum(['signup', 'login']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resend request.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  if (!checkRateLimit(`resend:${email}`, 5, 5 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many resend requests. Please wait a minute.' });
    return;
  }

  const user = readDb().users.find((u) => u.email === email);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const { otpCode, expiresAt } = issueOtp(email, parsed.data.purpose, user.id);
  const mailRecord = await dispatchOtpEmail({
    recipientEmail: email,
    recipientName: user.name,
    category: parsed.data.purpose === 'signup' ? 'Signup Verification' : 'Login OTP',
    subject:
      parsed.data.purpose === 'signup'
        ? 'Your new ShopSphere verification code'
        : 'Your new ShopSphere sign-in code',
    intro: 'Here is a fresh one-time code as requested. Previous codes are no longer valid.',
    otpCode,
    footerNote: 'Valid for 10 minutes.',
  });

  res.json({
    expiresAt,
    deliveryMode: mailRecord.deliveryMode,
    message:
      mailRecord.deliveryMode === 'smtp'
        ? `A fresh OTP was sent to ${email}.`
        : `A fresh OTP email is ready in your Mail Inbox.`,
    previewEmail: getSafePreviewPayload(mailRecord),
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionToken) {
    revokeSession(req.sessionToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const unreadEmailCount = readDb().emails.filter(
    (e) => e.recipientEmail === user.email && !e.read
  ).length;
  res.json({
    user: toPublicUser(user),
    unreadEmailCount,
  });
});

// ---------- Wishlist ----------
app.post('/api/wishlist/toggle', requireAuth, (req: AuthenticatedRequest, res) => {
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

  const userId = req.user!.id;
  const wishlist = mutateDb((db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user) return [];
    const idx = user.wishlist.indexOf(product.id);
    if (idx >= 0) {
      user.wishlist.splice(idx, 1);
    } else {
      user.wishlist.push(product.id);
    }
    return [...user.wishlist];
  });

  res.json({ wishlist });
});

// ---------- Orders & Order Confirmation OTP ----------
app.post('/api/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order details.' });
    return;
  }

  // Recompute authoritative totals on the server from real catalog prices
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

  const { otpCode } = issueOtp(user.email, 'order', order.id);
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

  mutateDb((db) => {
    db.orders.unshift(order);
  });

  const unreadEmailCount = readDb().emails.filter(
    (e) => e.recipientEmail === user.email && !e.read
  ).length;

  res.status(201).json({
    order,
    unreadEmailCount,
    emailDeliveryMode: mailRecord.deliveryMode,
    message:
      mailRecord.deliveryMode === 'smtp'
        ? `Order ${orderNumber} placed. Confirmation email and OTP sent to ${user.email}.`
        : `Order ${orderNumber} placed. Check your Mail Inbox for the confirmation email and 6-digit OTP.`,
  });
});

app.get('/api/orders', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const orders = readDb().orders.filter((o) => o.userId === user.id);
  res.json({ orders });
});

app.get('/api/orders/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const order = readDb().orders.find((o) => o.id === req.params.id && o.userId === user.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  res.json({ order });
});

app.post('/api/orders/:id/verify-otp', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const parsed = verifyOrderOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
    return;
  }

  const order = readDb().orders.find((o) => o.id === req.params.id && o.userId === user.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.otpVerified) {
    res.json({ order, message: 'This order is already verified.' });
    return;
  }

  const result = verifyOtp(user.email, 'order', order.id, parsed.data.otp);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }

  const updated = mutateDb((db) => {
    const target = db.orders.find((o) => o.id === order.id && o.userId === user.id);
    if (!target) return null;
    target.otpVerified = true;
    target.otpVerifiedAt = new Date().toISOString();
    target.status = 'Confirmed for Dispatch';
    return target;
  });

  res.json({
    order: updated,
    message: `Order ${order.orderNumber} verified and confirmed for dispatch.`,
  });
});

app.post('/api/orders/:id/resend-otp', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const order = readDb().orders.find((o) => o.id === req.params.id && o.userId === user.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.otpVerified) {
    res.status(400).json({ error: 'Order is already verified.' });
    return;
  }

  const { otpCode } = issueOtp(user.email, 'order', order.id);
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

  const unreadEmailCount = readDb().emails.filter(
    (e) => e.recipientEmail === user.email && !e.read
  ).length;

  res.json({
    unreadEmailCount,
    deliveryMode: mailRecord.deliveryMode,
    message:
      mailRecord.deliveryMode === 'smtp'
        ? `A fresh OTP was emailed to ${user.email}.`
        : `A fresh OTP email was delivered to your Mail Inbox.`,
  });
});

// ---------- Mail & OTP Inbox (Owner-only) ----------
app.get('/api/emails', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const emails = readDb().emails.filter((e) => e.recipientEmail === user.email);
  res.json({ emails, ...getMailConfigStatus() });
});

app.post('/api/emails/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const updated = mutateDb((db) => {
    const email = db.emails.find(
      (e) => e.id === req.params.id && e.recipientEmail === user.email
    );
    if (!email) return null;
    email.read = true;
    return email;
  });
  if (!updated) {
    res.status(404).json({ error: 'Email not found.' });
    return;
  }
  const unreadEmailCount = readDb().emails.filter(
    (e) => e.recipientEmail === user.email && !e.read
  ).length;
  res.json({ ok: true, unreadEmailCount });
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
