// node --test tests/next_conversation.test.mjs — what static/next/conversation.js keeps of a message it is sending.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, hidden: false };
let answer;
globalThis.fetch = () => new Promise((ok) => { answer = (status) => ok({ status }); });
const source = readFileSync(new URL("../static/next/conversation.js", import.meta.url), "utf8");
const { Conversation } = await import("data:text/javascript," + encodeURIComponent("const clientLog = () => {};\n" + source.replace(/^import .*$/gm, "")));
const open = () => Object.assign(new Conversation("relay"), { state: "open" });

test("the page sending a message shows it on its way, another does not know that it got there", async () => {
  const talk = open(), told = [];
  talk.addEventListener("message", ({ detail }) => told.push(detail.message));
  const done = talk.send("hello");
  assert.equal(talk.history()[0], told[0]);      // the very one, so that what redraws the transcript still hears of it
  assert.equal(told[0].status, "sending");
  assert.equal(open().history()[0].status, "unsure");
  assert.equal(await talk.resend(told[0]), false);      // already on its way
  answer(200);
  assert.equal(await done, true);
  assert.deepEqual(open().history().map((m) => [m.text, m.status]), [["hello", "sent"]]);
});
