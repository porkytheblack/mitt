"use client";

import { money, shortTokens } from "@/lib/models";
import type { SessionInfo, UsageLine } from "@/lib/types";
import { Tray, type TrayState } from "../ui/Tray";

export interface Context {
  /** Tokens the model had to read at its last request. */
  readonly tokens: number;
  /** Earlier work is summarised past this many. */
  readonly compactAt: number;
}

/** How full the context is, as a ring. */
export function Gauge({ share, size = 18, width = 2.5 }: { share: number; size?: number; width?: number }) {
  const radius = (size - width) / 2;
  const round = 2 * Math.PI * radius;
  return (
    <svg className="gauge" viewBox={`0 0 ${size} ${size}`} width={size} height={size} data-full={share > 0.85 ? "" : undefined} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={width} className="gauge-track" />
      <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={width} className="gauge-fill" strokeDasharray={round} strokeDashoffset={round * (1 - Math.min(1, Math.max(0.02, share)))} />
    </svg>
  );
}

function Line({ line }: { line: UsageLine }) {
  const read = line.input + line.cacheRead + line.cacheWrite;
  const cached = read ? Math.round((line.cacheRead / read) * 100) : 0;
  return (
    <li className="spend-line">
      <span className="spend-model">{line.model}</span>
      <span className="spend-cost">{line.cost !== undefined ? money(line.cost) : "no price"}</span>
      <span className="spend-about">
        {shortTokens(read)} read{cached ? `, ${cached}% from cache` : ""} · {shortTokens(line.output)} written · {line.requests} {line.requests === 1 ? "request" : "requests"}
      </span>
    </li>
  );
}

/** What the session has used: how full its context is, and what each model cost. */
export function SpendTray({ tray, context, usage }: { tray: TrayState; context: Context | undefined; usage: SessionInfo["usage"] | undefined }) {
  const listed = usage?.lines.some((line) => line.pricingSource === "openrouter");
  return (
    <Tray tray={tray} title="What this session used" width={380}>
      {context ? (
        <div className="spend-context">
          <Gauge share={context.tokens / context.compactAt} size={54} width={6} />
          <p>
            <strong>{shortTokens(context.tokens)}</strong> tokens in context. Mitt sums up earlier work at {shortTokens(context.compactAt)}, so long sessions keep going.
          </p>
        </div>
      ) : null}
      {usage?.lines.length ? (
        <ul className="spend-lines">
          {usage.lines.map((line) => (
            <Line key={line.model} line={line} />
          ))}
        </ul>
      ) : null}
      {usage?.cost !== undefined ? (
        <p className="spend-total">
          <span>At list price</span>
          <strong>{money(usage.cost)}</strong>
        </p>
      ) : null}
      {listed ? <p className="tray-text">Some prices are OpenRouter&apos;s for the same model. A plan, such as MiMo&apos;s Token Plan, bills differently.</p> : null}
      {usage?.unpriced.length ? <p className="tray-text">No price is known for {usage.unpriced.join(", ")}. Set one under models in your config.</p> : null}
    </Tray>
  );
}
