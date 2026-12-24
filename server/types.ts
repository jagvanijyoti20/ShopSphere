export type ProductCategory = 'Women' | 'Men' | 'Footwear' | 'Accessories';

export type VisualTone = 'sand' | 'slate' | 'espresso' | 'graphite';

export type GarmentMotif = 'tunic' | 'polo' | 'loafer' | 'watch';

export interface Product {
  id: string;
  brand: string;
  name: string;
  category: ProductCategory;
  subCategory: string;
  price: number;
  mrp: number;
  sizes: string[];
  color: string;
  fabric: string;
  fit: string;
  description: string;
  care: string;
  rating: number;
  reviewCount: number;
  stock: number;
  tag?: string;
  imageUrl?: string;
  imagePosition?: 'top' | 'center';
  visualTone?: VisualTone;
  garmentMotif?: GarmentMotif;
  featured: boolean;
}

export interface UserRecord {
  id: string;
  uid?: string;
  name: string;
  email: string;
  phone: string;
  passwordHash?: string;
  passwordSalt?: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  failedLoginAttempts: number;
  lockedUntil?: string;
  wishlist: string[];
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt?: string;
  wishlist: string[];
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent?: string;
}

export type OtpPurpose = 'signup' | 'login' | 'reset_password' | 'order';

export interface OtpRecord {
  id: string;
  email: string;
  purpose: OtpPurpose;
  targetId: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  consumedAt?: string;
  createdAt: string;
}

export interface AuthEventRecord {
  id: string;
  userId?: string;
  email: string;
  eventType:
    | 'signup_started'
    | 'email_verified'
    | 'login_password'
    | 'login_otp'
    | 'login_failed'
    | 'account_locked'
    | 'password_reset_requested'
    | 'password_reset_completed'
    | 'profile_updated'
    | 'logout'
    | 'logout_all';
  detail?: string;
  createdAt: string;
}

export interface OrderItem {
  productId: string;
  brand: string;
  name: string;
  category: ProductCategory;
  size: string;
  color: string;
  quantity: number;
  unitPrice: number;
  mrp: number;
  imageUrl?: string;
  visualTone?: VisualTone;
  garmentMotif?: GarmentMotif;
}

export interface ShippingAddress {
  fullName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
}

export type PaymentMethod = 'UPI' | 'Card' | 'COD';

export type OrderStatus =
  | 'Awaiting OTP Verification'
  | 'Confirmed for Dispatch'
  | 'Packed'
  | 'Delivered';

export interface OrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  email: string;
  items: OrderItem[];
  address: ShippingAddress;
  paymentMethod: PaymentMethod;
  couponCode?: string;
  subtotal: number;
  mrpTotal: number;
  couponDiscount: number;
  shippingFee: number;
  total: number;
  status: OrderStatus;
  otpVerified: boolean;
  otpVerifiedAt?: string;
  emailDeliveryMode: 'smtp' | 'preview';
  estimatedDelivery: string;
  createdAt: string;
}

export interface EmailMessageRecord {
  id: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  category: 'Signup Verification' | 'Login OTP' | 'Password Reset' | 'Order Confirmation';
  bodyText: string;
  otpCode: string;
  orderNumber?: string;
  orderTotal?: number;
  itemSummary?: string[];
  deliveryMode: 'smtp' | 'preview';
  read: boolean;
  createdAt: string;
}
