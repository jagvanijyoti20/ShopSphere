import { Check, Copy, LogOut, Mail, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api.ts';
import type { EmailMessage, User } from '../types.ts';

interface AuthModalProps {
  open: boolean;
  user: User | null;
  token: string | null;
  initialMode?: 'login' | 'signup';
  smtpConfigured: boolean;
  onClose: () => void;
  onAuthenticated: (payload: { token: string; user: User; unreadEmailCount: number }) => void;
  onLogout: () => void;
  onOpenInbox: () => void;
  onOpenOrders: () => void;
}

type AuthStep = 'form' | 'otp';

export function AuthModal({
  open,
  user,
  token,
  initialMode = 'login',
  smtpConfigured,
  onClose,
  onAuthenticated,
  onLogout,
  onOpenInbox,
  onOpenOrders,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [step, setStep] = useState<AuthStep>('form');
  const [otpPurpose, setOtpPurpose] = useState<'signup' | 'login'>('signup');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [previewEmail, setPreviewEmail] = useState<EmailMessage | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setStep('form');
      setError('');
      setNotice('');
      setOtp('');
      setPreviewEmail(null);
      setCopiedOtp(false);
    }
  }, [open, initialMode]);

  if (!open) return null;

  const handleCopyOtp = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedOtp(true);
      setOtp(code);
      window.setTimeout(() => setCopiedOtp(false), 1600);
    } catch {
      setOtp(code);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.signup({ name, email, phone, password });
      setOtpPurpose('signup');
      setStep('otp');
      setNotice(result.message);
      setPreviewEmail(result.previewEmail || null);
      setOtp('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (loginMethod === 'password') {
        const result = await api.login({ email, password });
        onAuthenticated(result);
        onClose();
      } else {
        const result = await api.requestLoginOtp(email);
        setOtpPurpose('login');
        setStep('otp');
        setNotice(result.message);
        setPreviewEmail(result.previewEmail || null);
        setOtp('');
      }
    } catch (err) {
      if (err instanceof ApiError && err.data?.requiresOtp) {
        setOtpPurpose('signup');
        setStep('otp');
        setNotice('Verify your email with the 6-digit code to sign in.');
        if (err.data.previewEmail) {
          setPreviewEmail(err.data.previewEmail as EmailMessage);
        }
        setError('');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result =
        otpPurpose === 'signup'
          ? await api.verifySignupOtp({ email, otp })
          : await api.verifyLoginOtp({ email, otp });
      onAuthenticated(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.resendOtp({ email, purpose: otpPurpose });
      setNotice(result.message);
      setPreviewEmail(result.previewEmail || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOutClick = async () => {
    if (token) {
      try {
        await api.logout(token);
      } catch {
        // Proceed with local sign-out
      }
    }
    onLogout();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ShopSphere account"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative bg-white w-full max-w-md border border-[#E5E7EB] max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account modal"
          className="absolute top-4 right-4 h-8 w-8 flex items-center justify-center text-[#626770] hover:text-[#17191C] hover:bg-[#F8F8F7] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {user ? (
          <div className="p-7 space-y-6">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">Signed in</p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-[#17191C]">
                {user.name}
              </h2>
              <p className="mt-1 text-sm text-[#4E535C]">{user.email}</p>
              <p className="text-xs text-[#626770] mt-0.5 tabular-nums">{user.phone}</p>
            </div>

            <div className="pt-4 border-t border-[#E5E7EB] flex items-center gap-2 text-xs text-[#2C4152]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Email verified · Saved wishlist ({user.wishlist.length})</span>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenOrders();
                }}
                className="w-full h-11 px-4 border border-[#D1D5DB] hover:border-[#17191C] text-sm font-medium text-[#17191C] transition-colors"
              >
                View my orders
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInbox();
                }}
                className="w-full h-11 px-4 border border-[#D1D5DB] hover:border-[#17191C] text-sm font-medium text-[#17191C] flex items-center justify-center gap-2 transition-colors"
              >
                <Mail className="w-4 h-4" />
                <span>Open Mail & OTP Inbox</span>
              </button>
              <button
                type="button"
                onClick={handleSignOutClick}
                className="w-full h-11 px-4 bg-[#17191C] hover:bg-[#2C4152] text-sm font-medium text-white flex items-center justify-center gap-2 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : step === 'otp' ? (
          <div className="p-7 space-y-5">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">
                {otpPurpose === 'signup' ? 'Verify your email' : 'One-time sign in'}
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-[#17191C]">
                Enter 6-digit OTP
              </h2>
              <p className="mt-1.5 text-sm text-[#4E535C]">
                Sent to <span className="font-medium text-[#17191C]">{email}</span>
              </p>
            </div>

            {notice && (
              <div className="p-3 bg-[#F8F8F7] border border-[#E5E7EB] text-xs text-[#2C4152]">
                {notice}
              </div>
            )}

            {previewEmail && (
              <div className="p-4 bg-[#F8F8F7] border border-[#D5DCE3] space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-[#626770]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#2C4152]">
                    <Mail className="w-3.5 h-3.5" />
                    Received Email Preview
                  </span>
                  <span>Local Inbox</span>
                </div>
                <p className="text-xs text-[#4E535C] font-medium">{previewEmail.subject}</p>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="font-mono text-xl font-semibold tracking-[0.2em] text-[#2C4152] tabular-nums">
                    {previewEmail.otpCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyOtp(previewEmail.otpCode)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#D1D5DB] hover:border-[#2C4152] text-[#17191C] transition-colors"
                  >
                    {copiedOtp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedOtp ? 'Filled' : 'Use OTP'}</span>
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label htmlFor="auth-otp" className="block text-xs font-medium text-[#17191C] mb-1.5">
                  Verification code
                </label>
                <input
                  id="auth-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full h-12 px-4 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-center font-mono text-xl tracking-[0.35em] tabular-nums"
                />
              </div>

              {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

              <button
                type="submit"
                disabled={busy || otp.length !== 6}
                className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {busy ? 'Verifying...' : otpPurpose === 'signup' ? 'Verify & activate account' : 'Verify & sign in'}
              </button>
            </form>

            <div className="flex items-center justify-between pt-2 border-t border-[#E5E7EB] text-xs">
              <button
                type="button"
                onClick={() => {
                  setStep('form');
                  setError('');
                }}
                className="text-[#626770] hover:text-[#17191C]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleResend}
                disabled={busy}
                className="inline-flex items-center gap-1.5 font-medium text-[#2C4152] hover:underline disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Resend OTP</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-7 space-y-5">
            <div>
              <h2 className="font-display text-3xl font-semibold text-[#17191C]">
                {mode === 'login' ? 'Welcome back' : 'Create your account'}
              </h2>
              <p className="mt-1 text-sm text-[#626770]">
                {mode === 'login'
                  ? 'Sign in to place orders, track deliveries, and view OTP emails.'
                  : 'We send a 6-digit OTP to verify your email on signup.'}
              </p>
            </div>

            <div className="grid grid-cols-2 p-1 bg-[#F1F2F4]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  mode === 'login' ? 'bg-white text-[#17191C] shadow-xs' : 'text-[#626770] hover:text-[#17191C]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  mode === 'signup' ? 'bg-white text-[#17191C] shadow-xs' : 'text-[#626770] hover:text-[#17191C]'
                }`}
              >
                Sign up
              </button>
            </div>

            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="flex items-center gap-4 border-b border-[#E5E7EB] text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('password');
                      setError('');
                    }}
                    className={`pb-2 border-b-2 transition-colors ${
                      loginMethod === 'password'
                        ? 'border-[#2C4152] text-[#17191C]'
                        : 'border-transparent text-[#626770] hover:text-[#17191C]'
                    }`}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('otp');
                      setError('');
                    }}
                    className={`pb-2 border-b-2 transition-colors ${
                      loginMethod === 'otp'
                        ? 'border-[#2C4152] text-[#17191C]'
                        : 'border-transparent text-[#626770] hover:text-[#17191C]'
                    }`}
                  >
                    Email OTP
                  </button>
                </div>

                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-[#17191C] mb-1.5">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-11 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                {loginMethod === 'password' && (
                  <div>
                    <label htmlFor="login-password" className="block text-xs font-medium text-[#17191C] mb-1.5">
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full h-11 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                  </div>
                )}

                {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {busy
                    ? 'Please wait...'
                    : loginMethod === 'password'
                    ? 'Sign in'
                    : 'Send sign-in OTP'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignup} className="space-y-3.5">
                <div>
                  <label htmlFor="signup-name" className="block text-xs font-medium text-[#17191C] mb-1">
                    Full name
                  </label>
                  <input
                    id="signup-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aarav Mehta"
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="signup-email" className="block text-xs font-medium text-[#17191C] mb-1">
                    Email address
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="signup-phone" className="block text-xs font-medium text-[#17191C] mb-1">
                    Mobile number
                  </label>
                  <input
                    id="signup-phone"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="signup-password" className="block text-xs font-medium text-[#17191C] mb-1">
                    Password
                  </label>
                  <input
                    id="signup-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {busy ? 'Sending verification OTP...' : 'Create account & send OTP'}
                </button>
              </form>
            )}

            <p className="text-[11px] leading-relaxed text-[#626770] pt-2 border-t border-[#E5E7EB]">
              {smtpConfigured
                ? 'Live email delivery is enabled via SMTP.'
                : 'Email previews and OTP codes are delivered immediately to the in-app Mail & OTP Inbox until SMTP credentials are configured.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
