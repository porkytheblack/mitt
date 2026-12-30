import { priceOf, type KnownTier } from "../../src/models/tiers.js";

/** What a tier is for and costs, in a line. */
export const tierLine = ({ model, about, ...tier }: KnownTier): string => `${about} (${model}, ${priceOf(tier)})`;
