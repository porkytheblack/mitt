import { addCents, formatPrice } from "./money.js";

export function cartTotal(items) {
  return items.reduce((total, item) => addCents(total, item.cents * item.qty), 0);
}

export function cartLine(item) {
  return `${item.qty} × ${item.name} @ ${formatPrice(item.cents)}`;
}
