import { parseBankMessage, parseMessages, splitMessages, type BankMessage } from './sms';

const ok = (text: string): BankMessage => {
  const r = parseBankMessage(text);
  if (!r.ok) throw new Error(`Skipped (${r.reason}): ${text}`);
  return r.message;
};
const reason = (text: string) => {
  const r = parseBankMessage(text);
  return r.ok ? 'ok' : r.reason;
};

describe('bank SMS: money out', () => {
  it('HDFC UPI "Sent" (multi-line)', () => {
    const m = ok(
      'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 05/12/26\nRef 634512345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808',
    );
    expect(m).toMatchObject({
      amount: 45000,
      direction: 'debit',
      date: '2026-12-05',
      merchant: 'Swiggy',
      reference: '634512345678',
      bank: 'HDFC Bank',
      instrument: 'account',
      last4: '1234',
      confidence: 'high',
    });
  });

  it('HDFC debit to a VPA', () => {
    const m = ok('Rs.1200.00 debited from a/c **1234 on 05-12-26 to VPA zomato@hdfcbank(UPI Ref No 634512345679). Not you? Call on 18002586161 to report');
    expect(m).toMatchObject({ amount: 120000, direction: 'debit', date: '2026-12-05', merchant: 'Zomato', vpa: 'zomato@hdfcbank', reference: '634512345679', last4: '1234' });
  });

  it('HDFC credit card spend', () => {
    const m = ok(
      'Spent Rs.2,499.00 On HDFC Bank Card 5678 At AMAZON PAY INDIA On 2026-12-05:14:22:01 Not You? To Block+Reissue Call 18002323232/SMS BLOCK CC 5678 to 7308080808',
    );
    expect(m).toMatchObject({ amount: 249900, direction: 'debit', date: '2026-12-05', merchant: 'Amazon Pay India', last4: '5678', instrument: 'card', bank: 'HDFC Bank' });
  });

  it('ICICI account debit naming the payee before "credited"', () => {
    const m = ok('ICICI Bank Acct XX234 debited for Rs 450.00 on 05-Dec-26; SWIGGY credited. UPI:634512345678. Call 18002662 for dispute. SMS BLOCK 234 to 9215676766.');
    expect(m).toMatchObject({ amount: 45000, direction: 'debit', date: '2026-12-05', merchant: 'Swiggy', reference: '634512345678', last4: '234', bank: 'ICICI Bank' });
  });

  it('ICICI credit card spend with available limit', () => {
    const m = ok('INR 2,499.00 spent using ICICI Bank Card XX5678 on 05-Dec-26 on AMAZON. Avl Limit: INR 47,501.00. If not you, call 1800 2662/SMS BLOCK 5678 to 9215676766');
    expect(m).toMatchObject({ amount: 249900, direction: 'debit', merchant: 'Amazon', instrument: 'credit_card', last4: '5678', balance: null });
  });

  it('SBI UPI debit without a currency sign', () => {
    const m = ok('Dear UPI user A/C X1234 debited by 450.0 on date 05Dec26 trf to SWIGGY Refno 634512345678. If not u? call 1800111109. -SBI');
    expect(m).toMatchObject({ amount: 45000, direction: 'debit', date: '2026-12-05', merchant: 'Swiggy', reference: '634512345678', last4: '1234', bank: 'SBI' });
  });

  it('Axis UPI debit (multi-line, narration line)', () => {
    const m = ok('INR 450.00 debited\nA/c no. XX1234\n05-12-26, 14:22:01\nUPI/P2M/634512345678/SWIGGY\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank');
    expect(m).toMatchObject({ amount: 45000, direction: 'debit', date: '2026-12-05', merchant: 'Swiggy', reference: '634512345678', last4: '1234', bank: 'Axis Bank' });
  });

  it('Kotak UPI sent to a person', () => {
    const m = ok('Sent Rs.300.00 from Kotak Bank AC X1234 to ramesh.kumar@okicici on 05-12-26.UPI Ref 634512345670. Not you, https://kotak.com/KBANKT/Fraud');
    expect(m).toMatchObject({ amount: 30000, direction: 'debit', merchant: 'Ramesh Kumar', reference: '634512345670', last4: '1234', bank: 'Kotak' });
  });

  it('a plain "paid to" message', () => {
    const m = ok('Rs 120 paid to Chai Point via Paytm UPI on 05/12/2026.');
    expect(m).toMatchObject({ amount: 12000, direction: 'debit', merchant: 'Chai Point', date: '2026-12-05' });
  });

  it('ATM withdrawal', () => {
    const m = ok(
      'Dear Customer, Rs.2000 withdrawn at ATM S1AW000123 from A/cX1234 on 05Dec26 Transaction Number 1234. Available Balance Rs.12345.67. If not withdrawn by you, forward this SMS to 9223008333 -SBI',
    );
    expect(m).toMatchObject({ amount: 200000, direction: 'debit', atm: true, merchant: 'ATM withdrawal', balance: 1234567, last4: '1234', date: '2026-12-05' });
  });

  it('a credit card bill paid from the bank', () => {
    const m = ok('Rs 15,000.00 debited from A/c XX1234 on 05-12-26 towards HDFC Bank Credit Card XX5678 payment. Avl bal Rs 35,000.00');
    expect(m).toMatchObject({ amount: 1500000, direction: 'debit', cardBill: true, instrument: 'account', last4: '1234', balance: 3500000 });
  });

  it('a debit card spend counts as the bank account', () => {
    const m = ok('Rs.899.00 spent on your SBI Debit Card ending 4321 at DMART on 05/12/26. Avl Bal Rs.10,101.00');
    expect(m).toMatchObject({ amount: 89900, direction: 'debit', instrument: 'debit_card', last4: '4321', merchant: 'Dmart', balance: 1010100 });
  });
});

describe('bank SMS: money in', () => {
  it('HDFC salary by NEFT with balance', () => {
    const m = ok(
      'Update! INR 50,000.00 deposited in HDFC Bank A/c XX1234 on 01-DEC-26 for NEFT Cr-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY.Avl bal INR 1,23,456.78. Cheque deposits in A/C are subject to clearing',
    );
    expect(m).toMatchObject({ amount: 5000000, direction: 'credit', date: '2026-12-01', merchant: 'Acme Technologies', balance: 12345678, last4: '1234' });
    expect(m.detail).toMatch(/SALARY/);
  });

  it('UPI money received from a person', () => {
    const m = ok('Received Rs.500.00 in your Kotak Bank AC X1234 from priya@okaxis on 05-12-26.UPI Ref:634512345671.');
    expect(m).toMatchObject({ amount: 50000, direction: 'credit', merchant: 'Priya', reference: '634512345671', last4: '1234' });
  });

  it('SBI credit by transfer', () => {
    const m = ok('Your A/C XXXXX1234 Credited INR 50,000.00 on 01/12/26 -Deposit by transfer from ACME TECHNOLOGIES. Avl Bal INR 1,23,456.78-SBI');
    expect(m).toMatchObject({ amount: 5000000, direction: 'credit', merchant: 'Acme Technologies', balance: 12345678, bank: 'SBI', date: '2026-12-01' });
  });

  it('ICICI credit "is credited with"', () => {
    const m = ok('Dear Customer, Acct XX234 is credited with Rs 25000.00 on 01-Dec-26 from ACME TECH. UPI:634512345672-ICICI Bank.');
    expect(m).toMatchObject({ amount: 2500000, direction: 'credit', merchant: 'Acme Tech', reference: '634512345672' });
  });

  it('a credit card bill payment received on the card', () => {
    const m = ok('Payment of Rs 15,000.00 received on your HDFC Bank Credit Card ending 5678 on 05-12-2026. Thank you');
    expect(m).toMatchObject({ amount: 1500000, direction: 'credit', cardPaymentReceived: true, instrument: 'credit_card', last4: '5678' });
  });

  it('a refund', () => {
    const m = ok('Refund of Rs 649.00 credited to your A/c XX1234 on 06-12-26 from AMAZON. Ref 634512345673');
    expect(m).toMatchObject({ amount: 64900, direction: 'credit', merchant: 'Amazon' });
  });
});

describe('bank SMS: messages that are not a transaction', () => {
  it('skips OTPs', () => {
    expect(reason('123456 is the OTP for txn of INR 2,499.00 at AMAZON on HDFC Bank card ending 5678. Valid till 14:30. Do not share OTP for security reasons.')).toBe('otp');
    expect(reason('OTP is 482913 for your transaction of Rs.450 with Swiggy. Never share it.')).toBe('otp');
  });

  it('keeps a real debit that warns about sharing OTPs', () => {
    expect(reason('Rs 450.00 debited from A/c XX1234 on 05-12-26 to SWIGGY. Never share your OTP with anyone. Call 18002586161')).toBe('ok');
  });

  it('skips declined and failed payments', () => {
    expect(reason('Your transaction of Rs.2499 at AMAZON on Card XX5678 was declined due to insufficient balance.')).toBe('failed');
    expect(reason('UPI payment of Rs 450 to swiggy@icici failed. Money, if debited, will be refunded.')).toBe('failed');
  });

  it('keeps a reversal of a failed payment', () => {
    expect(ok('Rs 450.00 credited to A/c XX1234 on 06-12-26 as reversal of failed UPI txn Ref 634512345674').direction).toBe('credit');
  });

  it('skips reminders, mandates and statements', () => {
    expect(reason('Your SIP of Rs 5,000 will be debited from A/c XX1234 on 10-12-26.')).toBe('upcoming');
    expect(reason('HDFC Bank Credit Card XX5678 statement generated. Total due Rs 23,450.00, minimum due Rs 1,200.00, due by 25-12-26.')).toBe('upcoming');
    expect(reason('Reminder: EMI of Rs.12,345 is due on 05-01-27 for Loan XX9876.')).toBe('upcoming');
  });

  it('skips payment requests', () => {
    expect(reason('ramesh@okicici has requested money from you on Google Pay. On approving, Rs 500 will be debited from your account.')).toBe('request');
  });

  it('skips offers', () => {
    expect(reason('Congratulations! You are eligible for a pre-approved personal loan of up to Rs 5,00,000. Click http://x.co to apply now.')).toBe('promo');
  });

  it('skips balance messages without a movement', () => {
    expect(reason('Available balance in A/c XX1234 is Rs 12,345.67 as on 05-12-26.')).toBe('not-transaction');
    expect(reason('Hello, see you at 6?')).toBe('not-transaction');
  });
});

describe('several messages at once', () => {
  it('splits on blank lines and keeps multi-line messages together', () => {
    const text = [
      'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 05/12/26\nRef 634512345678',
      '123456 is the OTP for txn of INR 99.00 at UBER.',
      'Rs 120 paid to Chai Point via Paytm UPI on 05/12/2026.',
    ].join('\n\n');
    expect(splitMessages(text)).toHaveLength(3);
    const results = parseMessages(text);
    expect(results.map((r) => (r.ok ? r.message.amount : r.reason))).toEqual([45000, 'otp', 12000]);
  });
});
