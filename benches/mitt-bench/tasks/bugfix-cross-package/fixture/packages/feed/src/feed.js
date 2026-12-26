import { truncate } from "../../text/src/index.js";

/** Feed items show a summary of at most 60 characters. */
export const SUMMARY_ROOM = 60;

export function feedItem(post) {
  return { title: post.title, summary: truncate(post.body, SUMMARY_ROOM) };
}
