/**
 * Built-in hints for common Indian merchants and bank narrations, used when your own
 * history has no category for a merchant yet. Keys are default category keys (`cat-<key>`).
 */

const EXPENSE_RULES: [RegExp, string][] = [
  [/swiggy(?!\s*instamart)|zomato|eatsure|faasos|box8|dominos|domino's|pizza\s*hut|kfc|mcdonald/i, 'delivery'],
  [/kirana|general\s*store|provision|supermarket|instamart|blinkit|grofers|zepto|bigbasket|bb\s*now|dmart|d-mart|avenue\s*supermart|jiomart|more\s*retail|reliance\s*(fresh|smart)|spencer|nature'?s\s*basket|milkbasket|country\s*delight|licious/i, 'groceries'],
  [/uber|ola\s*(cabs)?|olacabs|rapido|namma\s*yatri|blusmart|metro|dmrc|bmrcl|mmrda|fastag|toll/i, 'transport'],
  [/petrol|diesel|fuel|hpcl|bpcl|iocl|indian\s*oil|bharat\s*petroleum|hindustan\s*petroleum|shell\s*india|nayara/i, 'fuel'],
  [/netflix|spotify|hotstar|jiocinema|prime\s*video|amazon\s*prime|youtube|google\s*one|icloud|apple\.com|sonyliv|zee5|audible|chatgpt|openai/i, 'subscriptions'],
  [/airtel|jio(?!mart|cinema)|vodafone|\bvi\b|bsnl|act\s*fibernet|hathway|tata\s*play|tatasky|dish\s*tv|d2h|excitel/i, 'telecom'],
  [/electricity|bescom|msedcl|mahadiscom|tneb|tangedco|tata\s*power|adani\s*(electricity|energy)|bses|torrent\s*power|cesc|uppcl|water\s*(board|bill)|indane|bharat\s*gas|hp\s*gas|mahanagar\s*gas|igl|piped\s*gas/i, 'utilities'],
  [/\blic\b|insurance|policybazaar|hdfc\s*life|icici\s*pru|max\s*life|sbi\s*life|star\s*health|niva\s*bupa|care\s*health|digit\s*insurance|acko/i, 'insurance'],
  [/mutual\s*fund|\bmf\b|\bsip\b|zerodha|groww|kuvera|paytm\s*money|coin\s*by|bse\s*star|nsdl|\bnps\b|\bppf\b|indian\s*clearing|iccl|camsonline|kfintech|smallcase|upstox|angel\s*one/i, 'investments'],
  [/\bemi\b|loan|bajaj\s*fin|home\s*credit|lending|nbfc/i, 'emi'],
  [/makemytrip|goibibo|cleartrip|yatra|irctc|redbus|indigo|air\s*india|vistara|akasa|spicejet|oyo|airbnb|booking\.com|agoda|ixigo/i, 'travel'],
  [/apollo|pharmeasy|1mg|netmeds|medplus|hospital|clinic|diagnostic|pathology|practo|pharmacy|chemist|medical/i, 'medical'],
  [/bookmyshow|pvr|inox|cinepolis|district|paytm\s*insider|steam|playstation|xbox/i, 'entertainment'],
  [/amazon|flipkart|myntra|ajio|nykaa|meesho|tata\s*cliq|snapdeal|croma|reliance\s*digital|decathlon|ikea|lenskart|firstcry|shoppers\s*stop|lifestyle|westside|zara|h&m|uniqlo/i, 'shopping'],
  [/restaurant|cafe|chai|tea\s*stall|bakery|sweets|caf[eé]|starbucks|chaayos|haldiram|barbeque|dine|bistro|dhaba|bar\s*&|pub\b|third\s*wave|blue\s*tokai/i, 'dining'],
  [/school|college|university|tuition|byju|unacademy|vedantu|udemy|coursera|exam\s*fee/i, 'education'],
  [/urban\s*company|urbanclap|salon|spa\b|parlour|parlor|barber|cult\.?fit|gym/i, 'personal'],
  [/rent\b|nobroker|nestaway|housing\.com|society\s*maint|maintenance/i, 'rent'],
  [/donation|charity|temple|trust\b|give\s*india|ketto|milaap/i, 'donations'],
  [/gst|income\s*tax|tds\b|advance\s*tax|property\s*tax|tin\s*nsdl|e-?pay\s*tax/i, 'taxes'],
];

const INCOME_RULES: [RegExp, string][] = [
  [/salary|\bsal\b|payroll|wages/i, 'salary'],
  [/int\.?\s*pd|interest|int\s*credit|\bint\b.*(cr|credit)|sb\s*int|fd\s*int/i, 'interest'],
  [/dividend|\bdiv\b|ach\s*c.*(ltd|limited)/i, 'dividends'],
  [/cashback|cash\s*back|reward|scratch\s*card/i, 'cashback'],
  [/refund|reversal|\brev\b|reversed|chargeback/i, 'refunds'],
  [/rent\s*(received|share|from)/i, 'rent-in'],
];

/** The default-category key suggested for a narration, or null. */
export function categoryKeyFor(text: string, kind: 'expense' | 'income'): string | null {
  for (const [re, key] of kind === 'expense' ? EXPENSE_RULES : INCOME_RULES) if (re.test(text)) return key;
  return null;
}

export const isAtmWithdrawal = (text: string): boolean =>
  /^(nwd|atw|awb|eaw|atm|cash\s*wdl|atm\s*wdl)\b/i.test(text.trim()) || /\b(atm\s*(wdl|withdrawal|cash)|cash\s*withdrawal)\b/i.test(text);

export const isCardBillPayment = (text: string): boolean =>
  /credit\s*card|^cc\s*\d|\bcc\s*(payment|bill|pmt|autopay)|autopay\s*si|\bsi[-\s]*(tad|mad)\b|card\s*(bill|payment|dues)|autopay.*card|\bcred\b|cred\.club|billdesk.*card|bbps.*card/i.test(text);

/** A credit on a card statement that is the bill being paid, not income. */
export const isCardPaymentReceived = (text: string): boolean =>
  /payment\s*(received|recd|-?\s*thank\s*you)|thank\s*you\s*for\s*(your\s*)?payment|bbps\s*payment|autopay\s*(payment|received)|neft\s*payment|imps\s*payment|upi\s*payment\s*received/i.test(
    text,
  );

const BANKS: [RegExp, string][] = [
  [/hdfc/i, 'HDFC Bank'],
  [/icici/i, 'ICICI Bank'],
  [/\bsbi\b|state\s*bank/i, 'SBI'],
  [/axis/i, 'Axis Bank'],
  [/kotak/i, 'Kotak'],
  [/idfc/i, 'IDFC First'],
  [/yes\s*bank/i, 'Yes Bank'],
  [/indusind/i, 'IndusInd'],
  [/bank\s*of\s*baroda|\bbob\b/i, 'Bank of Baroda'],
  [/punjab\s*national|\bpnb\b/i, 'PNB'],
  [/canara/i, 'Canara Bank'],
  [/union\s*bank/i, 'Union Bank'],
  [/federal/i, 'Federal Bank'],
  [/\bau\s*(small|bank)/i, 'AU Bank'],
  [/standard\s*chartered|\bsc\s*bank/i, 'Standard Chartered'],
  [/\bamex\b|american\s*express/i, 'Amex'],
  [/paytm/i, 'Paytm'],
  [/rbl/i, 'RBL Bank'],
  [/bank\s*of\s*india|\bboi\b/i, 'Bank of India'],
  [/indian\s*bank/i, 'Indian Bank'],
];

/** A bank name found in the file name or the lines above the statement's header, or ''. */
export function guessBank(text: string): string {
  for (const [re, name] of BANKS) if (re.test(text)) return name;
  return '';
}
