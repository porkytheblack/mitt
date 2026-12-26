/** Prices are integer cents. */
export function formatPrice(cents, currency = "USD") {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${currency === "USD" ? "$" : currency + " "}${whole}.${frac}`;
}

export function addCents(a, b) {
  return a + b;
}
