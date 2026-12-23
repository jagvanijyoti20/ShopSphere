import { CheckCircle2, Mail, Package, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { api, formatINR } from '../lib/api.ts';
import type { Order, User } from '../types.ts';
import { ProductMedia } from './ProductMedia.tsx';

interface OrdersViewProps {
  user: User | null;
  token: string | null;
  orders: Order[];
  loading: boolean;
  onOrderUpdated: (order: Order, message: string) => void;
  onOtpResent: (unreadEmailCount: number, message: string) => void;
  onOpenInbox: () => void;
  onOpenAuth: () => void;
  onExploreCatalog: () => void;
}

export function OrdersView({
  user,
  token,
  orders,
  loading,
  onOrderUpdated,
  onOtpResent,
  onOpenInbox,
  onOpenAuth,
  onExploreCatalog,
}: OrdersViewProps) {
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (!user || !token) {
    return (
      <section className="max-w-[1320px] mx-auto px-4 sm:px-8 py-24 text-center">
        <Package className="w-10 h-10 text-[#9CA3AF] stroke-[1.5] mx-auto" />
        <h1 className="mt-4 font-display text-4xl font-semibold text-[#17191C]">
          Your Orders
        </h1>
        <p className="mt-2 text-sm text-[#626770] max-w-md mx-auto">
          Sign in to view your placed orders, verify delivery OTP codes, and review confirmation emails.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenAuth}
            className="h-11 px-6 bg-[#2C4152] hover:bg-[#213240] text-white text-sm font-semibold transition-colors"
          >
            Sign in or Sign up
          </button>
          <button
            type="button"
            onClick={onExploreCatalog}
            className="h-11 px-6 border border-[#D1D5DB] hover:border-[#17191C] text-sm font-medium text-[#17191C] transition-colors"
          >
            Browse collection
          </button>
        </div>
      </section>
    );
  }

  const handleVerify = async (orderId: string) => {
    const code = (otpInputs[orderId] || '').trim();
    if (code.length !== 6) {
      setErrors((prev) => ({ ...prev, [orderId]: 'Enter the 6-digit OTP from your email.' }));
      return;
    }
    setErrors((prev) => ({ ...prev, [orderId]: '' }));
    setBusyId(orderId);
    try {
      const result = await api.verifyOrderOtp(token, orderId, code);
      setOtpInputs((prev) => ({ ...prev, [orderId]: '' }));
      onOrderUpdated(result.order, result.message);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [orderId]: err instanceof Error ? err.message : 'Unable to verify OTP.',
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleResend = async (orderId: string) => {
    setErrors((prev) => ({ ...prev, [orderId]: '' }));
    setBusyId(orderId);
    try {
      const result = await api.resendOrderOtp(token, orderId);
      onOtpResent(result.unreadEmailCount, result.message);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [orderId]: err instanceof Error ? err.message : 'Unable to resend OTP.',
      }));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-[#E5E7EB]">
        <div>
          <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">Order history</p>
          <h1 className="mt-1 font-display text-4xl font-semibold text-[#17191C]">
            Orders for {user.name.split(' ')[0]}
          </h1>
        </div>
        <button
          type="button"
          onClick={onOpenInbox}
          className="inline-flex items-center gap-2 h-10 px-4 border border-[#D1D5DB] hover:border-[#2C4152] text-xs font-semibold text-[#17191C] transition-colors self-start sm:self-auto"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>Open Mail & OTP Inbox</span>
        </button>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-[#626770]">Loading your orders...</div>
      ) : orders.length === 0 ? (
        <div className="py-20 text-center">
          <Package className="w-10 h-10 text-[#9CA3AF] stroke-[1.5] mx-auto" />
          <p className="mt-4 font-display text-2xl font-semibold text-[#17191C]">
            No orders placed yet
          </p>
          <p className="mt-1.5 text-sm text-[#626770]">
            Place an order to receive your confirmation email and 6-digit verification OTP.
          </p>
          <button
            type="button"
            onClick={onExploreCatalog}
            className="mt-6 h-11 px-6 bg-[#2C4152] hover:bg-[#213240] text-white text-sm font-semibold transition-colors"
          >
            Explore collection
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#E5E7EB]">
          {orders.map((order) => (
            <article key={order.id} className="py-8 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#626770]">
                    <span className="font-mono font-semibold text-[#17191C]">
                      {order.orderNumber}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Placed{' '}
                      {new Date(order.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{order.paymentMethod}</span>
                    <span aria-hidden="true">·</span>
                    <span>Est. delivery {order.estimatedDelivery}</span>
                  </div>
                  <p
                    className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
                      order.otpVerified ? 'text-[#2C4152]' : 'text-[#9E6F32]'
                    }`}
                  >
                    {order.otpVerified ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    <span>{order.status}</span>
                  </p>
                </div>

                <div className="text-left lg:text-right tabular-nums">
                  <p className="text-xs text-[#626770]">Order total</p>
                  <p className="text-lg font-semibold text-[#17191C]">{formatINR(order.total)}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <ul className="lg:col-span-7 space-y-3">
                  {order.items.map((item, idx) => (
                    <li
                      key={`${order.id}-${item.productId}-${item.size}-${idx}`}
                      className="flex gap-4 items-center"
                    >
                      <div className="w-16 h-20 shrink-0 bg-[#F4F3F0] border border-[#EAECEF] overflow-hidden">
                        <ProductMedia
                          product={{
                            name: item.name,
                            brand: item.brand,
                            color: item.color,
                            imageUrl: item.imageUrl,
                            imagePosition:
                              item.category === 'Women' || item.category === 'Men'
                                ? 'top'
                                : 'center',
                            visualTone: item.visualTone,
                            garmentMotif: item.garmentMotif,
                          }}
                          className="w-full h-full"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] uppercase tracking-[0.06em] text-[#626770]">
                          {item.brand}
                        </p>
                        <p className="text-sm font-semibold text-[#17191C] truncate">{item.name}</p>
                        <p className="text-xs text-[#626770] mt-0.5 tabular-nums">
                          Size {item.size} · Qty {item.quantity} · {formatINR(item.unitPrice)} each
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="lg:col-span-5 space-y-4 bg-[#F8F8F7] border border-[#E5E7EB] p-5">
                  <div className="text-xs text-[#4E535C] space-y-1">
                    <p className="font-semibold text-[#17191C]">Shipping to</p>
                    <p>{order.address.fullName} · {order.address.phone}</p>
                    <p>
                      {order.address.line1}
                      {order.address.line2 ? `, ${order.address.line2}` : ''}, {order.address.city},{' '}
                      {order.address.state} {order.address.postalCode}
                    </p>
                  </div>

                  {!order.otpVerified ? (
                    <div className="pt-4 border-t border-[#E5E7EB] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#17191C]">
                          Verify Order OTP
                        </p>
                        <button
                          type="button"
                          onClick={onOpenInbox}
                          className="text-xs font-medium text-[#2C4152] hover:underline"
                        >
                          View email
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpInputs[order.id] || ''}
                          onChange={(e) =>
                            setOtpInputs((prev) => ({
                              ...prev,
                              [order.id]: e.target.value.replace(/\D/g, '').slice(0, 6),
                            }))
                          }
                          placeholder="6-digit OTP"
                          className="flex-1 h-10 px-3 bg-white border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none font-mono text-sm tracking-[0.2em] tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleVerify(order.id)}
                          className="px-4 h-10 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                        >
                          Confirm
                        </button>
                      </div>
                      {errors[order.id] && (
                        <p className="text-xs text-[#9E3C32]">{errors[order.id]}</p>
                      )}
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleResend(order.id)}
                        className="inline-flex items-center gap-1.5 text-xs text-[#626770] hover:text-[#17191C] disabled:opacity-50"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Resend OTP email</span>
                      </button>
                    </div>
                  ) : (
                    <div className="pt-4 border-t border-[#E5E7EB] text-xs text-[#2C4152] flex items-center justify-between gap-2">
                      <span>OTP verified — preparing shipment</span>
                      <button
                        type="button"
                        onClick={onOpenInbox}
                        className="underline hover:text-[#17191C]"
                      >
                        Receipt
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
