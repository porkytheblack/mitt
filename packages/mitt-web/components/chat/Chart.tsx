"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { Chart } from "@/lib/chart/read";
import { areYears, axisLabel, ticksWithin, timeTicks, unitOnEach, valueLabel, valueTicks } from "@/lib/chart/scale";
import { TableView } from "../results/Data";
import { Icon } from "../ui/Icon";

/*
 * The numbers an agent found, drawn: on what it opens for the person and in
 * what it writes. Always one axis of values, colours in one order, and every
 * number to be had from the table too.
 */

const HEIGHT = 232;
const ROW = 30;
/** About as wide as a letter of the axes is. */
const LETTER = 6.3;
const THICKEST = 24;
const colour = (index: number) => `var(--series-${index + 1})`;
const wide = (text: string) => text.length * LETTER;
const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, Math.max(1, most - 1)).trimEnd()}…` : text);

/** The width its frame has, which its words are laid out for: nothing in it is stretched. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** What stands under the pointer or was gone to with the arrows, and where its numbers are shown. */
interface Spot {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

interface Drawn {
  readonly height: number;
  readonly marks: ReactNode;
  /** Where each label's numbers are shown. */
  readonly spots: ReadonlyArray<Omit<Spot, "index">>;
  /** Which is meant by a place in the drawing. */
  nearest(x: number, y: number): number | undefined;
  /** What shows that one is pointed at. */
  pointed(index: number): ReactNode;
  /** Its series are named where their lines end. */
  readonly named?: boolean;
}

const closest = (places: ReadonlyArray<number>, to: number): number | undefined => {
  let best: number | undefined;
  for (const [index, place] of places.entries()) if (best === undefined || Math.abs(place - to) < Math.abs(places[best]! - to)) best = index;
  return best;
};

/** A bar that is round where its value ends and square where it starts. */
function bar(x: number, y: number, width: number, height: number, end: "top" | "bottom" | "right" | "left" | "none"): string {
  const r = end === "none" ? 0 : Math.min(4, width / 2, height / 2);
  const corner = (round: boolean, dx: number, dy: number) => (round && r ? `a${r},${r} 0 0 1 ${dx * r},${dy * r}` : "");
  const [topLeft, topRight, lowRight, lowLeft] = [end === "top" || end === "left", end === "top" || end === "right", end === "bottom" || end === "right", end === "bottom" || end === "left"];
  const inset = (round: boolean) => (round ? r : 0);
  return [
    `M${x + inset(topLeft)},${y}`,
    `H${x + width - inset(topRight)}`,
    corner(topRight, 1, 1),
    `V${y + height - inset(lowRight)}`,
    corner(lowRight, -1, 1),
    `H${x + inset(lowLeft)}`,
    corner(lowLeft, -1, -1),
    `V${y + inset(topLeft)}`,
    corner(topLeft, 1, -1),
    "Z",
  ].join("");
}

/** Where the bars of one label start and end, those that are stacked on one another. */
function lengths({ series, stacked }: Chart, at: number): ReadonlyArray<readonly [from: number, to: number] | undefined> {
  let sum = 0;
  return series.map(({ values }) => {
    const value = values[at] ?? null;
    if (value === null) return undefined;
    if (!stacked) return [0, value];
    sum += value;
    return [sum - value, sum];
  });
}

/** Bars from the side: for many, and for names too long to stand under them. */
function lyingBars(chart: Chart, width: number): Drawn {
  const { labels, series, stacked, unit } = chart;
  const { low, high, ticks } = valueTicks(chart, Math.max(2, Math.floor(width / 110)));
  const lanes = stacked ? 1 : series.length;
  const thick = Math.min(18, lanes > 1 ? 12 : 18);
  const step = Math.max(ROW, lanes * thick + 14);
  const most = Math.floor(Math.min(width * 0.38, 190) / LETTER);
  const left = Math.min(width * 0.38, Math.max(...labels.map((label) => wide(short(label, most))))) + 12;
  const lone = series.length === 1;
  const right = lone ? Math.max(...series[0]!.values.map((value) => wide(valueLabel(value, unitOnEach(unit) ? unit : undefined)))) + 10 : 14;
  const top = 2;
  const foot = lone ? 4 : 24;
  const bottom = top + step * labels.length;
  const at = (value: number) => left + ((value - low) / (high - low)) * (width - left - right);
  const middles = labels.map((_, index) => top + step * (index + 0.5));
  return {
    height: bottom + foot,
    spots: labels.map((_, index) => ({ x: at(Math.max(0, ...lengths(chart, index).map((ends) => ends?.[1] ?? 0))), y: middles[index]! })),
    nearest: (_x, y) => (y >= top && y <= bottom ? closest(middles, y) : undefined),
    pointed: (index) => <rect className="chart-lit" x={0} y={middles[index]! - step / 2} width={width} height={step} rx={8} />,
    marks: (
      <>
        {lone ? null : ticks.map((tick) => (
          <g key={tick}>
            <line className="chart-grid" x1={at(tick)} x2={at(tick)} y1={top} y2={bottom} />
            <text x={at(tick)} y={bottom + 16} textAnchor="middle">
              {axisLabel(tick, { low, high }, unit)}
            </text>
          </g>
        ))}
        {labels.map((label, index) => {
          const ends = lengths(chart, index);
          const last = ends.findLastIndex((each) => each && each[0] !== each[1]);
          const value = series[0]!.values[index] ?? null;
          return (
            <g key={index}>
              <text className="chart-name" x={left - 10} y={middles[index]! + 4} textAnchor="end">
                {short(label, most)}
              </text>
              {ends.map((each, lane) => {
                if (!each || each[0] === each[1]) return null;
                const [a, b] = [at(Math.min(...each)), at(Math.max(...each))];
                const gap = stacked && lane !== last ? 2 : 0;
                const y = middles[index]! + (stacked ? -thick / 2 : (lane - lanes / 2) * thick);
                return <path key={lane} fill={colour(lane)} d={bar(a, y, Math.max(1, b - a - gap), thick - (lanes > 1 ? 2 : 0), stacked && lane !== last ? "none" : each[1] < 0 ? "left" : "right")} />;
              })}
              {lone && value !== null ? (
                <text className="chart-value" x={at(Math.max(0, value)) + 6} y={middles[index]! + 4}>
                  {valueLabel(value, unitOnEach(unit) ? unit : undefined)}
                </text>
              ) : null}
            </g>
          );
        })}
        <line className="chart-base" x1={at(0)} x2={at(0)} y1={top} y2={bottom} />
      </>
    ),
  };
}

/** What all charts with their values going up have: the lines across and the numbers beside them. */
function upright(chart: Chart, width: number, right: number) {
  const scale = valueTicks(chart);
  const { low, high, ticks } = scale;
  const said = ticks.map((tick) => axisLabel(tick, scale, chart.unit));
  const left = Math.max(...said.map(wide)) + 12;
  const top = 10;
  const bottom = HEIGHT - 26;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  return {
    left,
    top,
    bottom,
    y,
    across: width - left - right,
    grid: ticks.map((tick, index) => (
      <g key={tick}>
        <line className={tick === 0 || (low > 0 && index === 0) || (high < 0 && index === 0) ? "chart-base" : "chart-grid"} x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} />
        <text x={left - 8} y={y(tick) + 4} textAnchor="end">
          {said[index]}
        </text>
      </g>
    )),
  };
}

function standingBars(chart: Chart, width: number): Drawn {
  const { labels, series, stacked, unit } = chart;
  const { left, top, bottom, y, across, grid } = upright(chart, width, 4);
  const step = across / labels.length;
  const lanes = stacked ? 1 : series.length;
  const thick = Math.max(3, Math.min(THICKEST, (step * 0.72) / lanes));
  const middles = labels.map((_, index) => left + step * (index + 0.5));
  const said = series.length === 1 ? labels.map((_, index) => valueLabel(series[0]!.values[index] ?? null, unitOnEach(unit) ? unit : undefined)) : [];
  const each = said.length > 0 && Math.max(...said.map(wide)) < step - 4;
  return {
    height: HEIGHT,
    spots: labels.map((_, index) => ({ x: middles[index]!, y: y(Math.max(0, ...lengths(chart, index).map((ends) => ends?.[1] ?? 0))) })),
    nearest: (x) => (x >= left ? closest(middles, x) : undefined),
    pointed: (index) => <rect className="chart-lit" x={middles[index]! - step / 2} y={top - 8} width={step} height={bottom - top + 8} rx={8} />,
    marks: (
      <>
        {grid}
        {labels.map((label, index) => {
          const ends = lengths(chart, index);
          const last = ends.findLastIndex((pair) => pair && pair[0] !== pair[1]);
          const value = series[0]!.values[index] ?? null;
          return (
            <g key={index}>
              {ends.map((pair, lane) => {
                if (!pair || pair[0] === pair[1]) return null;
                const [a, b] = [y(Math.max(...pair)), y(Math.min(...pair))];
                const gap = stacked && lane !== last ? 2 : 0;
                const x = middles[index]! + (stacked ? -thick / 2 : (lane - lanes / 2) * thick);
                return <path key={lane} fill={colour(lane)} d={bar(x, a + gap, thick - (lanes > 1 ? 2 : 0), Math.max(1, b - a - gap), stacked && lane !== last ? "none" : pair[1] < 0 ? "bottom" : "top")} />;
              })}
              {each && value !== null ? (
                <text className="chart-value" x={middles[index]} y={value < 0 ? y(value) + 14 : y(value) - 5} textAnchor="middle">
                  {said[index]}
                </text>
              ) : null}
              <text x={middles[index]} y={HEIGHT - 8} textAnchor="middle">
                {label}
              </text>
            </g>
          );
        })}
      </>
    ),
  };
}

function lines(chart: Chart, width: number): Drawn {
  const { type, labels, at, series, scale, stacked } = chart;
  const scatter = type === "scatter";
  const tops = series.map(({ values }, index) => values.map((value, place) => (value === null ? null : stacked ? series.slice(0, index + 1).reduce((sum, each) => sum + (each.values[place] ?? 0), 0) : value)));
  // Named at their ends where those lie apart, which saves looking from the lines to a legend and back.
  const names = series.map(({ name }) => name);
  const room = Math.max(...names.map(wide)) + 14;
  const ends = tops.map((values) => values.findLast((value) => value !== null) ?? 0);
  const probe = upright(chart, width, 0);
  const apart = ends.map(probe.y).sort((a, b) => a - b).every((end, index, all) => index === 0 || end - all[index - 1]! >= 15);
  const named = !scatter && !stacked && series.length > 1 && series.length <= 4 && apart && room < width * 0.24 && tops.every((values) => values.at(-1) !== null);
  const { left, top, bottom, y, across, grid } = upright(chart, width, named ? room : 12);

  let [low, high] = [Math.min(...at), Math.max(...at)];
  if (scatter) {
    const spare = (high - low) * 0.04 || 1;
    [low, high] = [low - spare, high + spare];
  }
  const x = (value: number) => left + (high === low ? across / 2 : ((value - low) / (high - low)) * across);
  const count = Math.max(2, Math.floor(across / 74));
  const years = areYears(chart);
  const marked: ReadonlyArray<{ at: number; label: string }> =
    scale === "time"
      ? timeTicks(low, high, count)
      : scale === "number"
        ? ticksWithin(low, high, count, years).map((tick) => ({ at: tick, label: years ? String(tick) : axisLabel(tick, { low, high }) }))
        : labels.map((label, index) => ({ at: index, label: short(label, 14) })).filter((_, index) => index % Math.max(1, Math.ceil((labels.length * (Math.max(...labels.map((label) => wide(short(label, 14)))) + 12)) / across)) === 0);
  const path = (values: ReadonlyArray<number | null>) =>
    values.reduce<string>((drawn, value, index) => (value === null ? drawn : `${drawn}${index === 0 || values[index - 1] === null ? "M" : "L"}${x(at[index]!).toFixed(1)},${y(value).toFixed(1)}`), "");
  /** Each stretch without a gap, closed along what lies under it. */
  const under = (which: number) => {
    const values = tops[which]!;
    const stretches: number[][] = [];
    for (const [index, value] of values.entries()) {
      if (value === null) continue;
      if (index > 0 && values[index - 1] !== null) stretches.at(-1)!.push(index);
      else stretches.push([index]);
    }
    const floor = (index: number) => (stacked && which > 0 ? series.slice(0, which).reduce((sum, each) => sum + (each.values[index] ?? 0), 0) : 0);
    return stretches.map((stretch) => `M${stretch.map((index) => `${x(at[index]!)},${y(values[index]!)}`).join("L")}L${stretch.toReversed().map((index) => `${x(at[index]!)},${y(floor(index))}`).join("L")}Z`).join("");
  };
  const xs = at.map(x);
  const highest = labels.map((_, index) => Math.min(...tops.map((values) => (values[index] === null || values[index] === undefined ? bottom : y(values[index]!)))));
  const dot = (which: number, index: number, size: number) => {
    const value = tops[which]![index];
    return value === null || value === undefined ? null : <circle key={`${which}-${index}`} className="chart-dot" cx={xs[index]} cy={y(value)} r={size} fill={colour(which)} />;
  };
  const alone = (values: ReadonlyArray<number | null>, index: number) => values[index] !== null && (values[index - 1] ?? null) === null && (values[index + 1] ?? null) === null;
  return {
    height: HEIGHT,
    named,
    spots: labels.map((_, index) => ({ x: xs[index]!, y: highest[index]! })),
    nearest: (px, py) => {
      if (!scatter) return px >= left - 8 ? closest(xs, px) : undefined;
      const far = xs.map((each, index) => Math.min(...tops.map((values) => (values[index] === null ? Infinity : Math.hypot(each - px, y(values[index]!) - py)))));
      const best = closest(far, 0);
      return best !== undefined && far[best]! <= 24 ? best : undefined;
    },
    pointed: (index) => (
      <>
        {scatter ? null : <line className="chart-cross" x1={xs[index]} x2={xs[index]} y1={top} y2={bottom} />}
        {series.map((_, which) => dot(which, index, scatter ? 7 : 5.5))}
      </>
    ),
    marks: (
      <>
        {grid}
        {marked.map(({ at: tick, label }) => (
          <text key={tick} x={x(tick)} y={HEIGHT - 8} textAnchor={x(tick) + wide(label) / 2 > width ? "end" : "middle"}>
            {label}
          </text>
        ))}
        {type === "area" ? series.map((_, which) => <path key={which} d={under(which)} fill={colour(which)} fillOpacity={stacked ? 0.55 : 0.1} />) : null}
        {scatter
          ? series.map((_, which) => labels.map((__, index) => dot(which, index, 5)))
          : tops.map((values, which) => (
              <g key={which}>
                <path className="chart-line" d={path(values)} stroke={colour(which)} />
                {values.map((_, index) => (alone(values, index) ? dot(which, index, 4) : null))}
                {stacked ? null : dot(which, values.findLastIndex((value) => value !== null), 5)}
              </g>
            ))}
        {named
          ? names.map((name, which) => (
              <text key={which} className="chart-name" x={xs.at(-1)! + 10} y={y(ends[which]!) + 4}>
                {name}
              </text>
            ))
          : null}
      </>
    ),
  };
}

function draw(chart: Chart, width: number): Drawn {
  if (chart.type !== "bar") return lines(chart, width);
  const step = (width - 50) / chart.labels.length;
  const fits = chart.labels.every((label) => wide(label) < step - 6) && step >= (chart.stacked ? 1 : chart.series.length) * 5 + 6;
  return fits ? standingBars(chart, width) : lyingBars(chart, width);
}

const KINDS: Readonly<Record<Chart["type"], string>> = { line: "Line chart", area: "Area chart", bar: "Bar chart", scatter: "Scatter chart" };

export function ChartView({ chart }: { chart: Chart }) {
  const { type, title, unit, x, source, series, labels, at, stacked } = chart;
  const { ref, width } = useWidth();
  const [spot, setSpot] = useState<number>();
  const [asTable, setAsTable] = useState(false);
  const heading = useId();
  const drawn = useMemo(() => (width >= 120 ? draw(chart, width) : undefined), [chart, width]);
  // It may have been drawn again from fewer numbers.
  const shown = spot !== undefined && spot < labels.length ? spot : undefined;
  const place = shown === undefined ? undefined : drawn?.spots[shown];
  const pointsNamed = type === "scatter" && chart.labels.some((label, index) => Number(label) !== at[index]);
  const rows = useMemo(
    () => [
      pointsNamed ? ["", x ?? "", ...series.map(({ name }) => name)] : [x ?? "", ...series.map(({ name }) => name)],
      ...labels.map((label, index) => [label, ...(pointsNamed ? [String(at[index])] : []), ...series.map(({ values }) => (values[index] === null || values[index] === undefined ? "" : String(values[index])))]),
    ],
    [pointsNamed, x, series, labels, at],
  );
  const key = (event: KeyboardEvent) => {
    const last = labels.length - 1;
    const to = { ArrowRight: Math.min(last, (shown ?? -1) + 1), ArrowDown: Math.min(last, (shown ?? -1) + 1), ArrowLeft: Math.max(0, (shown ?? 1) - 1), ArrowUp: Math.max(0, (shown ?? 1) - 1), Home: 0, End: last }[event.key];
    if (event.key === "Escape" && shown !== undefined) event.stopPropagation();
    else if (to === undefined) return;
    event.preventDefault();
    setSpot(to);
  };
  const legend = series.length > 1 && !drawn?.named;
  // One series is said by the title; a unit that each number doesn't carry is said once.
  const said = [type === "scatter" && x ? `${series.length === 1 ? series[0]!.name : "Values"} by ${x}` : series.length === 1 && series[0]!.name !== title ? series[0]!.name : "", unit && !unitOnEach(unit) ? unit : ""].filter(Boolean).join(", ");
  return (
    <figure className="chart" aria-labelledby={title ? heading : undefined}>
      <figcaption>
        <div>
          {title ? (
            <strong id={heading} dir="auto">
              {title}
            </strong>
          ) : null}
          {said ? <span dir="auto">{said}</span> : null}
        </div>
        <button type="button" className="chart-turn" aria-pressed={asTable} aria-label={asTable ? "Show the chart" : "Show the numbers"} title={asTable ? "Chart" : "Numbers"} onClick={() => setAsTable(!asTable)}>
          <Icon name={asTable ? "chart" : "table"} />
        </button>
      </figcaption>
      {legend && !asTable ? (
        <ul className="chart-legend" data-mark={type === "line" ? "line" : type === "scatter" ? "dot" : "box"}>
          {series.map(({ name }, index) => (
            <li key={index} style={{ "--series": colour(index) } as CSSProperties} dir="auto">
              {name}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="chart-space" ref={ref} hidden={asTable} onPointerLeave={() => setSpot(undefined)}>
        {drawn ? (
          <svg
            width={width}
            height={drawn.height}
            viewBox={`0 0 ${width} ${drawn.height}`}
            role="img"
            aria-label={`${KINDS[type]}${title ? `: ${title}` : ""}. ${series.map(({ name }) => name).join(", ")}, ${labels.length} ${labels.length === 1 ? "value" : "values"}${labels.length > 1 && type !== "scatter" ? ` from ${labels[0]} to ${labels.at(-1)}` : ""}.`}
            tabIndex={0}
            onKeyDown={key}
            onBlur={() => setSpot(undefined)}
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setSpot(drawn.nearest(event.clientX - box.left, event.clientY - box.top));
            }}
          >
            {shown !== undefined && type === "bar" ? drawn.pointed(shown) : null}
            {drawn.marks}
            {shown !== undefined && type !== "bar" ? drawn.pointed(shown) : null}
          </svg>
        ) : null}
        {place && shown !== undefined ? (
          <div className="chart-tip" data-side={place.x > width / 2 ? "left" : "right"} style={{ left: place.x, top: Math.max(0, Math.min(place.y - 14, drawn!.height - 34 - series.length * 20)) }} role="status">
            <span dir="auto">{pointsNamed || type !== "scatter" ? labels[shown] : `${x ?? "x"} ${labels[shown]}`}</span>
            {pointsNamed ? (
              <p>
                <b>{valueLabel(at[shown]!)}</b> <span>{x}</span>
              </p>
            ) : null}
            {series.map(({ name, values }, index) =>
              type === "scatter" && values[shown] === null ? null : (
                <p key={index} style={{ "--series": colour(index) } as CSSProperties}>
                  {series.length > 1 ? <i aria-hidden /> : null}
                  <b>{valueLabel(values[shown] ?? null, unit)}</b> {series.length > 1 || pointsNamed ? <span dir="auto">{name}</span> : null}
                </p>
              ),
            )}
            {stacked ? (
              <p>
                <b>{valueLabel(series.reduce((sum, { values }) => sum + (values[shown] ?? 0), 0), unit)}</b> <span>in all</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {asTable ? <TableView rows={rows} /> : null}
      {source ? (
        <p className="chart-source" dir="auto">
          {source}
        </p>
      ) : null}
    </figure>
  );
}
