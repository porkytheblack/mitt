/** Fees charged on invoices. All amounts are integer cents. */

export const GRACE_DAYS = 5;
export const DAILY_RATE = 0.0005;
export const MAX_FEE_SHARE = 0.1;

export function serviceFee(amount) {
  return Math.round(amount * 0.02);
}

/**
 * The fee for paying late: a daily rate on the amount due for each day past
 * the grace period, capped at a share of the amount.
 */
export function computeLateFee(amountDue, daysLate) {
  const billable = Math.max(0, daysLate - GRACE_DAYS);
  const fee = Math.round(amountDue * DAILY_RATE * billable);
  return Math.min(fee, Math.round(amountDue * MAX_FEE_SHARE));
}
