import { invoiceTotal } from "../billing/invoice.js";
import { computeLateFee } from "../billing/fees.js";

// Preview what a customer would owe if they paid n days late.
export function previewLateFee(request) {
  return { fee: computeLateFee(request.amount, request.days) };
}

export function getInvoice(request, store) {
  const invoice = store.get(request.id);
  return { ...invoice, total: invoiceTotal(invoice, Date.now()) };
}
