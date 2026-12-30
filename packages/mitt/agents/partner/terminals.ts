import type { AgentEvent } from "glove-core";
import { OPEN_TERMINAL_TOOL } from "../../src/protocol.js";

/*
 * What it shows the person besides words: options to choose from, a form, a
 * list to go through. Foundry gives it the tools and tells it of the answer,
 * the daemon serves what it opened, and clients draw it where it was opened.
 */

/** The tools for them, all of which its model has. */
export const TERMINAL_TOOLS = [OPEN_TERMINAL_TOOL, "glove_terminal_update", "glove_terminal_check", "glove_terminal_answer"] as const;

/** The person answered one, or tapped something on it: their word as much as a message is. */
export const isTap = ({ source }: AgentEvent): boolean => source === "foundry:terminal";
