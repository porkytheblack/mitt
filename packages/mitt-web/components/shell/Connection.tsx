import type { HubStatus } from "@/lib/hub";
import { useUpdated } from "@/lib/update";

/** In the top bar, when something is the matter between the page and Mitt: it is away, or is newer than the page. */
export function Connection({ hub }: { hub: HubStatus }) {
  const updated = useUpdated();
  if (hub === "retrying") {
    return (
      <span className="pill" data-tone="sun" role="status">
        Reconnecting…
      </span>
    );
  }
  if (!updated) return null;
  return (
    <button type="button" className="pill" data-tone="blue" title="Mitt was updated, and this page is still the one from before. What you began to write stays." onClick={() => window.location.reload()}>
      Updated · Reload
    </button>
  );
}
