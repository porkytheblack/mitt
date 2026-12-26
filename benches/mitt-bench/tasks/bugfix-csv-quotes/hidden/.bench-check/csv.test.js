import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../src/csv.js";
import { toRecords } from "../src/records.js";

test("commas and doubled quotes inside quotes", () => {
  assert.deepEqual(parseCsv('"a,b","say ""x""",c\n'), [["a,b", 'say "x"', "c"]]);
  assert.deepEqual(parseCsv('"""quoted"""\n'), [['"quoted"']]);
});

test("line breaks inside quotes are part of the field", () => {
  assert.deepEqual(parseCsv('id,note\n1,"line one\nline two"\n2,plain\n'), [["id", "note"], ["1", "line one\nline two"], ["2", "plain"]]);
  assert.deepEqual(parseCsv('1,"a\r\nb"\r\n2,c\r\n'), [["1", "a\r\nb"], ["2", "c"]]);
});

test("empty quoted fields", () => {
  assert.deepEqual(parseCsv('"",x,""\n'), [["", "x", ""]]);
});

test("quoted fields at the end of CRLF lines and of the text", () => {
  assert.deepEqual(parseCsv('"a","b"\r\n"c","d"\r\n'), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseCsv('"a","b"'), [["a", "b"]]);
});

test("input without quotes parses as it did", () => {
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv("a\n\nb"), [["a"], [""], ["b"]]);
  assert.deepEqual(parseCsv("a,b\r\nc,d\r\n"), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseCsv(" a , b "), [[" a ", " b "]]);
  assert.deepEqual(parseCsv("x,\n"), [["x", ""]]);
});

test("records from quoted CSV", () => {
  assert.deepEqual(toRecords('"full name",city\n"Lovelace, Ada","London"\n'), [{ "full name": "Lovelace, Ada", city: "London" }]);
});
