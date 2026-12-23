import { Heart, Plus } from 'lucide-react';
import { formatINR } from '../lib/api.ts';
import type { Product } from '../types.ts';
import { ProductMedia } from './ProductMedia.tsx';

interface ProductCardProps {
  product: Product;
  isWishlisted: boolean;
  mediaAspectClass?: string;
  onOpen: (product: Product) => void;
  onToggleWishlist: (productId: string) => void;
  onQuickAdd: (product: Product) => void;
}

export function ProductCard({
  product,
  isWishlisted,
  mediaAspectClass = 'aspect-[4/5]',
  onOpen,
  onToggleWishlist,
  onQuickAdd,
}: ProductCardProps) {
  const discountPct = Math.round(((product.mrp - product.price) / product.mrp) * 100);

  return (
    <article className="group flex flex-col break-inside-avoid">
      <div className={`relative ${mediaAspectClass} w-full overflow-hidden bg-[#F4F3F0] border border-[#EAECEF]`}>
        <button
          type="button"
          onClick={() => onOpen(product)}
          aria-label={`View ${product.brand} ${product.name}`}
          className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C4152]"
        >
          <ProductMedia product={product} className="h-full w-full" />
        </button>

        <button
          type="button"
          onClick={() => onToggleWishlist(product.id)}
          aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
          className={`absolute top-3 right-3 h-9 w-9 flex items-center justify-center rounded-full bg-white/90 backdrop-blur-sm transition-colors hover:bg-white ${
            isWishlisted ? 'text-[#9E3C32]' : 'text-[#3F444D]'
          }`}
        >
          <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
        </button>

        <div className="absolute inset-x-0 bottom-0 p-3 translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100 transition-all duration-200 ease-out">
          <button
            type="button"
            onClick={() => onQuickAdd(product)}
            className="w-full h-10 bg-white/95 hover:bg-[#2C4152] hover:text-white text-[#17191C] text-xs font-semibold tracking-[0.02em] flex items-center justify-center gap-1.5 border border-[#E5E7EB] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Quick add · {product.sizes[Math.min(1, product.sizes.length - 1)]}</span>
          </button>
        </div>
      </div>

      <div className="pt-3.5 flex flex-col gap-1 flex-1">
        <div className="flex items-center justify-between gap-2 text-xs text-[#626770]">
          <span className="uppercase tracking-[0.06em] font-medium truncate">
            {product.brand}
          </span>
          {product.tag && <span className="shrink-0 text-[#9E6F32]">{product.tag}</span>}
        </div>

        <button
          type="button"
          onClick={() => onOpen(product)}
          className="text-left text-[15px] font-semibold text-[#17191C] leading-snug hover:text-[#2C4152] transition-colors line-clamp-1"
        >
          {product.name}
        </button>

        <div className="text-xs text-[#626770] flex items-center gap-1.5">
          <span>{product.subCategory}</span>
          <span aria-hidden="true">·</span>
          <span>{product.color}</span>
        </div>

        <div className="mt-1 pt-1 flex items-baseline gap-2.5 tabular-nums">
          <span className="text-[15px] font-semibold text-[#17191C]">
            {formatINR(product.price)}
          </span>
          <span className="text-xs text-[#7D838D] line-through">{formatINR(product.mrp)}</span>
          <span className="text-xs font-medium text-[#9E6F32]">{discountPct}% off</span>
        </div>
      </div>
    </article>
  );
}
