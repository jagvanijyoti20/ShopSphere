import { ArrowLeft, Minus, Plus, ShieldCheck, ShoppingBag, Tag, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, formatINR } from '../lib/api.ts';
import type { CartItem, Coupon, Order, PaymentMethod, User } from '../types.ts';
import { ProductMedia } from './ProductMedia.tsx';

interface CartCheckoutDrawerProps {
  open: boolean;
  items: CartItem[];
  coupons: Coupon[];
  freeShippingThreshold: number;
  standardShippingFee: number;
  user: User | null;
  token: string | null;
  onClose: () => void;
  onUpdateQty: (productId: string, size: string, delta: number) => void;
  onRemoveItem: (productId: string, size: string) => void;
  onRequestAuth: () => void;
  onOrderPlaced: (payload: { order: Order; unreadEmailCount: number; message: string }) => void;
}

export function CartCheckoutDrawer({
  open,
  items,
  coupons,
  freeShippingThreshold,
  standardShippingFee,
  user,
  token,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onRequestAuth,
  onOrderPlaced,
}: CartCheckoutDrawerProps) {
  const [step, setStep] = useState<'bag' | 'checkout'>('bag');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [couponError, setCouponError] = useState('');

  // Shipping form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [line1, setLine1] = useState('');
  const [line2, setLine2] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setCouponError('');
      if (user) {
        if (!fullName) setFullName(user.name);
        if (!phone) setPhone(user.phone);
      }
      if (items.length === 0) {
        setStep('bag');
      }
    }
  }, [open, user, items.length, fullName, phone]);

  if (!open) return null;

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const mrpTotal = items.reduce((sum, item) => sum + item.product.mrp * item.quantity, 0);
  const catalogSavings = Math.max(0, mrpTotal - subtotal);

  const couponDiscount =
    appliedCoupon && subtotal >= appliedCoupon.minSubtotal
      ? appliedCoupon.type === 'percent'
        ? Math.round((subtotal * appliedCoupon.value) / 100)
        : appliedCoupon.value
      : 0;

  const afterCoupon = Math.max(0, subtotal - couponDiscount);
  const shippingFee = afterCoupon === 0 || afterCoupon >= freeShippingThreshold ? 0 : standardShippingFee;
  const total = afterCoupon + shippingFee;
  const remainingForFreeShip = Math.max(0, freeShippingThreshold - afterCoupon);

  const handleApplyCoupon = (codeRaw?: string) => {
    setCouponError('');
    const code = (codeRaw ?? couponInput).trim().toUpperCase();
    if (!code) return;
    const match = coupons.find((c) => c.code === code);
    if (!match) {
      setCouponError(`Coupon "${code}" not recognized.`);
      return;
    }
    if (subtotal < match.minSubtotal) {
      setCouponError(`Add ${formatINR(match.minSubtotal - subtotal)} more to use ${match.code}.`);
      return;
    }
    setAppliedCoupon(match);
    setCouponInput(match.code);
  };

  const handleProceedToCheckout = () => {
    if (!user || !token) {
      onRequestAuth();
      return;
    }
    setStep('checkout');
    setError('');
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onRequestAuth();
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const response = await api.placeOrder(token, {
        items: items.map((i) => ({
          productId: i.product.id,
          size: i.size,
          quantity: i.quantity,
        })),
        address: {
          fullName,
          phone,
          line1,
          line2: line2.trim() || undefined,
          city,
          state: stateName,
          postalCode,
        },
        paymentMethod,
        couponCode: appliedCoupon ? appliedCoupon.code : undefined,
      });
      setAppliedCoupon(null);
      setCouponInput('');
      setStep('bag');
      onOrderPlaced(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place order.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping bag and checkout"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="bg-white w-full max-w-lg h-full flex flex-col border-l border-[#E5E7EB]">
        {/* Header */}
        <div className="h-16 px-6 border-b border-[#E5E7EB] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            {step === 'checkout' && (
              <button
                type="button"
                onClick={() => setStep('bag')}
                aria-label="Back to bag"
                className="p-1 -ml-1 text-[#4E535C] hover:text-[#17191C]"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className="font-display text-2xl font-semibold text-[#17191C]">
              {step === 'bag' ? 'Shopping Bag' : 'Checkout'}
            </h2>
            {step === 'bag' && (
              <span className="text-xs text-[#626770] tabular-nums">
                ({items.reduce((s, i) => s + i.quantity, 0)} items)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shopping bag"
            className="h-8 w-8 flex items-center justify-center text-[#626770] hover:text-[#17191C] hover:bg-[#F8F8F7]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {items.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <ShoppingBag className="w-10 h-10 text-[#9CA3AF] stroke-[1.5]" />
            <p className="mt-4 font-display text-2xl font-semibold text-[#17191C]">
              Your bag is empty
            </p>
            <p className="mt-1.5 text-sm text-[#626770] max-w-xs">
              Explore our curated collection of apparel, footwear, and leather accessories.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-6 px-6 h-11 bg-[#2C4152] hover:bg-[#213240] text-white text-sm font-semibold transition-colors"
            >
              Continue shopping
            </button>
          </div>
        ) : step === 'bag' ? (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {remainingForFreeShip > 0 ? (
                <p className="text-xs text-[#4E535C] pb-3 border-b border-[#E5E7EB]">
                  Add <span className="font-semibold text-[#17191C] tabular-nums">{formatINR(remainingForFreeShip)}</span> more for free express shipping.
                </p>
              ) : (
                <p className="text-xs text-[#2C4152] pb-3 border-b border-[#E5E7EB] font-medium">
                  Your order qualifies for free express shipping.
                </p>
              )}

              <ul className="divide-y divide-[#E5E7EB]">
                {items.map((item) => (
                  <li key={`${item.product.id}-${item.size}`} className="py-4 first:pt-0 flex gap-4">
                    <div className="w-20 h-24 shrink-0 bg-[#F4F3F0] border border-[#EAECEF] overflow-hidden">
                      <ProductMedia product={item.product} className="w-full h-full" />
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] uppercase tracking-[0.06em] text-[#626770]">
                            {item.product.brand}
                          </p>
                          <p className="text-sm font-semibold text-[#17191C] truncate">
                            {item.product.name}
                          </p>
                          <p className="text-xs text-[#626770] mt-0.5">
                            Size {item.size} · {item.product.color}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.product.id, item.size)}
                          aria-label={`Remove ${item.product.name}`}
                          className="p-1 text-[#7D838D] hover:text-[#9E3C32]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-2">
                        <div className="inline-flex items-center border border-[#D1D5DB]">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.product.id, item.size, -1)}
                            aria-label="Decrease quantity"
                            className="h-7 w-7 flex items-center justify-center text-[#17191C] hover:bg-[#F8F8F7]"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-7 text-center text-xs font-semibold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.product.id, item.size, 1)}
                            aria-label="Increase quantity"
                            className="h-7 w-7 flex items-center justify-center text-[#17191C] hover:bg-[#F8F8F7]"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <span className="text-sm font-semibold text-[#17191C] tabular-nums">
                          {formatINR(item.product.price * item.quantity)}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              {/* Coupons */}
              <div className="pt-4 border-t border-[#E5E7EB] space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#17191C]">
                  <Tag className="w-3.5 h-3.5 text-[#9E6F32]" />
                  <span>Apply promo code</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="SPHERE10"
                    className="flex-1 h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-xs font-mono uppercase tracking-[0.06em]"
                  />
                  <button
                    type="button"
                    onClick={() => handleApplyCoupon()}
                    className="px-4 h-10 border border-[#17191C] text-xs font-semibold text-[#17191C] hover:bg-[#17191C] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Apply
                  </button>
                </div>
                {couponError && <p className="text-xs text-[#9E3C32]">{couponError}</p>}
                {appliedCoupon && (
                  <div className="flex items-center justify-between text-xs text-[#2C4152] bg-[#F8F8F7] px-3 py-2 border border-[#E5E7EB]">
                    <span>
                      <span className="font-mono font-semibold">{appliedCoupon.code}</span> applied (−{formatINR(couponDiscount)})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponInput('');
                      }}
                      className="text-[#626770] hover:text-[#17191C]"
                    >
                      Remove
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#626770]">
                  {coupons.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleApplyCoupon(c.code)}
                      className="hover:text-[#2C4152] underline underline-offset-2"
                    >
                      {c.code}: {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer Totals */}
            <div className="p-6 border-t border-[#E5E7EB] bg-[#F8F8F7] space-y-3 shrink-0">
              <dl className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between text-[#626770]">
                  <dt>Bag MRP</dt>
                  <dd>{formatINR(mrpTotal)}</dd>
                </div>
                <div className="flex justify-between text-[#2C4152]">
                  <dt>Store savings</dt>
                  <dd>−{formatINR(catalogSavings)}</dd>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-[#2C4152]">
                    <dt>Coupon ({appliedCoupon?.code})</dt>
                    <dd>−{formatINR(couponDiscount)}</dd>
                  </div>
                )}
                <div className="flex justify-between text-[#626770]">
                  <dt>Express shipping</dt>
                  <dd>{shippingFee === 0 ? 'Free' : formatINR(shippingFee)}</dd>
                </div>
                <div className="flex justify-between text-sm font-semibold text-[#17191C] pt-2 border-t border-[#E5E7EB]">
                  <dt>Order Total</dt>
                  <dd>{formatINR(total)}</dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={handleProceedToCheckout}
                className="w-full h-12 bg-[#2C4152] hover:bg-[#213240] text-white text-sm font-semibold transition-colors"
              >
                {user ? 'Proceed to checkout' : 'Sign in to checkout'}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handlePlaceOrder} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              <div className="space-y-3.5">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#626770]">
                  Delivery Address
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ship-name" className="block text-xs font-medium text-[#17191C] mb-1">
                      Full name
                    </label>
                    <input
                      id="ship-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ship-phone" className="block text-xs font-medium text-[#17191C] mb-1">
                      Phone number
                    </label>
                    <input
                      id="ship-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="ship-line1" className="block text-xs font-medium text-[#17191C] mb-1">
                    Street address
                  </label>
                  <input
                    id="ship-line1"
                    type="text"
                    required
                    value={line1}
                    onChange={(e) => setLine1(e.target.value)}
                    placeholder="House no., building, street"
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="ship-line2" className="block text-xs font-medium text-[#17191C] mb-1">
                    Landmark / apartment (optional)
                  </label>
                  <input
                    id="ship-line2"
                    type="text"
                    value={line2}
                    onChange={(e) => setLine2(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="ship-city" className="block text-xs font-medium text-[#17191C] mb-1">
                      City
                    </label>
                    <input
                      id="ship-city"
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ship-state" className="block text-xs font-medium text-[#17191C] mb-1">
                      State
                    </label>
                    <input
                      id="ship-state"
                      type="text"
                      required
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ship-pin" className="block text-xs font-medium text-[#17191C] mb-1">
                      PIN code
                    </label>
                    <input
                      id="ship-pin"
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full h-10 px-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-sm tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-[#E5E7EB] space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#626770]">
                  Payment Method
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {(['UPI', 'Card', 'COD'] as PaymentMethod[]).map((method) => {
                    const active = paymentMethod === method;
                    return (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setPaymentMethod(method)}
                        className={`h-11 text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-[#2C4152] text-white border-[#2C4152]'
                            : 'bg-white text-[#17191C] border-[#D1D5DB] hover:border-[#17191C]'
                        }`}
                      >
                        {method === 'COD' ? 'Cash on Delivery' : method}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3.5 bg-[#F8F8F7] border border-[#E5E7EB] flex items-start gap-2.5 text-xs text-[#4E535C]">
                <ShieldCheck className="w-4 h-4 text-[#2C4152] shrink-0 mt-0.5" />
                <span>
                  After placing your order, we email a receipt and 6-digit OTP to{' '}
                  <strong className="text-[#17191C]">{user?.email}</strong> to confirm dispatch.
                </span>
              </div>

              {error && <p className="text-xs text-[#9E3C32]">{error}</p>}
            </div>

            <div className="p-6 border-t border-[#E5E7EB] bg-[#F8F8F7] space-y-3 shrink-0">
              <div className="flex items-center justify-between text-sm font-semibold text-[#17191C] tabular-nums">
                <span>Total payable</span>
                <span>{formatINR(total)}</span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 bg-[#2C4152] hover:bg-[#213240] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {submitting ? 'Placing order & sending OTP...' : `Place order · ${formatINR(total)}`}
              </button>
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
