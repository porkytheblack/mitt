import { capitalize, truncate } from "../../text/src/index.js";

/** Product cards have room for a 20-character title. */
export const TITLE_ROOM = 20;

export function cardTitle(product) {
  return truncate(capitalize(product.title), TITLE_ROOM);
}

export function renderCard(product) {
  return `${cardTitle(product)} · ${product.price}`;
}
