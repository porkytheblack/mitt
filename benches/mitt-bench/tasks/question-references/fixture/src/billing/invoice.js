import { computeLateFee, serviceFee } from "./fees.js";

export function invoiceTotal(invoice, today) {
  const daysLate = Math.floor((today - invoice.due) / 86_400_000);
  const late = daysLate > 0 ? computeLateFee(invoice.amount, daysLate) : 0;
  return invoice.amount + serviceFee(invoice.amount) + late;
}
