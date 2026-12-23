import { Check, Copy, Mail, X } from 'lucide-react';
import { useState } from 'react';
import { formatINR } from '../lib/api.ts';
import type { EmailMessage } from '../types.ts';

interface MailInboxDrawerProps {
  open: boolean;
  emails: EmailMessage[];
  smtpConfigured: boolean;
  loading: boolean;
  onClose: () => void;
  onMarkRead: (emailId: string) => void;
}

export function MailInboxDrawer({
  open,
  emails,
  smtpConfigured,
  loading,
  onClose,
  onMarkRead,
}: MailInboxDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const activeEmail = emails.find((e) => e.id === selectedId) || emails[0] || null;

  const handleSelect = (email: EmailMessage) => {
    setSelectedId(email.id);
    if (!email.read) {
      onMarkRead(email.id);
    }
  };

  const handleCopy = async (email: EmailMessage) => {
    try {
      await navigator.clipboard.writeText(email.otpCode);
      setCopiedId(email.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45"
      role="dialog"
      aria-modal="true"
      aria-label="Mail and OTP Inbox"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="bg-white w-full max-w-2xl h-full flex flex-col border-l border-[#E5E7EB]">
        <div className="h-16 px-6 border-b border-[#E5E7EB] flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#17191C]">
              Mail & OTP Inbox
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inbox"
            className="h-8 w-8 flex items-center justify-center text-[#626770] hover:text-[#17191C] hover:bg-[#F8F8F7]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-2.5 bg-[#F8F8F7] border-b border-[#E5E7EB] text-xs text-[#4E535C]">
          {smtpConfigured
            ? 'SMTP is configured — copies of your verification and order emails are also archived here.'
            : 'Local Mail Preview mode — every signup, sign-in, and order confirmation email arrives here immediately with your 6-digit OTP.'}
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center text-sm text-[#626770]">
            Loading messages...
          </div>
        ) : emails.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Mail className="w-10 h-10 text-[#9CA3AF] stroke-[1.5]" />
            <p className="mt-4 font-display text-2xl font-semibold text-[#17191C]">
              No emails yet
            </p>
            <p className="mt-1.5 text-sm text-[#626770] max-w-xs">
              Order confirmations and verification OTP codes sent to your account appear here.
            </p>
          </div>
        ) : (
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-12 min-h-0">
            <ul className="sm:col-span-5 border-b sm:border-b-0 sm:border-r border-[#E5E7EB] overflow-y-auto divide-y divide-[#E5E7EB] max-h-56 sm:max-h-none">
              {emails.map((email) => {
                const isSelected = activeEmail?.id === email.id;
                return (
                  <li key={email.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(email)}
                      className={`w-full text-left p-4 transition-colors ${
                        isSelected ? 'bg-[#F1F2F4]' : 'hover:bg-[#F8F8F7]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#626770]">
                        <span className={!email.read ? 'font-semibold text-[#2C4152]' : ''}>
                          {email.category}
                        </span>
                        <span className="tabular-nums shrink-0">
                          {new Date(email.createdAt).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p
                        className={`mt-1 text-xs leading-snug line-clamp-2 ${
                          !email.read ? 'font-semibold text-[#17191C]' : 'text-[#3F444D]'
                        }`}
                      >
                        {email.subject}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>

            {activeEmail && (
              <div className="sm:col-span-7 overflow-y-auto p-6 space-y-5">
                <div className="space-y-1.5 border-b border-[#E5E7EB] pb-4">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#626770]">
                    <span>{activeEmail.category}</span>
                    <span>
                      {activeEmail.deliveryMode === 'smtp' ? 'SMTP Delivered' : 'Preview Delivered'}
                    </span>
                  </div>
                  <h3 className="font-display text-2xl font-semibold text-[#17191C] leading-snug">
                    {activeEmail.subject}
                  </h3>
                  <p className="text-xs text-[#626770]">
                    To: {activeEmail.recipientEmail}
                  </p>
                </div>

                <div className="p-5 bg-[#F8F8F7] border border-[#E5E7EB] text-center space-y-2">
                  <p className="text-xs text-[#626770]">One-Time Verification Code</p>
                  <p className="font-mono text-3xl font-semibold tracking-[0.26em] text-[#2C4152] tabular-nums">
                    {activeEmail.otpCode}
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => handleCopy(activeEmail)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#D1D5DB] hover:border-[#2C4152] text-xs font-medium text-[#17191C] transition-colors"
                    >
                      {copiedId === activeEmail.id ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy OTP</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {activeEmail.itemSummary && activeEmail.itemSummary.length > 0 && (
                  <div className="p-4 border border-[#E5E7EB] space-y-2">
                    <p className="text-xs font-semibold text-[#17191C]">
                      Order {activeEmail.orderNumber} Summary
                    </p>
                    <ul className="space-y-1 text-xs text-[#4E535C]">
                      {activeEmail.itemSummary.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                    {typeof activeEmail.orderTotal === 'number' && (
                      <p className="pt-2 border-t border-[#E5E7EB] text-xs font-semibold text-[#17191C] tabular-nums">
                        Total: {formatINR(activeEmail.orderTotal)}
                      </p>
                    )}
                  </div>
                )}

                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#4E535C]">
                  {activeEmail.bodyText}
                </pre>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
