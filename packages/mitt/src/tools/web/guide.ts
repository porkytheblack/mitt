import { searchersOf, type WebConfig } from "../../project/web-config.js";

/** When to use which of the services the person set up for the web, as lines for a prompt. Nothing of one that isn't there. */
export function webGuide(web: WebConfig): string[] {
  const { parallel, x } = web?.services ?? {};
  const ways = [
    searchersOf(web).length
      ? "- web_search finds pages: documentation, versions, errors, facts, news. Start there. Read a page with web_fetch before you build on it: a passage in the results lacks what surrounds it."
      : undefined,
    parallel && parallel.research !== false
      ? "- research_start is for an open question that takes many sources weighed against each other: a comparison, a market, the state of a field. It takes minutes and costs the user money, so not for what a few searches settle. Put everything that matters into the one question, go on with what doesn't depend on it, and fetch the report with research_result."
      : undefined,
    x
      ? "- x_search and x_read are for what people say on X: reactions, reports from the last days, what a certain person wrote. Every post costs the user a little, and a post is a claim, not a fact."
      : undefined,
  ].filter((way) => way !== undefined);
  return ways.length ? [...ways, "- Give the addresses of what your answer rests on."] : [];
}
