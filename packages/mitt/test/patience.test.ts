import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { isRetriedByTransport, markRetriedByTransport, type ModelAdapter, type ModelPromptResult, type NotifySubscribersFunction, type PromptRequest } from "glove-core";
import { Patience, PatientModel, type Surroundings } from "../src/models/patience.js";
import { askedToWait, isConnected, troubleOf } from "../src/models/trouble.js";
import type { ModelWaitEvent } from "../src/protocol.js";

const REQUEST: PromptRequest = { messages: [] };
const REPLY: ModelPromptResult = { messages: [{ sender: "agent", text: "Here." }], tokens_in: 1, tokens_out: 1 };
const silent: NotifySubscribersFunction = async () => undefined;

const noWay = () => new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.example.com"), { code: "ENOTFOUND" }) });
const answered = (status: number, headers?: Record<string, string>, code?: string) =>
  markRetriedByTransport(Object.assign(new Error(`${status} from the provider`), { status, ...(headers ? { headers: new Headers(headers) } : {}), ...(code ? { code } : {}) }));

/** A computer whose clock goes on only while something waits. */
class Computer implements Surroundings {
  time = 0;
  connected = true;
  /** What happens at a pause, by how many there were. */
  constructor(private readonly at: (pause: number, computer: Computer) => void = () => undefined) {}
  private pauses = 0;
  now = () => this.time;
  isConnected = async () => this.connected;
  async pause(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.time += ms;
    this.at(++this.pauses, this);
    await Promise.resolve();
    signal.throwIfAborted();
  }
}

/** A model that fails with these, one after the other, and answers then. */
class Failing implements ModelAdapter {
  readonly name = "failing";
  tries = 0;
  constructor(private readonly errors: ReadonlyArray<() => unknown>) {}
  setSystemPrompt(): void {}
  async prompt(_request: PromptRequest, notify: NotifySubscribersFunction): Promise<ModelPromptResult> {
    const error = this.errors[this.tries++];
    if (error) throw error();
    await notify("text_delta", { text: "Here." });
    return REPLY;
  }
}

const times = (count: number, error: () => unknown) => Array.from({ length: count }, () => error);

function patient(model: ModelAdapter, computer: Computer, options?: ConstructorParameters<typeof PatientModel>[2]) {
  const said: ModelWaitEvent[] = [];
  const patience = new Patience((wait) => said.push(wait), computer);
  return { said, patience, model: new PatientModel(model, patience, options) };
}

test("what is in the way is told from the error, whatever a library put around it", () => {
  assert.equal(troubleOf(noWay(), false), "offline");
  assert.equal(troubleOf(noWay(), true), "unreachable");
  assert.equal(troubleOf(new Error("Connection error.", { cause: noWay() }), true), "unreachable");
  assert.equal(troubleOf(answered(429), true), "busy");
  assert.equal(troubleOf(answered(529), true), "busy");
  assert.equal(troubleOf(answered(500), true), "failing");
  assert.equal(troubleOf(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }), true), "failing");
  assert.equal(troubleOf(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" }), false), "failing");
  // Without a network a connection that broke off is no provider's fault. One that answers is there all the same: it may be on this computer.
  assert.equal(troubleOf(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }), false), "offline");
  assert.equal(troubleOf(answered(500), false), "failing");
});

test("what would fail again isn't waited for", () => {
  assert.equal(troubleOf(answered(400), true), undefined);
  assert.equal(troubleOf(answered(401), true), undefined);
  assert.equal(troubleOf(answered(429, undefined, "insufficient_quota"), true), undefined);
  assert.equal(troubleOf(new DOMException("This operation was aborted", "AbortError"), true), undefined);
  assert.equal(troubleOf(undefined, true), undefined);
});

test("whether there is a network is known at once, one way or the other", { timeout: 5_000 }, async () => {
  assert.equal(typeof (await isConnected()), "boolean");
});

test("the waits get longer from try to try, and it says when it has its model back", async () => {
  const computer = new Computer();
  const { model, said } = patient(new Failing(times(4, () => answered(503))), computer);
  assert.deepEqual(await model.prompt(REQUEST, silent), REPLY);
  assert.deepEqual(said.map(({ trouble, delayMs }) => [trouble, delayMs]), [["busy", 1_000], ["busy", 2_000], ["busy", 4_000], ["busy", 8_000], [undefined, undefined]]);
  assert.equal(said[0]!.error, "503 from the provider");
  assert.equal(computer.time, 15_000);
});

test("a provider that asks for more time gets it, within reason", async () => {
  assert.equal(askedToWait(answered(429, { "retry-after": "20" })), 20_000);
  assert.equal(askedToWait(answered(429, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" })), undefined);
  assert.equal(askedToWait(answered(429)), undefined);
  const { model, said } = patient(new Failing([() => answered(429, { "retry-after": "20" }), () => answered(429, { "retry-after": "86400" })]), new Computer());
  await model.prompt(REQUEST, silent);
  assert.deepEqual(said.map(({ delayMs }) => delayMs), [20_000, 300_000, undefined]);
});

test("a provider that goes on failing is given up, and nobody begins the wait again", async () => {
  const failing = new Failing(times(50, () => answered(500)));
  const { model, said } = patient(failing, new Computer());
  await assert.rejects(model.prompt(REQUEST, silent), (error: Error) => {
    assert.match(error.message, /isn't answering, after 10 tries: 500 from the provider/);
    return isRetriedByTransport(error);
  });
  assert.equal(failing.tries, 10);
  assert.deepEqual(said.at(-1), {});
});

test("without a network it waits as long as that takes, and goes on the moment there is one", async () => {
  const computer = new Computer((pause, here) => (here.connected = pause >= 7_200));
  computer.connected = false;
  const failing: ModelAdapter = {
    name: "far",
    setSystemPrompt: () => undefined,
    prompt: async () => {
      if (!computer.connected) throw noWay();
      return REPLY;
    },
  };
  const { model, said } = patient(failing, computer);
  assert.deepEqual(await model.prompt(REQUEST, silent), REPLY);
  // Two hours, and not a minute more for the wait it was in.
  assert.equal(computer.time, 7_200_000);
  assert.ok(said.slice(0, -1).every(({ trouble }) => trouble === "offline"));
});

test("after the computer slept, the waits begin again from the shortest", async () => {
  // It falls asleep for an hour in the fourth wait, which is of eight seconds.
  const computer = new Computer((pause, here) => void (pause === 9 && (here.time += 3_600_000)));
  const { model, said } = patient(new Failing(times(5, () => answered(500))), computer);
  await model.prompt(REQUEST, silent);
  assert.deepEqual(said.map(({ delayMs }) => delayMs), [1_000, 2_000, 4_000, 8_000, 1_000, undefined]);
});

test("the person can have it try at once", async () => {
  const computer = new Computer((pause) => void (pause === 2 && patience.tryNow()));
  const { model, said, patience } = patient(new Failing([() => answered(503, { "retry-after": "240" })]), computer);
  assert.deepEqual(await model.prompt(REQUEST, silent), REPLY);
  assert.equal(computer.time, 2_000);
  assert.deepEqual(said.map(({ trouble }) => trouble), ["busy", undefined]);
});

test("a run that is stopped waits no longer", async () => {
  const stop = new AbortController();
  const computer = new Computer((pause) => void (pause === 2 && stop.abort()));
  const failing = new Failing(times(50, () => answered(503)));
  const { model, said } = patient(failing, computer);
  await assert.rejects(model.prompt(REQUEST, silent, stop.signal), { name: "AbortError" });
  assert.equal(failing.tries, 2);
  assert.deepEqual(said.at(-1), {});
});

test("a reply that broke off is left to Glove, which takes back what came of it", async () => {
  let tries = 0;
  const breaking: ModelAdapter = {
    name: "breaking",
    setSystemPrompt: () => undefined,
    async prompt(_request, notify) {
      tries++;
      await notify("text_delta", { text: "He" });
      throw answered(500);
    },
  };
  const { model, said } = patient(breaking, new Computer());
  await assert.rejects(model.prompt(REQUEST, silent), /500 from the provider/);
  assert.equal(tries, 1);
  assert.deepEqual(said, []);
});

test("two requests of a run that wait are told as one wait", async () => {
  const computer = new Computer();
  const said: ModelWaitEvent[] = [];
  const patience = new Patience((wait) => said.push(wait), computer);
  const [one, other] = [new PatientModel(new Failing(times(1, () => answered(503))), patience), new PatientModel(new Failing(times(3, () => answered(503))), patience)];
  await Promise.all([one.prompt(REQUEST, silent), other.prompt(REQUEST, silent)]);
  assert.equal(said.filter(({ trouble }) => trouble === undefined).length, 1);
  assert.deepEqual(said.at(-1), {});
});

test("a request that was on its way when the computer fell asleep is sent again once it is awake", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const computer = new Computer();
    const look = (ms: number) => {
      computer.time += ms;
      mock.timers.tick(1_000);
    };
    let tries = 0;
    const lost: ModelAdapter = {
      name: "lost",
      setSystemPrompt: () => undefined,
      prompt: (_request, _notify, signal) =>
        ++tries > 1 ? Promise.resolve(REPLY) : new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason as Error))),
    };
    const { model, said } = patient(lost, computer);
    const reply = model.prompt(REQUEST, silent);
    // However long an answer takes while the computer is awake is the provider's affair.
    for (let second = 0; second < 300; second++) look(1_000);
    await Promise.resolve();
    assert.equal(tries, 1);
    look(3_600_000);
    for (let second = 0; second < 16; second++) look(1_000);
    assert.deepEqual(await reply, REPLY);
    assert.equal(tries, 2);
    assert.match(said[0]!.error!, /while this computer slept/);
  } finally {
    mock.timers.reset();
  }
});

test("a model that does whole turns is asked again after it began, and a step it takes counts as getting on", async () => {
  let tries = 0;
  const cutOff: ModelAdapter = {
    name: "whole",
    setSystemPrompt: () => undefined,
    async prompt(_request, notify) {
      if (++tries > 15) return REPLY;
      await notify("tool_use", { id: String(tries), name: "look", input: {} });
      throw answered(503);
    },
  };
  assert.equal(await patient(cutOff, new Computer(), { wholeTurns: true }).model.prompt(REQUEST, silent), REPLY);
  assert.equal(tries, 16);
  tries = 0;
  await assert.rejects(patient(cutOff, new Computer()).model.prompt(REQUEST, silent), /503/);
  assert.equal(tries, 1);
});
