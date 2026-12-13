import type { AccountType, AssetClass, CategoryGroup, CategoryKind, GoalKind, InvestKind, LoanKind, PolicyKind, PremiumFrequency } from '@/db/schema';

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

export const INVEST_KINDS: { kind: InvestKind; label: string; icon: string; hasMaturity: boolean; hasRate: boolean }[] = [
  { kind: 'mutual_fund', label: 'Mutual fund', icon: 'chart-areaspline', hasMaturity: false, hasRate: false },
  { kind: 'stocks', label: 'Stocks', icon: 'finance', hasMaturity: false, hasRate: false },
  { kind: 'fd', label: 'Fixed deposit', icon: 'safe', hasMaturity: true, hasRate: true },
  { kind: 'rd', label: 'Recurring deposit', icon: 'piggy-bank-outline', hasMaturity: true, hasRate: true },
  { kind: 'ppf', label: 'PPF', icon: 'shield-account-outline', hasMaturity: true, hasRate: true },
  { kind: 'epf', label: 'EPF', icon: 'briefcase-account-outline', hasMaturity: false, hasRate: true },
  { kind: 'nps', label: 'NPS', icon: 'account-clock-outline', hasMaturity: false, hasRate: false },
  { kind: 'gold', label: 'Gold / SGB', icon: 'gold', hasMaturity: true, hasRate: false },
  { kind: 'real_estate', label: 'Property', icon: 'home-city-outline', hasMaturity: false, hasRate: false },
  { kind: 'other', label: 'Other', icon: 'chart-line', hasMaturity: true, hasRate: true },
];

export function investKindInfo(kind: InvestKind | null | undefined) {
  return INVEST_KINDS.find((k) => k.kind === kind) ?? INVEST_KINDS[INVEST_KINDS.length - 1];
}

export const ASSET_CLASSES: { cls: AssetClass; label: string }[] = [
  { cls: 'equity', label: 'Equity' },
  { cls: 'debt', label: 'Debt' },
  { cls: 'gold', label: 'Gold' },
  { cls: 'real_estate', label: 'Property' },
];

export interface GoalTemplate {
  kind: GoalKind;
  name: string;
  icon: string;
  color: string;
  years: number;
  inflationPct: number;
  returnPct: number;
  hint: string;
}

/** Starting points for common goals. Inflation and return are editable per goal. */
export const GOAL_TEMPLATES: GoalTemplate[] = [
  { kind: 'emergency', name: 'Emergency fund', icon: 'lifebuoy', color: '#DC2626', years: 1, inflationPct: 6, returnPct: 6, hint: '6 months of expenses, kept in savings, sweep FD or a liquid fund.' },
  { kind: 'house', name: 'House down payment', icon: 'home-heart', color: '#0EA5E9', years: 5, inflationPct: 7, returnPct: 10, hint: 'Usually 20% of the price, plus registration and interiors.' },
  { kind: 'education', name: 'Child’s education', icon: 'school-outline', color: '#4F46E5', years: 15, inflationPct: 10, returnPct: 12, hint: 'Education costs in India rise about 10% a year.' },
  { kind: 'car', name: 'Car', icon: 'car-outline', color: '#EA580C', years: 3, inflationPct: 5, returnPct: 8, hint: 'Paying in cash saves the loan interest.' },
  { kind: 'travel', name: 'Holiday', icon: 'airplane', color: '#0284C7', years: 1, inflationPct: 6, returnPct: 6, hint: 'Short goals belong in safe options like an RD or a liquid fund.' },
  { kind: 'retirement', name: 'Retirement', icon: 'beach', color: '#059669', years: 25, inflationPct: 6, returnPct: 11, hint: 'About 25 years of expenses in today’s money.' },
  { kind: 'wedding', name: 'Wedding', icon: 'ring', color: '#DB2777', years: 10, inflationPct: 7, returnPct: 11, hint: 'Plan early so it doesn’t need a loan.' },
  { kind: 'other', name: 'Other goal', icon: 'flag-outline', color: '#7C3AED', years: 3, inflationPct: 6, returnPct: 9, hint: '' },
];

export function goalTemplate(kind: GoalKind): GoalTemplate {
  return GOAL_TEMPLATES.find((t) => t.kind === kind) ?? GOAL_TEMPLATES[GOAL_TEMPLATES.length - 1];
}

export interface LoanKindInfo {
  kind: LoanKind;
  label: string;
  icon: string;
  /** A typical yearly rate, shown as a hint. */
  typicalPct: number;
  /** Tax note (old regime unless stated); empty when there is none. */
  tax: string;
}

export const LOAN_KINDS: LoanKindInfo[] = [
  {
    kind: 'home',
    label: 'Home loan',
    icon: 'home-outline',
    typicalPct: 8.5,
    tax: 'Old tax regime: interest up to ₹2 lakh a year is deductible under section 24(b), and the principal counts towards 80C. For a let-out house the interest deduction also applies under the new regime.',
  },
  { kind: 'car', label: 'Car loan', icon: 'car-outline', typicalPct: 9.5, tax: '' },
  { kind: 'two_wheeler', label: 'Two-wheeler', icon: 'motorbike', typicalPct: 12, tax: '' },
  { kind: 'personal', label: 'Personal loan', icon: 'account-cash-outline', typicalPct: 13, tax: '' },
  {
    kind: 'education',
    label: 'Education loan',
    icon: 'school-outline',
    typicalPct: 10,
    tax: 'Old tax regime: all the interest is deductible under section 80E, for up to 8 years from when repayment starts.',
  },
  { kind: 'gold', label: 'Gold loan', icon: 'gold', typicalPct: 10, tax: '' },
  { kind: 'business', label: 'Business loan', icon: 'briefcase-outline', typicalPct: 14, tax: 'Interest on a business loan is a business expense.' },
  { kind: 'consumer', label: 'Phone / gadget EMI', icon: 'cellphone', typicalPct: 0, tax: '' },
  { kind: 'other', label: 'Other loan', icon: 'bank-outline', typicalPct: 12, tax: '' },
];

export function loanKindInfo(kind: LoanKind | null | undefined): LoanKindInfo {
  return LOAN_KINDS.find((k) => k.kind === kind) ?? LOAN_KINDS[LOAN_KINDS.length - 1];
}

/** Credit cards in India charge about 3.5% a month on a balance carried over. */
export const CARD_TYPICAL_PCT = 42;

export interface PolicyKindInfo {
  kind: PolicyKind;
  label: string;
  icon: string;
  color: string;
  /** What the cover field means for this kind. */
  coverLabel: string;
  hint: string;
}

export const POLICY_KINDS: PolicyKindInfo[] = [
  {
    kind: 'term',
    label: 'Term life',
    icon: 'shield-account-outline',
    color: '#0F766E',
    coverLabel: 'Sum assured',
    hint: 'Pays the family if the insured person dies during the term. The cheapest way to replace an income: aim for 10–15× yearly income plus loans.',
  },
  {
    kind: 'health',
    label: 'Health',
    icon: 'hospital-box-outline',
    color: '#E11D48',
    coverLabel: 'Sum insured',
    hint: 'Hospital bills. A family floater of ₹10 lakh or more is a common starting point in cities; a super top-up raises it cheaply.',
  },
  {
    kind: 'life',
    label: 'Endowment / LIC / ULIP',
    icon: 'account-heart-outline',
    color: '#6366F1',
    coverLabel: 'Sum assured',
    hint: 'Insurance mixed with saving (money-back, endowment, ULIP). Its cover counts towards life cover, but it is usually small for the premium.',
  },
  { kind: 'accident', label: 'Personal accident', icon: 'bandage', color: '#D97706', coverLabel: 'Sum insured', hint: 'Pays on accidental death or disability.' },
  { kind: 'vehicle', label: 'Vehicle', icon: 'car-outline', color: '#0284C7', coverLabel: 'IDV (optional)', hint: 'Car or two-wheeler insurance. Tracked for renewal reminders.' },
  { kind: 'home', label: 'Home', icon: 'home-outline', color: '#059669', coverLabel: 'Sum insured (optional)', hint: 'Building and contents.' },
  { kind: 'other', label: 'Other', icon: 'shield-outline', color: '#64748B', coverLabel: 'Cover', hint: '' },
];

export function policyKindInfo(kind: PolicyKind): PolicyKindInfo {
  return POLICY_KINDS.find((k) => k.kind === kind) ?? POLICY_KINDS[POLICY_KINDS.length - 1];
}

export const PREMIUM_FREQUENCIES: { value: PremiumFrequency; label: string; per: string }[] = [
  { value: 'monthly', label: 'Monthly', per: 'a month' },
  { value: 'quarterly', label: 'Quarterly', per: 'a quarter' },
  { value: 'half_yearly', label: 'Half-yearly', per: 'every 6 months' },
  { value: 'yearly', label: 'Yearly', per: 'a year' },
  { value: 'single', label: 'Single premium', per: 'once' },
];
