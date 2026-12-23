import { Check, Heart, ShieldCheck, ShoppingBag, Star, Truck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatINR } from '../lib/api.ts';
import type { Product } from '../types.ts';
import { ProductMedia } from './ProductMedia.tsx';

interface ProductDetailModalProps {
  product: Product | null;
  isWishlisted: boolean;
  onClose: () => void;
  onAddToBag: (product: Product, size: string) => void;
  onToggleWishlist: (productId: string) => void;
}

export function ProductDetailModal({
  product,
  isWishlisted,
  onClose,
  onAddToBag,
  onToggleWishlist,
}: ProductDetailModalProps) {
  const [selectedSize, setSelectedSize] = useState('');
  const [addedFeedback, setAddedFeedback] = useState(false);

  useEffect(() => {
    if (product) {
      setSelectedSize(product.sizes[Math.min(1, product.sizes.length - 1)] || product.sizes[0]);
      setAddedFeedback(false);
    }
  }, [product]);

  if (!product) return null;

  const discountPct = Math.round(((product.mrp - product.price) / product.mrp) * 100);

  const handleAdd = () => {
    onAddToBag(product, selectedSize);
    setAddedFeedback(true);
    window.setTimeout(() => setAddedFeedback(false), 1400);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative bg-white w-full h-full sm:h-auto sm:max-h-[90vh] max-w-4xl overflow-y-auto grid grid-cols-1 md:grid-cols-2 border border-[#E5E7EB]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close product details"
          className="absolute top-4 right-4 z-10 h-9 w-9 flex items-center justify-center bg-white/95 border border-[#E5E7EB] text-[#17191C] hover:bg-[#F8F8F7] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Left: Product Image */}
        <div className="bg-[#F4F3F0] aspect-[4/5] md:aspect-auto md:min-h-[540px]">
          <ProductMedia product={product} className="h-full w-full" />
        </div>

        {/* Right: Contiguous Purchase Module */}
        <div className="p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div>
              <p className="text-xs uppercase tracking-[0.08em] text-[#626770] font-medium">
                {product.brand} · {product.subCategory}
              </p>
              <h2 className="mt-2 font-display text-3xl font-semibold leading-tight text-[#17191C]">
                {product.name}
              </h2>
              <div className="mt-2 flex items-center gap-2 text-xs text-[#626770] tabular-nums">
                <span className="inline-flex items-center gap-1 text-[#17191C] font-medium">
                  <Star className="w-3.5 h-3.5 fill-[#9E6F32] text-[#9E6F32]" />
                  {product.rating.toFixed(1)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{product.reviewCount} reviews</span>
                <span aria-hidden="true">·</span>
                <span>{product.stock > 10 ? 'In stock' : `Only ${product.stock} left`}</span>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E5E7EB] flex items-baseline gap-3 tabular-nums">
              <span className="text-2xl font-semibold text-[#17191C]">
                {formatINR(product.price)}
              </span>
              <span className="text-sm text-[#7D838D] line-through">
                MRP {formatINR(product.mrp)}
              </span>
              <span className="text-sm font-medium text-[#9E6F32]">{discountPct}% off</span>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#626770] mb-2.5">
                <span className="font-medium text-[#17191C]">Select size</span>
                <span>{product.fit}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {product.sizes.map((size) => {
                  const active = size === selectedSize;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setSelectedSize(size)}
                      className={`min-w-[56px] h-10 px-3 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#2C4152] text-white border-[#2C4152]'
                          : 'bg-white text-[#17191C] border-[#D1D5DB] hover:border-[#17191C]'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={handleAdd}
                className="flex-1 h-12 bg-[#2C4152] hover:bg-[#213240] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {addedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Added to bag</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-4 h-4" />
                    <span>Add to bag</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => onToggleWishlist(product.id)}
                aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
                className={`h-12 w-12 border flex items-center justify-center transition-colors ${
                  isWishlisted
                    ? 'border-[#9E3C32] text-[#9E3C32] bg-[#FAF4F3]'
                    : 'border-[#D1D5DB] text-[#17191C] hover:border-[#17191C]'
                }`}
              >
                <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
              </button>
            </div>

            <p className="text-sm leading-relaxed text-[#4E535C]">{product.description}</p>

            <dl className="pt-4 border-t border-[#E5E7EB] space-y-2 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-[#626770]">Color</dt>
                <dd className="text-[#17191C] font-medium text-right">{product.color}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#626770]">Material</dt>
                <dd className="text-[#17191C] font-medium text-right">{product.fabric}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#626770]">Care</dt>
                <dd className="text-[#17191C] text-right">{product.care}</dd>
              </div>
            </dl>
          </div>

          <div className="pt-4 border-t border-[#E5E7EB] space-y-2 text-xs text-[#4E535C]">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#2C4152] shrink-0" />
              <span>Free express delivery on orders above ₹1,499</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2C4152] shrink-0" />
              <span>Instant order confirmation email with 6-digit verification OTP</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
