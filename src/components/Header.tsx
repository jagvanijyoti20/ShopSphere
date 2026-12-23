import { Mail, Menu, ShoppingBag, User as UserIcon, X } from 'lucide-react';
import { useState } from 'react';
import type { User } from '../types.ts';

interface HeaderProps {
  activeView: 'shop' | 'orders';
  selectedCategory: string;
  user: User | null;
  bagCount: number;
  unreadEmailCount: number;
  promoDismissed: boolean;
  onDismissPromo: () => void;
  onNavigateHome: () => void;
  onSelectCategory: (category: string) => void;
  onNavigateOrders: () => void;
  onOpenAuth: () => void;
  onOpenBag: () => void;
  onOpenInbox: () => void;
}

const NAV_CATEGORIES = ['Women', 'Men', 'Footwear', 'Accessories'];

export function Header({
  activeView,
  selectedCategory,
  user,
  bagCount,
  unreadEmailCount,
  promoDismissed,
  onDismissPromo,
  onNavigateHome,
  onSelectCategory,
  onNavigateOrders,
  onOpenAuth,
  onOpenBag,
  onOpenInbox,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-[#E5E7EB]">
      {!promoDismissed && (
        <div className="bg-[#2C4152] text-white h-9 px-4 sm:px-8 flex items-center justify-between text-xs tracking-[0.01em]">
          <span className="truncate mx-auto">
            Free express delivery over ₹1,499 · New orders receive an instant confirmation email and OTP
          </span>
          <button
            type="button"
            onClick={onDismissPromo}
            aria-label="Dismiss announcement"
            className="ml-3 shrink-0 p-1 text-white/80 hover:text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <header className="max-w-[1320px] mx-auto h-16 px-4 sm:px-8 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={onNavigateHome}
          className="font-display text-[26px] font-semibold tracking-[-0.02em] text-[#17191C] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C4152] rounded-sm"
        >
          ShopSphere
        </button>

        {/* Zone 2: Primary Navigation (5 concise links) */}
        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4E535C]"
        >
          {NAV_CATEGORIES.map((category) => {
            const isActive = activeView === 'shop' && selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => onSelectCategory(category)}
                className={`whitespace-nowrap shrink-0 py-1 border-b transition-colors ${
                  isActive
                    ? 'text-[#17191C] border-[#17191C]'
                    : 'border-transparent hover:text-[#17191C] hover:border-[#D1D5DB]'
                }`}
              >
                {category}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onNavigateOrders}
            className={`whitespace-nowrap shrink-0 py-1 border-b transition-colors ${
              activeView === 'orders'
                ? 'text-[#17191C] border-[#17191C]'
                : 'border-transparent hover:text-[#17191C] hover:border-[#D1D5DB]'
            }`}
          >
            Orders
          </button>
        </nav>

        {/* Zone 3: Primary Action & Compact Utility Access */}
        <div className="flex items-center gap-3 sm:gap-4 shrink-0">
          {user && (
            <button
              type="button"
              onClick={onOpenInbox}
              aria-label="Open mail and OTP inbox"
              className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-[#4E535C] hover:text-[#17191C] transition-colors whitespace-nowrap shrink-0 py-1.5 px-2 rounded-md hover:bg-[#F8F8F7]"
            >
              <Mail className="w-4 h-4" />
              <span>Inbox{unreadEmailCount > 0 ? ` (${unreadEmailCount})` : ''}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4E535C] hover:text-[#17191C] transition-colors whitespace-nowrap shrink-0 py-1.5 px-2 rounded-md hover:bg-[#F8F8F7]"
          >
            <UserIcon className="w-4 h-4" />
            <span className="hidden sm:inline truncate max-w-[110px]">
              {user ? user.name.split(' ')[0] : 'Sign in'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenBag}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2C4152] hover:bg-[#213240] rounded-sm transition-colors whitespace-nowrap shrink-0"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span className="tabular-nums">Bag ({bagCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="md:hidden p-2 text-[#17191C] hover:bg-[#F8F8F7] rounded-sm"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="md:hidden border-t border-[#E5E7EB] bg-white px-4 py-3 flex flex-col gap-1">
          {['All', ...NAV_CATEGORIES].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                onSelectCategory(cat);
                setMobileMenuOpen(false);
              }}
              className="text-left py-2.5 px-2 text-sm font-medium text-[#17191C] hover:bg-[#F8F8F7] rounded-sm"
            >
              {cat === 'All' ? 'All Collection' : cat}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onNavigateOrders();
              setMobileMenuOpen(false);
            }}
            className="text-left py-2.5 px-2 text-sm font-medium text-[#17191C] hover:bg-[#F8F8F7] rounded-sm"
          >
            Orders
          </button>
          {user && (
            <button
              type="button"
              onClick={() => {
                onOpenInbox();
                setMobileMenuOpen(false);
              }}
              className="text-left py-2.5 px-2 text-sm font-medium text-[#17191C] hover:bg-[#F8F8F7] rounded-sm"
            >
              Mail & OTP Inbox{unreadEmailCount > 0 ? ` (${unreadEmailCount})` : ''}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
