import type {
  CatalogResponse,
  EmailMessage,
  Order,
  PaymentMethod,
  Product,
  ShippingAddress,
  User,
} from '../types.ts';

export class ApiError extends Error {
  status: number;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  if (!response.ok) {
    const message =
      typeof payload.error === 'string'
        ? payload.error
        : 'Something went wrong. Please try again.';
    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}

export function formatINR(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export const api = {
  health: () =>
    request<{ ok: boolean; smtpConfigured: boolean }>('/api/health'),

  syncGoogleUser: (idToken: string) =>
    request<{ user: User; unreadEmailCount: number; activeSessions: number }>(
      '/api/auth/google',
      { method: 'POST' },
      idToken
    ),

  getProducts: (params?: { category?: string; q?: string; sort?: string; brand?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'All') qs.set('category', params.category);
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.brand) qs.set('brand', params.brand);
    const query = qs.toString();
    return request<CatalogResponse>(`/api/products${query ? `?${query}` : ''}`);
  },

  getProduct: (id: string) => request<{ product: Product }>(`/api/products/${encodeURIComponent(id)}`),

  signup: (data: { name: string; email: string; phone: string; password: string }) =>
    request<{
      requiresOtp: boolean;
      purpose: 'signup';
      email: string;
      expiresAt: string;
      resendCooldownSeconds: number;
      deliveryMode: 'smtp' | 'preview';
      message: string;
      previewEmail?: EmailMessage;
    }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  verifySignupOtp: (data: { email: string; otp: string }) =>
    request<{
      token: string;
      user: User;
      unreadEmailCount: number;
      activeSessions: number;
      message: string;
    }>('/api/auth/verify-signup-otp', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  login: (data: { email: string; password: string }) =>
    request<{
      token: string;
      user: User;
      unreadEmailCount: number;
      activeSessions: number;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  requestLoginOtp: (email: string) =>
    request<{
      requiresOtp: boolean;
      purpose: 'login';
      email: string;
      expiresAt: string;
      resendCooldownSeconds: number;
      deliveryMode: 'smtp' | 'preview';
      message: string;
      previewEmail?: EmailMessage;
    }>('/api/auth/request-login-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  verifyLoginOtp: (data: { email: string; otp: string }) =>
    request<{
      token: string;
      user: User;
      unreadEmailCount: number;
      activeSessions: number;
    }>('/api/auth/verify-login-otp', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  requestPasswordReset: (email: string) =>
    request<{
      requiresOtp: boolean;
      purpose: 'reset_password';
      email: string;
      expiresAt: string;
      resendCooldownSeconds: number;
      deliveryMode: 'smtp' | 'preview';
      message: string;
      previewEmail?: EmailMessage;
    }>('/api/auth/request-password-reset', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (data: { email: string; otp: string; newPassword: string }) =>
    request<{ ok: boolean; message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  resendOtp: (data: { email: string; purpose: 'signup' | 'login' | 'reset_password' }) =>
    request<{
      expiresAt: string;
      resendCooldownSeconds: number;
      deliveryMode: 'smtp' | 'preview';
      message: string;
      previewEmail?: EmailMessage;
    }>('/api/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  logout: (token: string) =>
    request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, token),

  logoutAll: (token: string) =>
    request<{ ok: boolean; revoked: number }>('/api/auth/logout-all', { method: 'POST' }, token),

  me: (token: string) =>
    request<{
      user: User;
      unreadEmailCount: number;
      activeSessions: number;
      recentEvents: Array<{
        id: string;
        eventType: string;
        detail?: string;
        createdAt: string;
      }>;
    }>('/api/auth/me', {}, token),

  updateProfile: (token: string, data: { name: string; phone: string }) =>
    request<{ user: User; message: string }>(
      '/api/auth/profile',
      {
        method: 'PATCH',
        body: JSON.stringify(data),
      },
      token
    ),

  toggleWishlist: (token: string, productId: string) =>
    request<{ wishlist: string[] }>(
      '/api/wishlist/toggle',
      {
        method: 'POST',
        body: JSON.stringify({ productId }),
      },
      token
    ),

  placeOrder: (
    token: string,
    payload: {
      items: { productId: string; size: string; quantity: number }[];
      address: ShippingAddress;
      paymentMethod: PaymentMethod;
      couponCode?: string;
    }
  ) =>
    request<{
      order: Order;
      unreadEmailCount: number;
      emailDeliveryMode: 'smtp' | 'preview';
      message: string;
    }>(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  getOrders: (token: string) => request<{ orders: Order[] }>('/api/orders', {}, token),

  verifyOrderOtp: (token: string, orderId: string, otp: string) =>
    request<{ order: Order; message: string }>(
      `/api/orders/${encodeURIComponent(orderId)}/verify-otp`,
      {
        method: 'POST',
        body: JSON.stringify({ otp }),
      },
      token
    ),

  resendOrderOtp: (token: string, orderId: string) =>
    request<{
      unreadEmailCount: number;
      deliveryMode: 'smtp' | 'preview';
      message: string;
    }>(
      `/api/orders/${encodeURIComponent(orderId)}/resend-otp`,
      {
        method: 'POST',
      },
      token
    ),

  getEmails: (token: string) =>
    request<{ emails: EmailMessage[]; smtpConfigured: boolean }>('/api/emails', {}, token),

  markEmailRead: (token: string, emailId: string) =>
    request<{ ok: boolean; unreadEmailCount: number }>(
      `/api/emails/${encodeURIComponent(emailId)}/read`,
      {
        method: 'POST',
      },
      token
    ),
};
