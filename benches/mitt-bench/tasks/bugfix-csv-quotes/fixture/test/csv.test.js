import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../src/csv.js";
import { toRecords } from "../src/records.js";

test("rows and fields", () => {
  assert.deepEqual(parseCsv("a,b,c\n1,2,3\n"), [["a", "b", "c"], ["1", "2", "3"]]);
});

test("CRLF line endings, no final line break, empty fields", () => {
  assert.deepEqual(parseCsv("a,,c\r\n1,2,"), [["a", "", "c"], ["1", "2", ""]]);
});

test("quoted fields keep their commas and quotes", () => {
  assert.deepEqual(parseCsv('name,quote\n"Smith, J","He said ""hi"""\n'), [["name", "quote"], ["Smith, J", 'He said "hi"']]);
});

test("records are keyed by the header", () => {
  assert.deepEqual(toRecords("id,name\n1,Ada\n2\n"), [{ id: "1", name: "Ada" }, { id: "2", name: "" }]);
});
