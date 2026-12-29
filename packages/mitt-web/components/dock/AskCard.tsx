import type { ReactNode } from "react";
import { approvalVerb } from "@/lib/describe";
import type { ToolItem } from "@/lib/timeline";
import { tileOf } from "@/lib/work";
import { CallPreview } from "../chat/Call";
import { Tile } from "../ui/Icon";

export type Decision = "approve" | "deny";

/** A call that waits for the person's word: what it asks, why, what it would do, and the buttons to answer it. */
export function AskCard({ tool, why, leaving, children }: { tool: ToolItem; why?: ReactNode; /** How it was answered, while it goes. */ leaving?: Decision; children: ReactNode }) {
  return (
    <div className="ask-card" data-leaving={leaving} inert={leaving !== undefined}>
      <div className="ask-top">
        <Tile {...tileOf(tool.name)} size="large" />
        <div className="ask-head">
          <h2 className="ask-question">{approvalVerb(tool).ask}</h2>
          {tool.name === "bash" && typeof tool.input.description === "string" ? <p className="ask-why">{tool.input.description}</p> : null}
        </div>
      </div>
      {why ? <p className="ask-review">{why}</p> : null}
      <div className="ask-body">
        <CallPreview tool={tool} />
      </div>
      <div className="ask-actions">{children}</div>
    </div>
  );
}
