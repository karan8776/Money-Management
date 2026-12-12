import type { AccountType, CategoryGroup, CategoryKind } from '@/db/schema';

export interface CategorySeed {
  key: string;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: string;
  group: CategoryGroup | null;
}

/** Default categories for an Indian household. Icons are MaterialCommunityIcons names. */
export const DEFAULT_CATEGORIES: CategorySeed[] = [
  // Needs
  { key: 'groceries', name: 'Groceries', kind: 'expense', icon: 'cart-outline', color: '#16A34A', group: 'needs' },
  { key: 'rent', name: 'Rent', kind: 'expense', icon: 'home-city-outline', color: '#0EA5E9', group: 'needs' },
  { key: 'emi', name: 'EMI & loans', kind: 'expense', icon: 'bank-outline', color: '#6366F1', group: 'needs' },
  { key: 'fuel', name: 'Fuel', kind: 'expense', icon: 'gas-station-outline', color: '#DC2626', group: 'needs' },
  { key: 'transport', name: 'Cab, auto & metro', kind: 'expense', icon: 'bus', color: '#0891B2', group: 'needs' },
  { key: 'utilities', name: 'Electricity, water & gas', kind: 'expense', icon: 'lightning-bolt-outline', color: '#CA8A04', group: 'needs' },
  { key: 'telecom', name: 'Mobile, DTH & internet', kind: 'expense', icon: 'wifi', color: '#2563EB', group: 'needs' },
  { key: 'help', name: 'Household help', kind: 'expense', icon: 'broom', color: '#7C3AED', group: 'needs' },
  { key: 'medical', name: 'Medical', kind: 'expense', icon: 'medical-bag', color: '#E11D48', group: 'needs' },
  { key: 'insurance', name: 'Insurance', kind: 'expense', icon: 'shield-check-outline', color: '#0F766E', group: 'needs' },
  { key: 'education', name: 'Education & fees', kind: 'expense', icon: 'school-outline', color: '#4F46E5', group: 'needs' },
  { key: 'kids', name: 'Kids', kind: 'expense', icon: 'baby-face-outline', color: '#DB2777', group: 'needs' },
  { key: 'parents', name: 'Family support', kind: 'expense', icon: 'account-heart-outline', color: '#B45309', group: 'needs' },
  { key: 'taxes', name: 'Taxes', kind: 'expense', icon: 'receipt', color: '#475569', group: 'needs' },
  // Wants
  { key: 'delivery', name: 'Food delivery', kind: 'expense', icon: 'moped', color: '#F97316', group: 'wants' },
  { key: 'dining', name: 'Dining out', kind: 'expense', icon: 'silverware-fork-knife', color: '#EA580C', group: 'wants' },
  { key: 'shopping', name: 'Shopping', kind: 'expense', icon: 'shopping-outline', color: '#C026D3', group: 'wants' },
  { key: 'entertainment', name: 'Entertainment', kind: 'expense', icon: 'movie-open-outline', color: '#9333EA', group: 'wants' },
  { key: 'subscriptions', name: 'Subscriptions', kind: 'expense', icon: 'television-play', color: '#8B5CF6', group: 'wants' },
  { key: 'travel', name: 'Travel', kind: 'expense', icon: 'airplane', color: '#0284C7', group: 'wants' },
  { key: 'personal', name: 'Personal care', kind: 'expense', icon: 'spa-outline', color: '#EC4899', group: 'wants' },
  { key: 'gifts', name: 'Gifts & festivals', kind: 'expense', icon: 'gift-outline', color: '#F43F5E', group: 'wants' },
  { key: 'donations', name: 'Donations', kind: 'expense', icon: 'hand-heart-outline', color: '#BE185D', group: 'wants' },
  // Savings
  { key: 'investments', name: 'Investments (SIP, PPF, NPS)', kind: 'expense', icon: 'chart-line', color: '#059669', group: 'savings' },
  { key: 'other', name: 'Other', kind: 'expense', icon: 'dots-horizontal-circle-outline', color: '#64748B', group: null },
  // Income
  { key: 'salary', name: 'Salary', kind: 'income', icon: 'briefcase-outline', color: '#16A34A', group: null },
  { key: 'business', name: 'Business & freelance', kind: 'income', icon: 'laptop', color: '#0D9488', group: null },
  { key: 'interest', name: 'Interest', kind: 'income', icon: 'percent-outline', color: '#0891B2', group: null },
  { key: 'dividends', name: 'Dividends', kind: 'income', icon: 'cash-plus', color: '#059669', group: null },
  { key: 'rent-in', name: 'Rent received', kind: 'income', icon: 'home-outline', color: '#0284C7', group: null },
  { key: 'cashback', name: 'Cashback & rewards', kind: 'income', icon: 'gift-open-outline', color: '#CA8A04', group: null },
  { key: 'refunds', name: 'Refunds', kind: 'income', icon: 'cash-refund', color: '#64748B', group: null },
  { key: 'other-income', name: 'Other income', kind: 'income', icon: 'cash', color: '#475569', group: null },
];

export const ACCOUNT_TYPES: { type: AccountType; label: string; icon: string }[] = [
  { type: 'bank', label: 'Bank account', icon: 'bank' },
  { type: 'cash', label: 'Cash', icon: 'cash' },
  { type: 'credit_card', label: 'Credit card', icon: 'credit-card-outline' },
  { type: 'wallet', label: 'UPI / wallet', icon: 'wallet-outline' },
  { type: 'investment', label: 'Investment', icon: 'chart-line' },
  { type: 'loan', label: 'Loan', icon: 'bank-outline' },
];

export function accountIcon(type: AccountType): string {
  return ACCOUNT_TYPES.find((a) => a.type === type)?.icon ?? 'wallet-outline';
}

export const MEMBER_COLORS = ['#0F766E', '#BE185D', '#2563EB', '#CA8A04', '#7C3AED', '#EA580C'];
