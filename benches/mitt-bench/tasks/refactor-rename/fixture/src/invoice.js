import { fmtPrice } from "./money.js";
import { cartLine, cartTotal } from "./cart.js";

export function renderInvoice(items, currency = "USD") {
  const lines = items.map(cartLine);
  lines.push(`Total: ${fmtPrice(cartTotal(items), currency)}`);
  return lines.join("\n");
}
