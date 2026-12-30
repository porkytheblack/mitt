import assert from "node:assert/strict";
import { test } from "node:test";
import { ChartProblem, chartsIn, readChart } from "../lib/chart/read";
import { areYears, axisLabel, roundTicks, ticksWithin, timeTicks, valueLabel, valueTicks } from "../lib/chart/scale";

const problem = (text: string): string => {
  try {
    readChart(text);
  } catch (error) {
    assert.ok(error instanceof ChartProblem);
    return error.message;
  }
  return assert.fail("It was read.");
};

test("a chart is its settings and then its numbers", () => {
  const chart = readChart("type: line\ntitle: Rent: two rooms\nunit: €\n\nMonth, Lisbon, Porto\n2025-02, 1435, 1090\n2025-01, \"1,420\", -\n");
  assert.equal(chart.title, "Rent: two rooms");
  assert.equal(chart.scale, "time");
  // In the order of time, however they were written.
  assert.deepEqual(chart.labels, ["2025-01", "2025-02"]);
  assert.deepEqual(chart.series, [{ name: "Lisbon", values: [1420, 1435] }, { name: "Porto", values: [null, 1090] }]);
  assert.equal(chart.x, "Month");
});

test("numbers are read as people write them", () => {
  assert.deepEqual(readChart("a,b\nx,4.2%\ny,$12\nz,-$3\nw,1 200\nv,−5\nu,n/a").series[0]!.values, [4.2, 12, -3, 1200, -5, null]);
  assert.match(problem("a,b\nx,about 3"), /"about 3" in row 1, under b, is no number/);
});

test("what goes along the axis is told from what it holds", () => {
  assert.equal(readChart("Year,n\n1990,1\n2000,2").scale, "number");
  assert.equal(readChart("Day,n\n2025-01-31,1\n2025-02-01,2").scale, "time");
  assert.equal(readChart("Day,n\n2025-02-31,1\n2025-03-01,2").scale, "category");
  assert.equal(readChart("City,n\nRome,1\nOslo,2").scale, "category");
  assert.equal(readChart("type: bar\nYear,n\n2000,1\n1990,2").labels[0], "2000");
  assert.ok(areYears(readChart("Year,n\n1990,1\n2000,2")));
});

test("points may have names", () => {
  const chart = readChart("type: scatter\nCountry, GDP, Years\nNorway, 87000, 83\nKenya, 2100, 62");
  assert.deepEqual([chart.labels, chart.at, chart.x], [["Norway", "Kenya"], [87000, 2100], "GDP"]);
  assert.equal(chart.series.length, 1);
  const groups = readChart("type: scatter\nWeight,Adelie,Gentoo\n3700,181,\n5400,,219");
  assert.deepEqual(groups.series.map(({ values }) => values), [[181, null], [null, 219]]);
});

test("what is wrong is said so it can be put right", () => {
  assert.match(problem("type: pie\na,b\n1,2"), /no type "pie".*line, area, bar, scatter/);
  assert.match(problem("colour: red\na,b\n1,2"), /no setting "colour"/);
  assert.match(problem("type: bar"), /no numbers/);
  assert.match(problem("a,b\nx,1,200"), /Row 1 .* has 3 cells/);
  assert.match(problem(`type: scatter\nx,a,b,c,d\n1,1,1,1,1`), /4 series/);
  assert.match(problem("type: scatter\nCity,n\nRome,1"), /needs numbers under City/);
  assert.match(problem("type: bar\nstacked: yes\nx,a,b\nq,1,-1"), /below zero/);
  assert.match(problem("a,b\nx,"), /empty/);
  assert.match(problem(`type: bar\na,b\n${Array.from({ length: 41 }, (_, index) => `c${index},1`).join("\n")}`), /41 bars/);
});

test("the charts of a text are found where they stand", () => {
  assert.deepEqual(chartsIn("Hello\n```chart\na,b\n1,2\n```\n~~~js\n```chart\n~~~\n````chart\nc,d\n```\n````\n```chart\nopen"), ["a,b\n1,2", "c,d\n```", "open"]);
  assert.deepEqual(chartsIn("```charts\na\n```"), []);
});

test("axes end on round numbers", () => {
  assert.deepEqual(roundTicks(0, 8.7), { low: 0, high: 10, ticks: [0, 5, 10] });
  assert.deepEqual(roundTicks(-3, 4.2).ticks, [-4, -2, 0, 2, 4, 6]);
  assert.deepEqual(roundTicks(0, 0.3).ticks, [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(roundTicks(5, 5).low, 0);
  assert.deepEqual(ticksWithin(1990, 2010, 4, true), [1990, 1995, 2000, 2005, 2010]);
  assert.deepEqual(ticksWithin(2020, 2022, 8, true), [2020, 2021, 2022]);
  // What has a length starts at zero, and a line needn't.
  assert.equal(valueTicks(readChart("type: bar\na,b\nx,100\ny,101")).low, 0);
  assert.equal(valueTicks(readChart("type: line\na,b\nx,100\ny,101")).low, 100);
});

test("time is marked where a person would mark it", () => {
  const at = (iso: string) => Date.parse(`${iso}Z`);
  assert.deepEqual(timeTicks(at("2024-01-01T00:00"), at("2025-10-01T00:00"), 5).map(({ label }) => label), ["2024", "Jul", "2025", "Jul"]);
  assert.deepEqual(timeTicks(at("2025-11-01T00:00"), at("2025-11-06T00:00"), 4).map(({ label }) => label), ["1 Nov", "3 Nov", "5 Nov"]);
  assert.deepEqual(timeTicks(at("2025-11-01T21:30"), at("2025-11-02T03:00"), 4).map(({ label }) => label), ["22:00", "2 Nov", "02:00"]);
});

test("numbers are said with their unit", () => {
  assert.equal(axisLabel(20_000, { low: 0, high: 30_000 }, "$"), "$20K");
  assert.equal(axisLabel(2_000, { low: 0, high: 8_000 }), "2,000");
  assert.equal(valueLabel(-3, "$"), "-$3");
  assert.equal(valueLabel(8.7, "million"), "8.7 million");
  assert.equal(valueLabel(4.25, "%"), "4.25%");
  assert.equal(valueLabel(null), "–");
});
