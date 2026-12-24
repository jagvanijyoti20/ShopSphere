import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api.ts';
import { logOutFirebase, signInWithGoogle } from '../lib/firebase.ts';
import type { EmailMessage, User } from '../types.ts';

interface AuthModalProps {
  open: boolean;
  user: User | null;
  token: string | null;
  initialMode?: 'login' | 'signup';
  smtpConfigured: boolean;
  onClose: () => void;
  onAuthenticated: (payload: { token: string; user: User; unreadEmailCount: number }) => void;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onOpenInbox: () => void;
  onOpenOrders: () => void;
}

type AuthStep = 'form' | 'otp' | 'forgot' | 'reset';

function getPasswordStrength(value: string): { label: string; score: number; color: string } {
  if (!value) return { label: '', score: 0, color: '#E5E7EB' };
  let score = 0;
  if (value.length >= 8) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;

  if (score <= 1) return { label: 'Weak', score: 1, color: '#B44337' };
  if (score <= 2) return { label: 'Fair', score: 2, color: '#B07D3C' };
  return { label: 'Strong', score: Math.min(4, score), color: '#2C4152' };
}

function OtpDigitInputs({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const handleDigitChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join(''));
      return;
    }
    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, 6);
      onChange(pasted);
      const focusIdx = Math.min(5, pasted.length - 1);
      refs.current[focusIdx]?.focus();
      return;
    }
    const next = [...digits];
    next[index] = cleaned;
    onChange(next.join(''));
    if (index < 5) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      refs.current[index - 1]?.focus();
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    }
    if (e.key === 'ArrowRight' && index < 5) {
      refs.current[index + 1]?.focus();
    }
  };

  return (
    <div
      className="grid grid-cols-6 gap-2"
      onPaste={(e) => {
        const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
        if (pasted) {
          e.preventDefault();
          onChange(pasted);
          refs.current[Math.min(5, pasted.length - 1)]?.focus();
        }
      }}
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          value={digit}
          aria-label={`OTP digit ${index + 1}`}
          onChange={(e) => handleDigitChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          className="h-12 w-full border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-center font-mono text-xl font-semibold text-[#17191C] tabular-nums bg-white disabled:bg-[#F8F8F7]"
        />
      ))}
    </div>
  );
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function AuthModal({
  open,
  user,
  token,
  initialMode = 'login',
  smtpConfigured,
  onClose,
  onAuthenticated,
  onUserUpdated,
  onLogout,
  onOpenInbox,
  onOpenOrders,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [step, setStep] = useState<AuthStep>('form');
  const [otpPurpose, setOtpPurpose] = useState<'signup' | 'login' | 'reset_password'>('signup');

  // Form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');

  // Account & security state (when signed in)
  const [accountTab, setAccountTab] = useState<'profile' | 'security'>('profile');
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [activeSessions, setActiveSessions] = useState<number>(1);
  const [recentEvents, setRecentEvents] = useState<
    Array<{ id: string; eventType: string; detail?: string; createdAt: string }>
  >([]);

  // Timers & feedback
  const [otpExpiresAt, setOtpExpiresAt] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [previewEmail, setPreviewEmail] = useState<EmailMessage | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setStep('form');
    setAccountTab('profile');
    setError('');
    setNotice('');
    setOtp('');
    setNewPassword('');
    setShowPassword(false);
    setPreviewEmail(null);
    setCopiedOtp(false);

    if (user && token) {
      setProfileName(user.name);
      setProfilePhone(user.phone);
      api
        .me(token)
        .then((res) => {
          setActiveSessions(res.activeSessions);
          setRecentEvents(res.recentEvents);
          onUserUpdated(res.user);
        })
        .catch(() => {
          // Keep current view state
        });
    }
  }, [open, initialMode, user?.id, token]);

  useEffect(() => {
    if (!open || (step !== 'otp' && step !== 'reset')) return;
    const tick = () => {
      if (otpExpiresAt) {
        const diff = Math.max(0, Math.floor((new Date(otpExpiresAt).getTime() - Date.now()) / 1000));
        setSecondsLeft(diff);
      }
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, step, otpExpiresAt]);

  if (!open) return null;

  const strength = getPasswordStrength(step === 'reset' ? newPassword : password);

  const handleCopyOtp = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Ignore clipboard restrictions
    }
    setOtp(code);
    setCopiedOtp(true);
    window.setTimeout(() => setCopiedOtp(false), 1600);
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
      setOtpExpiresAt(result.expiresAt);
      setResendCooldown(result.resendCooldownSeconds || 30);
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
        setOtpExpiresAt(result.expiresAt);
        setResendCooldown(result.resendCooldownSeconds || 30);
        setOtp('');
      }
    } catch (err) {
      if (err instanceof ApiError && err.data?.requiresOtp) {
        setOtpPurpose('signup');
        setStep('otp');
        setNotice('Verify your email with the 6-digit code to sign in.');
        if (err.data.expiresAt) setOtpExpiresAt(String(err.data.expiresAt));
        setResendCooldown(30);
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
    if (otp.length !== 6) {
      setError('Enter the 6-digit verification code.');
      return;
    }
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

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.requestPasswordReset(email);
      setOtpPurpose('reset_password');
      setStep('reset');
      setNotice(result.message);
      setPreviewEmail(result.previewEmail || null);
      setOtpExpiresAt(result.expiresAt);
      setResendCooldown(result.resendCooldownSeconds || 30);
      setOtp('');
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request password reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) {
      setError('Enter the 6-digit reset OTP.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const result = await api.resetPassword({ email, otp, newPassword });
      setStep('form');
      setMode('login');
      setLoginMethod('password');
      setPassword('');
      setOtp('');
      setPreviewEmail(null);
      setNotice(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.resendOtp({ email, purpose: otpPurpose });
      setNotice(result.message);
      setPreviewEmail(result.previewEmail || null);
      setOtpExpiresAt(result.expiresAt);
      setResendCooldown(result.resendCooldownSeconds || 30);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    if (!token) return;
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.updateProfile(token, {
        name: profileName,
        phone: profilePhone,
      });
      onUserUpdated(result.user);
      setNotice(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleAuth = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const credential = await signInWithGoogle();
      const idToken = await credential.user.getIdToken();
      const result = await api.syncGoogleUser(idToken);
      onAuthenticated({
        token: idToken,
        user: result.user,
        unreadEmailCount: result.unreadEmailCount,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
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
    try {
      await logOutFirebase();
    } catch {
      // Ignore if not signed in via Firebase
    }
    onLogout();
    onClose();
  };

  const handleSignOutAll = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await api.logoutAll(token);
    } catch {
      // Proceed with local sign-out
    } finally {
      try {
        await logOutFirebase();
      } catch {
        // Ignore if not signed in via Firebase
      }
      setBusy(false);
      onLogout();
      onClose();
    }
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
          <div className="p-7 space-y-5">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">
                Verified member
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-[#17191C]">
                {user.name}
              </h2>
              <p className="mt-0.5 text-sm text-[#4E535C]">{user.email}</p>
            </div>

            <div className="grid grid-cols-2 p-1 bg-[#F1F2F4]">
              <button
                type="button"
                onClick={() => {
                  setAccountTab('profile');
                  setError('');
                  setNotice('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  accountTab === 'profile'
                    ? 'bg-white text-[#17191C] shadow-xs'
                    : 'text-[#626770] hover:text-[#17191C]'
                }`}
              >
                Profile
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountTab('security');
                  setError('');
                  setNotice('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  accountTab === 'security'
                    ? 'bg-white text-[#17191C] shadow-xs'
                    : 'text-[#626770] hover:text-[#17191C]'
                }`}
              >
                Security
              </button>
            </div>

            {notice && (
              <div className="p-3 bg-[#F8F8F7] border border-[#E5E7EB] text-xs text-[#2C4152]">
                {notice}
              </div>
            )}
            {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

            {accountTab === 'profile' ? (
              <div className="space-y-5">
                <form onSubmit={handleSaveProfile} className="space-y-3.5">
                  <div>
                    <label htmlFor="profile-name" className="block text-xs font-medium text-[#17191C] mb-1">
                      Full name
                    </label>
                    <input
                      id="profile-name"
                      type="text"
                      required
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-phone" className="block text-xs font-medium text-[#17191C] mb-1">
                      Mobile number
                    </label>
                    <input
                      id="profile-phone"
                      type="tel"
                      value={profilePhone}
                      onChange={(e) => setProfilePhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full h-10 border border-[#17191C] text-xs font-semibold text-[#17191C] hover:bg-[#17191C] hover:text-white disabled:opacity-50 transition-colors"
                  >
                    {busy ? 'Saving...' : 'Save profile changes'}
                  </button>
                </form>

                <div className="pt-4 border-t border-[#E5E7EB] space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenOrders();
                    }}
                    className="w-full h-10 px-4 border border-[#D1D5DB] hover:border-[#17191C] text-xs font-semibold text-[#17191C] transition-colors"
                  >
                    View my orders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenInbox();
                    }}
                    className="w-full h-10 px-4 border border-[#D1D5DB] hover:border-[#17191C] text-xs font-semibold text-[#17191C] flex items-center justify-center gap-2 transition-colors"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Open Mail & OTP Inbox</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSignOutClick}
                    className="w-full h-10 px-4 bg-[#17191C] hover:bg-[#2C4152] text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-4 bg-[#F8F8F7] border border-[#E5E7EB] space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-[#2C4152] font-semibold">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Account protected</span>
                  </div>
                  <div className="flex justify-between text-[#4E535C]">
                    <span>Email status</span>
                    <span className="font-medium text-[#17191C]">
                      {user.emailVerified ? 'OTP Verified' : 'Pending'}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#4E535C] tabular-nums">
                    <span>Active sessions</span>
                    <span className="font-medium text-[#17191C]">{activeSessions}</span>
                  </div>
                  {user.lastLoginAt && (
                    <div className="flex justify-between text-[#4E535C] tabular-nums">
                      <span>Last sign-in</span>
                      <span className="font-medium text-[#17191C]">
                        {new Date(user.lastLoginAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  )}
                </div>

                {recentEvents.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#17191C]">Recent account activity</p>
                    <ul className="divide-y divide-[#E5E7EB] border border-[#E5E7EB]">
                      {recentEvents.slice(0, 4).map((ev) => (
                        <li key={ev.id} className="px-3 py-2 text-[11px] flex justify-between gap-3">
                          <span className="text-[#3F444D] truncate">
                            {ev.detail || ev.eventType.replaceAll('_', ' ')}
                          </span>
                          <span className="text-[#7D838D] tabular-nums shrink-0">
                            {new Date(ev.createdAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSignOutAll}
                  className="w-full h-10 px-4 border border-[#9E3C32] text-[#9E3C32] hover:bg-[#FAF4F3] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Sign out of all devices</span>
                </button>
              </div>
            )}
          </div>
        ) : step === 'forgot' ? (
          <div className="p-7 space-y-5">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">
                Account recovery
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-[#17191C]">
                Reset password
              </h2>
              <p className="mt-1.5 text-sm text-[#4E535C]">
                Enter your registered email address and we will send a 6-digit OTP to set a new password.
              </p>
            </div>

            <form onSubmit={handleRequestReset} className="space-y-4">
              <div>
                <label htmlFor="reset-email" className="block text-xs font-medium text-[#17191C] mb-1.5">
                  Email address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-11 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                />
              </div>

              {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {busy ? 'Sending reset OTP...' : 'Send reset OTP'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setStep('form');
                setError('');
              }}
              className="text-xs text-[#626770] hover:text-[#17191C]"
            >
              Back to sign in
            </button>
          </div>
        ) : step === 'reset' ? (
          <div className="p-7 space-y-5">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">
                Account recovery
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-[#17191C]">
                Set new password
              </h2>
              <p className="mt-1 text-sm text-[#4E535C]">
                Code sent to <span className="font-medium text-[#17191C]">{email}</span>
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

            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#17191C]">6-digit OTP</span>
                  {otpExpiresAt && (
                    <span className="text-[#626770] tabular-nums">
                      Expires in {formatTimer(secondsLeft)}
                    </span>
                  )}
                </div>
                <OtpDigitInputs value={otp} onChange={setOtp} disabled={busy} />
              </div>

              <div>
                <label htmlFor="new-password" className="block text-xs font-medium text-[#17191C] mb-1">
                  New password
                </label>
                <div className="relative">
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 chars with letters & numbers"
                    className="w-full h-11 pl-3 pr-10 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#626770] hover:text-[#17191C]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {newPassword && (
                  <div className="mt-2 flex items-center gap-2 text-[11px]">
                    <div className="flex-1 h-1 bg-[#E5E7EB] overflow-hidden">
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${(strength.score / 4) * 100}%`,
                          backgroundColor: strength.color,
                        }}
                      />
                    </div>
                    <span style={{ color: strength.color }} className="font-medium">
                      {strength.label}
                    </span>
                  </div>
                )}
              </div>

              {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

              <button
                type="submit"
                disabled={busy || otp.length !== 6}
                className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {busy ? 'Updating password...' : 'Update password'}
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
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResend}
                disabled={busy || resendCooldown > 0}
                className="inline-flex items-center gap-1.5 font-medium text-[#2C4152] hover:underline disabled:opacity-50 tabular-nums"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                </span>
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
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#17191C]">Verification code</span>
                  {otpExpiresAt && (
                    <span className="text-[#626770] tabular-nums">
                      Expires in {formatTimer(secondsLeft)}
                    </span>
                  )}
                </div>
                <OtpDigitInputs value={otp} onChange={setOtp} disabled={busy} />
              </div>

              {error && <p className="text-xs text-[#9E3C32]">{error}</p>}

              <button
                type="submit"
                disabled={busy || otp.length !== 6}
                className="w-full h-11 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {busy
                  ? 'Verifying...'
                  : otpPurpose === 'signup'
                  ? 'Verify & activate account'
                  : 'Verify & sign in'}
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
                disabled={busy || resendCooldown > 0}
                className="inline-flex items-center gap-1.5 font-medium text-[#2C4152] hover:underline disabled:opacity-50 tabular-nums"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                </span>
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
                  ? 'Sign in with your password or an instant email OTP.'
                  : 'Verify your email with a 6-digit OTP to activate your ShopSphere account.'}
              </p>
            </div>

            {notice && (
              <div className="p-3 bg-[#F8F8F7] border border-[#E5E7EB] text-xs text-[#2C4152]">
                {notice}
              </div>
            )}

            <div className="grid grid-cols-2 p-1 bg-[#F1F2F4]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  mode === 'login'
                    ? 'bg-white text-[#17191C] shadow-xs'
                    : 'text-[#626770] hover:text-[#17191C]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                  setNotice('');
                }}
                className={`py-2 text-xs font-semibold transition-colors ${
                  mode === 'signup'
                    ? 'bg-white text-[#17191C] shadow-xs'
                    : 'text-[#626770] hover:text-[#17191C]'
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
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="login-password" className="block text-xs font-medium text-[#17191C]">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setStep('forgot');
                          setError('');
                          setNotice('');
                        }}
                        className="text-xs text-[#2C4152] hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full h-11 pl-3 pr-10 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#626770] hover:text-[#17191C]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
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
                  <div className="relative">
                    <input
                      id="signup-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 8 chars, letter & number"
                      className="w-full h-10 pl-3 pr-10 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#626770] hover:text-[#17191C]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {password && (
                    <div className="mt-2 flex items-center gap-2 text-[11px]">
                      <div className="flex-1 h-1 bg-[#E5E7EB] overflow-hidden">
                        <div
                          className="h-full transition-all"
                          style={{
                            width: `${(strength.score / 4) * 100}%`,
                            backgroundColor: strength.color,
                          }}
                        />
                      </div>
                      <span style={{ color: strength.color }} className="font-medium">
                        {strength.label}
                      </span>
                    </div>
                  )}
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

            <div className="relative flex items-center py-1">
              <div className="flex-1 border-t border-[#E5E7EB]" />
              <span className="px-3 text-[11px] uppercase tracking-[0.06em] text-[#7D838D]">or</span>
              <div className="flex-1 border-t border-[#E5E7EB]" />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleAuth}
              className="w-full h-11 px-4 border border-[#D1D5DB] hover:border-[#17191C] bg-white text-sm font-medium text-[#17191C] flex items-center justify-center gap-2.5 disabled:opacity-50 transition-colors"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
              </svg>
              <span>Continue with Google</span>
            </button>

            <p className="text-[11px] leading-relaxed text-[#626770] pt-2 border-t border-[#E5E7EB]">
              {smtpConfigured
                ? 'Live email delivery is enabled for verification and order OTP messages.'
                : 'Email previews and OTP codes are delivered immediately to your in-app Mail & OTP Inbox until SMTP credentials are configured.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
