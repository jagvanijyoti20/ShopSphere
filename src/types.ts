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

export interface Coupon {
  code: string;
  label: string;
  minSubtotal: number;
  type: 'percent' | 'flat';
  value: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt?: string;
  wishlist: string[];
}

export interface AuthEvent {
  id: string;
  userId?: string;
  email: string;
  eventType: string;
  detail?: string;
  createdAt: string;
}

export interface CartItem {
  product: Product;
  size: string;
  quantity: number;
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

export interface Order {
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
  status: 'Awaiting OTP Verification' | 'Confirmed for Dispatch' | 'Packed' | 'Delivered';
  otpVerified: boolean;
  otpVerifiedAt?: string;
  emailDeliveryMode: 'smtp' | 'preview';
  estimatedDelivery: string;
  createdAt: string;
}

export interface EmailMessage {
  id: string;
  recipientEmail: string;
  recipientName?: string;
  subject: string;
  category: 'Signup Verification' | 'Login OTP' | 'Password Reset' | 'Order Confirmation';
  bodyText: string;
  otpCode: string;
  orderNumber?: string;
  orderTotal?: number;
  itemSummary?: string[];
  deliveryMode: 'smtp' | 'preview';
  read?: boolean;
  createdAt: string;
}

export interface CatalogResponse {
  products: Product[];
  total: number;
  categories: string[];
  coupons: Coupon[];
  freeShippingThreshold: number;
  standardShippingFee: number;
}
