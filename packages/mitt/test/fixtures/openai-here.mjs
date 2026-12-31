// Loaded into a process of a test: what it asks of OpenAI goes to a stand-in on this
// computer, and what it asks of anybody else on the web goes nowhere.
const real = globalThis.fetch;

/** @param {string} origin Where the stand-in is. */
export function askThere(origin) {
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]") return real(input, init);
    if (url.hostname.endsWith(".openai.com")) return real(`${origin}/${url.hostname}${url.pathname}${url.search}`, init);
    return Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`${url.hostname} isn't asked in a test`), { code: "ECONNREFUSED" }) }));
  };
}

if (process.env.MITT_TEST_OPENAI) askThere(process.env.MITT_TEST_OPENAI);
