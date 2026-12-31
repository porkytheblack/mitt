import type { ProviderView } from "@/lib/types";

// What every provider's row in the settings has, whichever way it is paid.

export interface RowProps {
  provider: ProviderView;
  /** The model of this provider's that new sessions run on, by name. */
  inUse: string | undefined;
  /** Opens the provider's models, from the button pressed. */
  onChoose: (from: HTMLElement) => void;
}

/** Its key is set, or the person is signed in to it. */
export const isReady = ({ keySet, signIn }: ProviderView) => keySet || signIn?.state === "ready";

export const newSessionsUse = (model: string) => `New sessions use ${model}`;

export function ChooseButton({ provider, inUse, onChoose }: RowProps) {
  return (
    <button type="button" className="button small" aria-label={`Choose one of ${provider.name}'s models`} onClick={(event) => onChoose(event.currentTarget)}>
      {inUse ? "Change model" : "Use"}
    </button>
  );
}
