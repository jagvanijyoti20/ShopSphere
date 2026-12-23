import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { mutateDb } from './db.ts';
import type { EmailMessageRecord, OrderRecord } from './types.ts';

function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

export function getMailConfigStatus(): { smtpConfigured: boolean } {
  return { smtpConfigured: isSmtpConfigured() };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildEmailHtml(message: {
  recipientName: string;
  subject: string;
  intro: string;
  otpCode: string;
  orderNumber?: string;
  orderTotal?: number;
  itemSummary?: string[];
  footerNote: string;
}): string {
  const itemsBlock =
    message.itemSummary && message.itemSummary.length > 0
      ? `<div style="margin:20px 0;padding:16px;background:#F8F8F7;border:1px solid #E5E7EB;">
          <p style="margin:0 0 10px;font-size:12px;color:#626770;text-transform:uppercase;letter-spacing:0.06em;">Order Summary</p>
          ${message.itemSummary
            .map((line) => `<p style="margin:4px 0;font-size:14px;color:#17191C;">${escapeHtml(line)}</p>`)
            .join('')}
          ${
            typeof message.orderTotal === 'number'
              ? `<p style="margin:12px 0 0;padding-top:10px;border-top:1px solid #E5E7EB;font-size:14px;font-weight:600;color:#17191C;">Total: ₹${message.orderTotal.toLocaleString('en-IN')}</p>`
              : ''
          }
        </div>`
      : '';

  return `<!doctype html>
  <html>
    <body style="margin:0;padding:32px 16px;background:#F8F8F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#17191C;">
      <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EB;padding:32px;">
        <p style="margin:0 0 24px;font-family:Georgia,serif;font-size:24px;font-weight:600;letter-spacing:-0.01em;color:#17191C;">ShopSphere</p>
        <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#17191C;">${escapeHtml(message.subject)}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#3F444D;">Hi ${escapeHtml(message.recipientName)},</p>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3F444D;">${escapeHtml(message.intro)}</p>
        <div style="margin:24px 0;padding:20px;background:#F1F2F4;text-align:center;">
          <p style="margin:0 0 6px;font-size:12px;color:#626770;">One-Time Verification Code</p>
          <p style="margin:0;font-family:'Courier New',monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;color:#2C4152;">${escapeHtml(message.otpCode)}</p>
          <p style="margin:8px 0 0;font-size:12px;color:#626770;">Valid for 10 minutes</p>
        </div>
        ${itemsBlock}
        <p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#626770;">${escapeHtml(message.footerNote)}</p>
      </div>
    </body>
  </html>`;
}

async function sendViaSmtp(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<boolean> {
  if (!isSmtpConfigured()) {
    return false;
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
  return true;
}

export async function dispatchOtpEmail(params: {
  recipientEmail: string;
  recipientName: string;
  category: EmailMessageRecord['category'];
  subject: string;
  intro: string;
  otpCode: string;
  footerNote: string;
  order?: OrderRecord;
}): Promise<EmailMessageRecord> {
  const itemSummary = params.order
    ? params.order.items.map((item) => `${item.quantity}x ${item.brand} ${item.name} (${item.size}) — ₹${(item.unitPrice * item.quantity).toLocaleString('en-IN')}`)
    : undefined;

  const textParts = [
    `ShopSphere`,
    ``,
    `Hi ${params.recipientName},`,
    ``,
    params.intro,
    ``,
    `Your 6-digit OTP: ${params.otpCode}`,
    `This code expires in 10 minutes.`,
  ];

  if (params.order && itemSummary) {
    textParts.push(``, `Order ${params.order.orderNumber} Summary:`);
    textParts.push(...itemSummary.map((line) => `- ${line}`));
    textParts.push(`Total: ₹${params.order.total.toLocaleString('en-IN')} (${params.order.paymentMethod})`);
    textParts.push(`Estimated Delivery: ${params.order.estimatedDelivery}`);
  }
  textParts.push(``, params.footerNote);

  const bodyText = textParts.join('\n');
  const html = buildEmailHtml({
    recipientName: params.recipientName,
    subject: params.subject,
    intro: params.intro,
    otpCode: params.otpCode,
    orderNumber: params.order?.orderNumber,
    orderTotal: params.order?.total,
    itemSummary,
    footerNote: params.footerNote,
  });

  let deliveryMode: 'smtp' | 'preview' = 'preview';
  try {
    const sent = await sendViaSmtp({
      to: params.recipientEmail,
      subject: params.subject,
      text: bodyText,
      html,
    });
    if (sent) {
      deliveryMode = 'smtp';
    }
  } catch {
    deliveryMode = 'preview';
  }

  const record: EmailMessageRecord = {
    id: crypto.randomUUID(),
    recipientEmail: params.recipientEmail.trim().toLowerCase(),
    recipientName: params.recipientName,
    subject: params.subject,
    category: params.category,
    bodyText,
    otpCode: params.otpCode,
    orderNumber: params.order?.orderNumber,
    orderTotal: params.order?.total,
    itemSummary,
    deliveryMode,
    read: false,
    createdAt: new Date().toISOString(),
  };

  mutateDb((db) => {
    db.emails.unshift(record);
    // Keep last 120 messages in the local store
    if (db.emails.length > 120) {
      db.emails = db.emails.slice(0, 120);
    }
  });

  return record;
}
