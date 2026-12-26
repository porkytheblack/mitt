import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { InvalidRequestError } from "mitt-daemon";
import { maskedArgs, maskedLine, maskedUrl, secretsIn, unmaskedArgs, unmaskedLine, unmaskedUrl } from "../src/project/masked.js";

const KEY = "sk-live-0123456789abcdef";

describe("a server's command line and address, as clients see them", () => {
  test("a value named as a credential, or that looks like one, is masked; the rest is as written", () => {
    assert.deepEqual(maskedArgs(["-y", "@acme/server", "--api-key", "short", `--token=${KEY}`, "-e", "DB_PASSWORD=hunter2", "--header", "Authorization: Bearer abc", KEY, "--port", "8080", "/srv/data"]), [
      "-y", "@acme/server", "--api-key", "[redacted]", "--token=[redacted]", "-e", "DB_PASSWORD=[redacted]", "--header", "Authorization: [redacted]", "[redacted]", "--port", "8080", "/srv/data",
    ]);
    assert.deepEqual(maskedArgs(["--no-auth", "yes", "--api-key", "--verbose"]), ["--no-auth", "yes", "--api-key", "--verbose"], "a flag isn't a value, and one that switches something off takes none");
    assert.equal(maskedUrl(`https://ada:pw@api.test/mcp/${KEY}/x?team=web&access_token=abc&id=${KEY}#top`), "https://ada:[redacted]@api.test/mcp/[redacted]/x?team=web&access_token=[redacted]&id=[redacted]#top");
    for (const url of ["https://api.test/mcp", "http://localhost:3000/mcp?team=web", "not an address"]) assert.equal(maskedUrl(url), url);
  });

  test("a line for a shell is looked through word by word, and JSON field by field", () => {
    const lines: Array<[line: string, shown: string]> = [
      ["export API_KEY=short; npx server", "export API_KEY=[redacted]; npx server"],
      ["cd /srv && TOKEN='a b' ./run --name=\"my server\"", "cd /srv && TOKEN='[redacted]' ./run --name=\"my server\""],
      [`curl -H "Authorization: Bearer abc" -H X-Team:blue "https://x.test/?a=1&token=abc"`, `curl -H "Authorization: [redacted]" -H X-Team:[redacted] "https://x.test/?a=1&token=[redacted]"`],
      [`curl -d '{"text":"Done"}' https://hooks.test/services/T01/${KEY}`, `curl -d '{"text":"Done"}' https://hooks.test/services/T01/[redacted]`],
      ["curl -u ada:pw https://x.test", "curl -u ada:[redacted] https://x.test"],
      [`curl -sSu "ada@x.test:p w" x.test`, `curl -sSu "ada@x.test:[redacted]" x.test`],
      [`curl -uada:pw -H"X-Team: blue" --header='X-Team: blue' --proxy-user=ada:pw x.test`, `curl -uada:[redacted] -H"X-Team: [redacted]" --header='X-Team: [redacted]' --proxy-user=ada:[redacted] x.test`],
      ["sudo -u www-data serve -u https://x.test/mcp --gpu cuda:0 -h x.test:80", "sudo -u www-data serve -u https://x.test/mcp --gpu cuda:0 -h x.test:80"],
      [`bash -c "export TOKEN='abc'; ./run"`, `bash -c "export TOKEN='[redacted]'; ./run"`],
      ["node .claude/check.mjs --strict 2>&1 | tail -5", "node .claude/check.mjs --strict 2>&1 | tail -5"],
    ];
    for (const [line, shown] of lines) {
      assert.equal(maskedLine(line), shown);
      assert.deepEqual(maskedArgs(["-c", line]), ["-c", shown], "as one argument, for a server");
    }
    assert.deepEqual(maskedArgs(["--config", '{"apiKey": "abc", "headers": {"Authorization":"Bearer abc"}, "team":"web"}', "--env=API_KEY=abc", "--header=X-Key:abc"]), [
      "--config", '{"apiKey": "[redacted]", "headers": {"Authorization":"[redacted]"}, "team":"web"}', "--env=API_KEY=[redacted]", "--header=X-Key:[redacted]",
    ]);
  });

  test("text made to be hard to read takes no time", () => {
    const started = performance.now();
    const n = 100_000;
    for (const text of ["a=".repeat(n), '"'.repeat(n), `${'\\"'.repeat(n)}`, "';".repeat(n), `"${"'".repeat(n)}`, `{"${'a":"'.repeat(n)}`, "&".repeat(n), "- ".repeat(n), "-u ".repeat(n), `-u${" ".repeat(n)}`, `-u ${"a".repeat(n)}`, `{${" ".repeat(n)}`]) {
      assert.equal(maskedArgs(["-c", text]).length, 2);
      maskedLine(text);
      maskedUrl(`https://x.test/${text}`);
    }
    assert.ok(performance.now() - started < 5_000, `${Math.round(performance.now() - started)} ms`);
  });

  test("what the masks stand for is known, to keep it out of everything else", () => {
    assert.deepEqual(secretsIn({ command: "TOKEN=one run", args: ["--api-key", "short", "x", "export KEY=\"two\"; y"], url: "https://ada:pw@api.test/" }), ["one", "short", "two", "pw"]);
    assert.deepEqual(secretsIn({}), []);
  });

  test("sent back as shown, they are whole again, wherever else the line changed", () => {
    const kept = ["serve", "--api-key", KEY, "--backup-key", `${KEY}2`, "--port", "1"];
    const shown = maskedArgs(kept);
    assert.deepEqual(unmaskedArgs(shown, kept), kept);
    assert.deepEqual(unmaskedArgs(["serve", "--port", "2", "--backup-key", "[redacted]", "--api-key", "[redacted]"], kept), ["serve", "--port", "2", "--backup-key", `${KEY}2`, "--api-key", KEY]);
    const url = `https://ada:pw@api.test/mcp?token=${KEY}`;
    assert.equal(unmaskedUrl(maskedUrl(url), url), url);
    assert.equal(unmaskedUrl("https://other.test/", url), "https://other.test/");
    const line = `TOKEN=${KEY} run`;
    assert.equal(unmaskedLine(maskedLine(line), line), line);
  });

  test("a mask that could stand for anything is refused, not guessed", () => {
    assert.throws(() => unmaskedArgs(["[redacted]"], ["--api-key", KEY, "--token", `${KEY}2`]), InvalidRequestError);
    assert.throws(() => unmaskedArgs(["--key", "[redacted]"]), InvalidRequestError);
    assert.throws(() => unmaskedUrl("https://other.test/?token=[redacted]", `https://api.test/?token=${KEY}`), InvalidRequestError, "a key isn't sent to another host");
    assert.throws(() => unmaskedUrl("https://[redacted]@api.test/", undefined), InvalidRequestError);
  });
});
