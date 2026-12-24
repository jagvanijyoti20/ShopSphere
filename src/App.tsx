import { ArrowRight, Check, Columns3, LayoutGrid, Mail, Search, ShieldCheck, Truck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer.tsx';
import { Header } from './components/Header.tsx';
import { MailInboxDrawer } from './components/MailInboxDrawer.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { ProductCard } from './components/ProductCard.tsx';
import { ProductDetailModal } from './components/ProductDetailModal.tsx';
import { onAuthStateChanged } from 'firebase/auth';
import { api } from './lib/api.ts';
import { auth } from './lib/firebase.ts';
import type { CartItem, Coupon, EmailMessage, Order, Product, User } from './types.ts';

const HERO_IMAGE_URL = '/src/assets/images/hero_fashion_editorial_1798011110606.jpg';
const CATEGORIES = ['All', 'Women', 'Men', 'Footwear', 'Accessories'];

export default function App() {
  const [activeView, setActiveView] = useState<'shop' | 'orders'>('shop');
  const [promoDismissed, setPromoDismissed] = useState(false);

  // Catalog state
  const [products, setProducts] = useState<Product[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [freeShippingThreshold, setFreeShippingThreshold] = useState(1499);
  const [standardShippingFee, setStandardShippingFee] = useState(149);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('featured');
  const [layoutMode, setLayoutMode] = useState<'grid' | 'lookbook'>('grid');

  // Auth & user state (Bearer token strictly held in React memory)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [unreadEmailCount, setUnreadEmailCount] = useState(0);
  const [smtpConfigured, setSmtpConfigured] = useState(false);

  // Commerce state
  const [bag, setBag] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [emails, setEmails] = useState<EmailMessage[]>([]);
  const [emailsLoading, setEmailsLoading] = useState(false);

  // Overlays & modals
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [bagOpen, setBagOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3400);
  }, []);

  // Load health status once
  useEffect(() => {
    api
      .health()
      .then((res) => setSmtpConfigured(res.smtpConfigured))
      .catch(() => {});
  }, []);

  // Restore Google Firebase session if signed in (fetches fresh short-lived ID token)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) return;
      try {
        const idToken = await firebaseUser.getIdToken();
        const synced = await api.syncGoogleUser(idToken);
        setToken(idToken);
        setUser(synced.user);
        setUnreadEmailCount(synced.unreadEmailCount);
        const [ordersRes, emailsRes] = await Promise.all([
          api.getOrders(idToken).catch(() => ({ orders: [] })),
          api.getEmails(idToken).catch(() => ({ emails: [], smtpConfigured: false })),
        ]);
        setOrders(ordersRes.orders);
        setEmails(emailsRes.emails);
      } catch {
        // Non-blocking
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch filtered catalog from backend API
  useEffect(() => {
    let cancelled = false;
    setCatalogLoading(true);
    const timer = window.setTimeout(() => {
      api
        .getProducts({
          category: selectedCategory,
          q: searchQuery.trim() || undefined,
          sort: sortBy,
        })
        .then((res) => {
          if (cancelled) return;
          setProducts(res.products);
          setCoupons(res.coupons);
          setFreeShippingThreshold(res.freeShippingThreshold);
          setStandardShippingFee(res.standardShippingFee);
        })
        .catch(() => {
          if (!cancelled) setProducts([]);
        })
        .finally(() => {
          if (!cancelled) setCatalogLoading(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedCategory, searchQuery, sortBy]);

  const loadOrders = useCallback(async (activeToken: string) => {
    setOrdersLoading(true);
    try {
      const res = await api.getOrders(activeToken);
      setOrders(res.orders);
    } catch {
      setOrders([]);
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  const loadEmails = useCallback(async (activeToken: string) => {
    setEmailsLoading(true);
    try {
      const res = await api.getEmails(activeToken);
      setEmails(res.emails);
      setSmtpConfigured(res.smtpConfigured);
      setUnreadEmailCount(res.emails.filter((e) => !e.read).length);
    } catch {
      setEmails([]);
    } finally {
      setEmailsLoading(false);
    }
  }, []);

  const handleAuthenticated = (payload: {
    token: string;
    user: User;
    unreadEmailCount: number;
  }) => {
    setToken(payload.token);
    setUser(payload.user);
    setUnreadEmailCount(payload.unreadEmailCount);
    void loadOrders(payload.token);
    void loadEmails(payload.token);
    showToast(`Signed in as ${payload.user.name.split(' ')[0]}.`);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setOrders([]);
    setEmails([]);
    setUnreadEmailCount(0);
    setActiveView('shop');
    showToast('You have been signed out.');
  };

  const handleAddToBag = (product: Product, size: string) => {
    setBag((prev) => {
      const existing = prev.find((i) => i.product.id === product.id && i.size === size);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id && i.size === size
            ? { ...i, quantity: Math.min(10, i.quantity + 1) }
            : i
        );
      }
      return [...prev, { product, size, quantity: 1 }];
    });
    showToast(`Added ${product.name} (${size}) to bag.`);
  };

  const handleQuickAdd = (product: Product) => {
    const defaultSize = product.sizes[Math.min(1, product.sizes.length - 1)] || product.sizes[0];
    handleAddToBag(product, defaultSize);
  };

  const handleUpdateQty = (productId: string, size: string, delta: number) => {
    setBag((prev) =>
      prev
        .map((item) =>
          item.product.id === productId && item.size === size
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveItem = (productId: string, size: string) => {
    setBag((prev) => prev.filter((item) => !(item.product.id === productId && item.size === size)));
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user || !token) {
      setAuthMode('login');
      setAuthOpen(true);
      showToast('Sign in to save items to your wishlist.');
      return;
    }
    try {
      const res = await api.toggleWishlist(token, productId);
      setUser((prev) => (prev ? { ...prev, wishlist: res.wishlist } : prev));
    } catch {
      showToast('Unable to update wishlist.');
    }
  };

  const handleOpenInbox = () => {
    if (!user || !token) {
      setAuthMode('login');
      setAuthOpen(true);
      return;
    }
    setInboxOpen(true);
    void loadEmails(token);
  };

  const handleMarkEmailRead = async (emailId: string) => {
    if (!token) return;
    try {
      const res = await api.markEmailRead(token, emailId);
      setEmails((prev) => prev.map((e) => (e.id === emailId ? { ...e, read: true } : e)));
      setUnreadEmailCount(res.unreadEmailCount);
    } catch {
      // Non-blocking
    }
  };

  const handleOrderPlaced = (payload: {
    order: Order;
    unreadEmailCount: number;
    message: string;
  }) => {
    setBag([]);
    setBagOpen(false);
    setOrders((prev) => [payload.order, ...prev]);
    setUnreadEmailCount(payload.unreadEmailCount);
    setActiveView('orders');
    if (token) {
      void loadEmails(token);
    }
    showToast(payload.message);
  };

  const handleSelectCategory = (category: string) => {
    setSelectedCategory(category);
    setActiveView('shop');
    const section = document.getElementById('collection');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const bagCount = bag.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#17191C]">
      <Header
        activeView={activeView}
        selectedCategory={selectedCategory}
        user={user}
        bagCount={bagCount}
        unreadEmailCount={unreadEmailCount}
        promoDismissed={promoDismissed}
        onDismissPromo={() => setPromoDismissed(true)}
        onNavigateHome={() => {
          setActiveView('shop');
          setSelectedCategory('All');
          setSearchQuery('');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onSelectCategory={handleSelectCategory}
        onNavigateOrders={() => {
          setActiveView('orders');
          if (token) void loadOrders(token);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenAuth={() => {
          setAuthMode('login');
          setAuthOpen(true);
        }}
        onOpenBag={() => setBagOpen(true)}
        onOpenInbox={handleOpenInbox}
      />

      <main className="flex-1">
        {activeView === 'orders' ? (
          <OrdersView
            user={user}
            token={token}
            orders={orders}
            loading={ordersLoading}
            onOrderUpdated={(updated, message) => {
              setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
              showToast(message);
            }}
            onOtpResent={(unread, message) => {
              setUnreadEmailCount(unread);
              if (token) void loadEmails(token);
              showToast(message);
            }}
            onOpenInbox={handleOpenInbox}
            onOpenAuth={() => {
              setAuthMode('login');
              setAuthOpen(true);
            }}
            onExploreCatalog={() => setActiveView('shop')}
          />
        ) : (
          <>
            {/* Section 1: Editorial Campaign Hero */}
            <section className="relative w-full h-[540px] sm:h-[600px] lg:h-[640px] bg-[#1F2429] overflow-hidden">
              <img
                src={HERO_IMAGE_URL}
                alt="Models wearing ShopSphere tailored linen blazer and slate overshirt inside a sunlit architectural gallery"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-black/10"
              />
              <div className="absolute inset-0 max-w-[1320px] mx-auto px-4 sm:px-8 flex flex-col justify-end pb-14 sm:pb-20">
                <div className="max-w-xl text-white">
                  <p className="text-xs uppercase tracking-[0.14em] text-white/85">
                    Autumn–Winter Edit · Women, Men & Essentials
                  </p>
                  <h1
                    className="mt-3 font-display font-semibold tracking-[-0.015em] leading-[1.06]"
                    style={{
                      fontSize: 'clamp(2.5rem, 4.6vw, 4rem)',
                      textWrap: 'balance',
                    }}
                  >
                    Tailored forms for everyday wear.
                  </h1>
                  <p className="mt-4 text-sm sm:text-base text-white/85 leading-relaxed max-w-md">
                    Handpicked contemporary labels with express shipping, instant email receipts, and OTP-verified order confirmation.
                  </p>
                  <div className="mt-7 flex flex-wrap items-center gap-4">
                    <a
                      href="#collection"
                      className="inline-flex items-center gap-2 h-12 px-7 bg-white text-[#17191C] hover:bg-[#F1F2F4] text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Explore collection</span>
                      <ArrowRight className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        if (user) {
                          setActiveView('orders');
                          if (token) void loadOrders(token);
                        } else {
                          setAuthMode('signup');
                          setAuthOpen(true);
                        }
                      }}
                      className="text-sm font-medium text-white border-b border-white/60 hover:border-white py-1 transition-colors whitespace-nowrap shrink-0"
                    >
                      {user ? 'Track my orders' : 'Create account'}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Featured Collection Grid */}
            <section
              id="collection"
              className="max-w-[1320px] mx-auto px-4 sm:px-8 py-14 sm:py-20"
            >
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-[#E5E7EB]">
                <div>
                  <p className="text-xs uppercase tracking-[0.08em] text-[#626770]">
                    Curated catalog
                  </p>
                  <h2 className="mt-1 font-display text-3xl sm:text-4xl font-semibold text-[#17191C]">
                    {selectedCategory === 'All' ? 'Featured Collection' : `${selectedCategory} Edit`}
                  </h2>
                </div>

                {/* Interactive Filter Controls */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div
                    className="flex items-center gap-1 p-1 bg-[#F1F2F4] overflow-x-auto"
                    role="tablist"
                    aria-label="Filter by category"
                  >
                    {CATEGORIES.map((category) => {
                      const active = selectedCategory === category;
                      return (
                        <button
                          key={category}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedCategory(category)}
                          className={`px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-white text-[#17191C] shadow-xs'
                              : 'text-[#626770] hover:text-[#17191C]'
                          }`}
                        >
                          {category}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="relative flex-1 sm:w-52">
                      <span className="sr-only">Search products</span>
                      <Search className="w-3.5 h-3.5 text-[#626770] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search brands or styles"
                        className="w-full h-9 pl-9 pr-3 border border-[#D1D5DB] focus:border-[#2C4152] focus:outline-none text-xs"
                      />
                    </label>

                    <label className="shrink-0">
                      <span className="sr-only">Sort products</span>
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        className="h-9 px-3 border border-[#D1D5DB] bg-white focus:border-[#2C4152] focus:outline-none text-xs font-medium text-[#17191C]"
                      >
                        <option value="featured">Featured</option>
                        <option value="price_asc">Price: Low to high</option>
                        <option value="price_desc">Price: High to low</option>
                        <option value="rating">Top rated</option>
                        <option value="discount">Biggest savings</option>
                      </select>
                    </label>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-4 text-xs text-[#626770] tabular-nums">
                <div className="flex items-center gap-3">
                  <span>
                    {catalogLoading
                      ? 'Updating selection...'
                      : `${products.length} style${products.length === 1 ? '' : 's'}`}
                  </span>
                  {(selectedCategory !== 'All' || searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategory('All');
                        setSearchQuery('');
                      }}
                      className="text-[#2C4152] hover:underline"
                    >
                      Clear filters
                    </button>
                  )}
                </div>

                <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F2F4]">
                  <button
                    type="button"
                    onClick={() => setLayoutMode('grid')}
                    aria-pressed={layoutMode === 'grid'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      layoutMode === 'grid'
                        ? 'bg-white text-[#17191C] shadow-xs'
                        : 'text-[#626770] hover:text-[#17191C]'
                    }`}
                  >
                    <LayoutGrid className="w-3 h-3" />
                    <span>Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode('lookbook')}
                    aria-pressed={layoutMode === 'lookbook'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      layoutMode === 'lookbook'
                        ? 'bg-white text-[#17191C] shadow-xs'
                        : 'text-[#626770] hover:text-[#17191C]'
                    }`}
                  >
                    <Columns3 className="w-3 h-3" />
                    <span>Lookbook</span>
                  </button>
                </div>
              </div>

              {catalogLoading ? (
                <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-7 gap-y-10">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="space-y-3 animate-pulse">
                      <div className="aspect-[4/5] bg-[#F1F2F4]" />
                      <div className="h-3 w-24 bg-[#F1F2F4]" />
                      <div className="h-4 w-48 bg-[#F1F2F4]" />
                    </div>
                  ))}
                </div>
              ) : products.length === 0 ? (
                <div className="py-20 text-center">
                  <p className="font-display text-2xl font-semibold text-[#17191C]">
                    No styles match your search
                  </p>
                  <p className="mt-1.5 text-sm text-[#626770]">
                    Try clearing your search term or switching categories.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('All');
                      setSearchQuery('');
                    }}
                    className="mt-5 h-10 px-5 border border-[#17191C] text-xs font-semibold text-[#17191C] hover:bg-[#17191C] hover:text-white transition-colors"
                  >
                    Show all products
                  </button>
                </div>
              ) : layoutMode === 'lookbook' ? (
                <div className="mt-8 columns-1 sm:columns-2 lg:columns-3 gap-7 space-y-8">
                  {products.map((product, index) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      mediaAspectClass={
                        index % 4 === 0
                          ? 'aspect-[3/4]'
                          : index % 4 === 1
                          ? 'aspect-square'
                          : index % 4 === 2
                          ? 'aspect-[3/4]'
                          : 'aspect-[4/3]'
                      }
                      isWishlisted={Boolean(user?.wishlist.includes(product.id))}
                      onOpen={setActiveProduct}
                      onToggleWishlist={handleToggleWishlist}
                      onQuickAdd={handleQuickAdd}
                    />
                  ))}
                </div>
              ) : (
                <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-7 gap-y-10">
                  {products.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      isWishlisted={Boolean(user?.wishlist.includes(product.id))}
                      onOpen={setActiveProduct}
                      onToggleWishlist={handleToggleWishlist}
                      onQuickAdd={handleQuickAdd}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Section 3: Brand Craft & Service Assurance */}
            <section className="border-t border-[#E5E7EB] bg-[#F8F8F7]">
              <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-14 sm:py-16 grid grid-cols-1 md:grid-cols-3 gap-10">
                <div className="space-y-2.5">
                  <Truck className="w-5 h-5 text-[#2C4152] stroke-[1.75]" />
                  <h3 className="text-base font-semibold text-[#17191C]">
                    Express Doorstep Delivery
                  </h3>
                  <p className="text-sm leading-relaxed text-[#626770]">
                    Complimentary express shipping on orders over ₹1,499 with transparent dispatch tracking in your account.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <Mail className="w-5 h-5 text-[#2C4152] stroke-[1.75]" />
                  <h3 className="text-base font-semibold text-[#17191C]">
                    Instant Email & OTP Confirmation
                  </h3>
                  <p className="text-sm leading-relaxed text-[#626770]">
                    Every signup, sign-in, and placed order dispatches a verification email with a time-limited 6-digit OTP.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#2C4152] stroke-[1.75]" />
                  <h3 className="text-base font-semibold text-[#17191C]">
                    Server-Verified Pricing & Orders
                  </h3>
                  <p className="text-sm leading-relaxed text-[#626770]">
                    Totals, coupons, and stock are validated directly on our backend server before every order confirmation.
                  </p>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E5E7EB] bg-white">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div>
            <p className="font-display text-2xl font-semibold text-[#17191C]">ShopSphere</p>
            <p className="mt-1 text-xs text-[#626770]">
              Contemporary apparel, footwear, and accessories.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#4E535C]">
            <button
              type="button"
              onClick={() => handleSelectCategory('Women')}
              className="hover:text-[#17191C]"
            >
              Women
            </button>
            <button
              type="button"
              onClick={() => handleSelectCategory('Men')}
              className="hover:text-[#17191C]"
            >
              Men
            </button>
            <button
              type="button"
              onClick={() => handleSelectCategory('Footwear')}
              className="hover:text-[#17191C]"
            >
              Footwear
            </button>
            <button
              type="button"
              onClick={() => handleSelectCategory('Accessories')}
              className="hover:text-[#17191C]"
            >
              Accessories
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveView('orders');
                if (token) void loadOrders(token);
              }}
              className="hover:text-[#17191C]"
            >
              Orders
            </button>
            <button type="button" onClick={handleOpenInbox} className="hover:text-[#17191C]">
              Mail & OTP Inbox
            </button>
          </div>
        </div>
        <div className="border-t border-[#F1F2F4]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#7D838D]">
            <span>© {new Date().getFullYear()} ShopSphere. All rights reserved.</span>
            <span>Promo codes: SPHERE10 · WELCOME250</span>
          </div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <ProductDetailModal
        product={activeProduct}
        isWishlisted={Boolean(activeProduct && user?.wishlist.includes(activeProduct.id))}
        onClose={() => setActiveProduct(null)}
        onAddToBag={handleAddToBag}
        onToggleWishlist={handleToggleWishlist}
      />

      <AuthModal
        open={authOpen}
        user={user}
        token={token}
        initialMode={authMode}
        smtpConfigured={smtpConfigured}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
        onUserUpdated={(updated) => setUser(updated)}
        onLogout={handleLogout}
        onOpenInbox={handleOpenInbox}
        onOpenOrders={() => {
          setActiveView('orders');
          if (token) void loadOrders(token);
        }}
      />

      <CartCheckoutDrawer
        open={bagOpen}
        items={bag}
        coupons={coupons}
        freeShippingThreshold={freeShippingThreshold}
        standardShippingFee={standardShippingFee}
        user={user}
        token={token}
        onClose={() => setBagOpen(false)}
        onUpdateQty={handleUpdateQty}
        onRemoveItem={handleRemoveItem}
        onRequestAuth={() => {
          setBagOpen(false);
          setAuthMode('login');
          setAuthOpen(true);
        }}
        onOrderPlaced={handleOrderPlaced}
      />

      <MailInboxDrawer
        open={inboxOpen}
        emails={emails}
        smtpConfigured={smtpConfigured}
        loading={emailsLoading}
        onClose={() => setInboxOpen(false)}
        onMarkRead={handleMarkEmailRead}
      />

      {/* Toast feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] px-4 py-3 bg-[#17191C] text-white text-xs font-medium flex items-center gap-2 shadow-lg"
        >
          <Check className="w-3.5 h-3.5 text-[#E8C589] shrink-0" />
          <span className="truncate">{toast}</span>
        </div>
      )}
    </div>
  );
}
