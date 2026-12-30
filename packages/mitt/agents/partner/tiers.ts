import { priceOf, type KnownTier } from "../../src/models/tiers.js";

/** What a tier is for and costs, in a line. */
export const tierLine = (tier: KnownTier): string => `${tier.about} (${tier.model}, ${priceOf(tier)})`;
