export { truncate } from "./truncate.js";

/** "hello world" → "Hello world". */
export function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
