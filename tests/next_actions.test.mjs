// Browser test: action nodes and a page's variables (static/next/action-nodes.js, backend/extensions/actionnodes.py). All invented.
//   node tests/next_actions.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextactions-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_OWNER_NAME: "Sam", WRITER_OPENS_IN: "", WRITER_ACTIONS_DIR: root + "/actions",
  WRITER_ACTIONS_RUNNER: `python3 ${root}/runner.py`, WRITER_ACTIONS_APPROVED: root + "/ok.json", WRITER_ACTIONS_APPROVE_HINT: "Say: approve {id} {hash}" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN", "WRITER_RELAY_CHAT"]) delete env[name];
fs.writeFileSync(root + "/runner.py", `import json, os, subprocess, sys, threading
job = json.loads(sys.stdin.readline())
child = subprocess.Popen(["bash", "-c", job["script"]], env={"PATH": os.environ["PATH"], **job["env"], **{k: "<" + v + ">" for k, v in job.get("secrets", {}).items()}}, stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True)
def gone():
    sys.stdin.read()
    os.killpg(child.pid, 9)
threading.Thread(target=gone, daemon=True).start()
sys.exit(child.wait() % 256)
`);
const serve = (more = {}) => spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env: { ...env, ...more } });
let server = serve();
const send = async (method, url, body, key) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(key && { Authorization: "Bearer " + key }) }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}


const GREET = { title: "Greet somebody", about: "Says hello.", inputs: [{ name: "who", default: "you" }, { name: "how often", kind: "number", default: "1" }, { name: "tone", choices: ["plain", "loud"] }], good: "They were greeted.", bad: "Nobody was there." };
const propose = (id, script, spec = GREET) => send("POST", "api/actions/propose", { id, script, action_json: JSON.stringify(spec) });
const approve = async (id) => { const { hash } = await send("GET", "api/actions/one?id=" + id); execFileSync("python3", [path.join(REPO, "tools/approve_action.py"), id, hash.slice(0, 32)], { env }); };
const WRONG = ["Two nodes on this page have the id a. Give one another.", "Two nodes on this page have the id a. Give one another.", 'It needs a line "id: a-name", of small letters, digits and -.', "There is no such action.", "It does not ask for colour. Take that line out of the block."];
const text = async (doc = "Daily.md") => (await send("GET", "api/doc?path=" + doc)).content;

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await propose("lab/greet", 'for ((n = 1; n <= HOW_OFTEN; n++)); do echo "$n $TONE: $WHO"; done; sleep 0.6; echo done; [ "$WHO" != nobody ]');
  await approve("lab/greet");
  await propose("lab/slow", "echo waiting; sleep 60", { title: "Take long" });
  await approve("lab/slow");
  await propose("lab/fresh", "echo new", { title: "Not looked at", about: "Prints a word." });
  const start = "# Daily\n\nWhat I run.\n\n```variables\nwho: Sam\n```\n\nFirst this.\n\n```action\nid: hello\nrun: lab/greet\n```\n\nThen that.\n\n```action\nid: long\nrun: lab/slow\n```\n\nThe end.\n";
  await send("PUT", "api/doc", { path: "Daily.md", content: start });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Daily.md", { waitUntil: "load" });
  const node = (id) => page.locator(`#preview .action-node[aria-label="Action: ${id}"]`), hello = node("Greet somebody"), long = node("Take long");
  const chip = (n) => n.locator(".chip").innerText(), field = (name) => hello.getByLabel(name, { exact: true });

  // ---- drawn, with the page's variables ----
  same("both nodes are drawn", await until(() => page.locator("#preview .action-node").count(), 2), 2);
  same("a field has the page's value, or the action's", [await field("who").inputValue(), await field("how often").inputValue(), await field("tone").inputValue(), await hello.getByText("from the page").count()], ["Sam", "1", "plain", 1]);
  same("it is ready", [await chip(hello), await hello.locator("footer > span").first().innerText()], ["Ready", "Not run yet"]);
  if (shots) await page.screenshot({ path: path.join(shots, "actions-ready.png") });

  // ---- run ----
  await hello.getByRole("button", { name: "Run", exact: true }).click();
  same("what it prints is there while it runs", await until(async () => [await chip(hello), await hello.locator(".out").innerText()], ["Running", "1 plain: Sam\n"]), ["Running", "1 plain: Sam\n"]);
  same("and how it ended", await until(async () => [await chip(hello), await hello.locator(".out").innerText(), await hello.locator(".says").innerText()], ["Passed", "1 plain: Sam\ndone\n", "They were greeted."]), ["Passed", "1 plain: Sam\ndone\n", "They were greeted."]);
  same("the document is as it was", await text() === start, true);

  // ---- a value of its own, typed and run at once ----
  await field("how often").fill("2");
  await hello.getByRole("button", { name: "Run again" }).click();
  same("what was just typed is what runs", await until(() => hello.locator(".out").innerText(), "1 plain: Sam\n2 plain: Sam\ndone\n"), "1 plain: Sam\n2 plain: Sam\ndone\n");
  same("and is a line in the block", await until(async () => (await text()).includes("id: hello\nrun: lab/greet\nhow often: 2\n```"), true), true);
  await until(() => chip(hello), "Passed");
  await field("who").fill("nobody");
  await page.keyboard.press("Tab");
  same("the next field keeps the focus", await until(async () => { await pause(500); return page.evaluate(() => document.activeElement.id); }, "action:hello:how often"), "action:hello:how often");
  await hello.getByRole("button", { name: "Run again" }).click();
  same("a failure says so", await until(async () => [await chip(hello), await hello.locator(".says").innerText()], ["Failed", "Nobody was there."]), ["Failed", "Nobody was there."]);
  await hello.getByRole("button", { name: "Use the page's" }).click();
  same("the page's value is back", [await until(() => field("who").inputValue(), "Sam"), (await until(async () => (await text()).includes("who: nobody"), false))], ["Sam", false]);

  // ---- the page's variables ----
  const vars = page.locator("#preview .action-variables");
  await vars.getByLabel("who", { exact: true }).fill("Alex");
  await page.keyboard.press("Enter");
  await page.locator("#preview h1").click();
  same("every node takes it up", [await until(() => field("who").inputValue(), "Alex"), await until(async () => (await text()).includes("```variables\nwho: Alex\n```"), true)], ["Alex", true]);
  await vars.getByLabel("Name of a new variable").fill("tone");
  await vars.getByLabel("Its value").fill("loud");
  await vars.getByRole("button", { name: "Add" }).click();
  same("a new one too", await until(() => field("tone").inputValue(), "loud"), "loud");
  await vars.getByRole("button", { name: "Remove tone" }).click();
  same("and it can go", await until(() => field("tone").inputValue(), "plain"), "plain");

  // ---- typing is not lost to somebody else's edit ----
  await field("who").click();
  await page.keyboard.press("End");
  await page.keyboard.type("ander");
  await send("POST", "api/doc/edit", { path: "Daily.md", ops: [{ op: "replace", anchor: "The end.", text: "The very end." }] });
  await pause(1200);
  same("what is being typed stays", [await field("who").inputValue(), await page.evaluate(() => document.activeElement.id)], ["Alexander", "action:hello:who"]);
  await page.keyboard.press("Enter");
  same("and the edit is drawn after", await until(() => page.locator("#preview").getByText("The very end.").count(), 1), 1);

  // ---- two fields one after the other, and output beyond the basic plane ----
  await field("how often").fill("1");
  await page.keyboard.press("Shift+Tab");
  await field("who").fill("Zo\u{1F680}");
  await pause(700);
  await page.keyboard.press("Enter");
  same("both are written", await until(async () => { const now = await text(); return [now.includes("how often: 1\n"), now.includes("who: Zo\u{1F680}\n")]; }, [true, true]), [true, true]);
  await hello.getByRole("button", { name: "Run again" }).click();
  same("what comes after an emoji is there while it runs on", await until(async () => [await chip(hello), await hello.locator(".out").innerText()], ["Running", "1 plain: Zo\u{1F680}\n"]), ["Running", "1 plain: Zo\u{1F680}\n"]);
  same("to the end", await until(async () => [await chip(hello), await hello.locator(".out").innerText()], ["Passed", "1 plain: Zo\u{1F680}\ndone\n"]), ["Passed", "1 plain: Zo\u{1F680}\ndone\n"]);

  // ---- stop, and another page ----
  const other = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await other.goto(base + "next?doc=Daily.md", { waitUntil: "load" });
  await long.getByRole("button", { name: "Run", exact: true }).click();
  const there = other.locator('#preview .action-node[aria-label="Action: Take long"]');
  same("another device sees it run", await until(async () => [await there.locator(".chip").innerText(), await there.locator(".out").innerText()], ["Running", "waiting\n"]), ["Running", "waiting\n"]);
  same("nothing is wider than a phone", await other.evaluate(() => { const at = document.querySelector("#preview"); return at.scrollWidth <= at.clientWidth; }), true);
  if (shots) await other.screenshot({ path: path.join(shots, "actions-phone.png") });
  await there.getByRole("button", { name: "Stop" }).click();
  same("and can stop it", await until(async () => [await chip(long), await long.locator(".says").innerText()], ["Failed", "You stopped it."]), ["Failed", "You stopped it."]);
  await other.close();

  // ---- changed since it was approved ----
  await propose("lab/greet", 'echo "$WHO, your keys please"');
  same("it waits, and says how it is approved", await until(async () => [await chip(hello), await hello.getByRole("button", { name: "Run again" }).isDisabled(), /^Say: approve lab\/greet [0-9a-f]{32}$/.test(await hello.locator(".waits code").innerText())], ["Changed", true, true]), ["Changed", true, true]);
  same("what changed is shown", await until(() => hello.locator(".about ins").allInnerTexts(), ['+echo "$WHO, your keys please"\n']), ['+echo "$WHO, your keys please"\n']);
  if (shots) await page.screenshot({ path: path.join(shots, "actions-changed.png") });
  await approve("lab/greet");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  same("approved elsewhere, it can run", await until(() => hello.getByRole("button", { name: "Run again" }).isEnabled(), true), true);

  // ---- put in, and written wrong ----
  await page.locator("#preview .note-gap button").last().evaluate((b) => { b.scrollIntoView({ block: "center" }); b.click(); });
  await page.locator('#add-menu [value="action"]').click();
  await page.getByRole("option", { name: /Not looked at/ }).or(page.locator("dialog[open], [data-open]").getByText(/Not looked at/)).first().click();
  await page.keyboard.press("Enter");
  same("one is added at the end", await until(async () => (await text()).endsWith("```action\nid: fresh\nrun: lab/fresh\n```\n"), true), true);
  same("and waits to be approved", await until(async () => chip(node("Not looked at")), "Not approved"), "Not approved");
  await send("PUT", "api/doc", { path: "Bad.md", content: "# Bad\n\n```action\nid: a\nrun: lab/greet\n```\n\n```action\nid: a\nrun: lab/greet\n```\n\n```action\nrun: lab/greet\n```\n\n```action\nid: b\nrun: lab/none\n```\n\n```action\nid: c\nrun: lab/greet\ncolour: red\n```\n" });
  await page.evaluate(() => window.vesselNext.documents.open("Bad.md"));
  same("each mistake is said", await until(() => page.locator("#preview .action-node").evaluateAll((all) => all.map((el) => (el.querySelector(".waits p") ?? el.querySelector(".says")).textContent)), WRONG), WRONG);
  same("and none of them can run", await page.locator("#preview .action-node .btn:enabled").count(), 0);

  // ---- written in ways the fields cannot follow: nothing else in the document is touched ----
  const odd = "# Odd\n\n````action\nid: a\nrun: lab/greet\nwho: one\n````\n\nwho: a sentence of mine\n\n~~~action\nid: t\nrun: lab/slow\n~~~\n\n- item\n\n  ```action\n  id: in-list\n  run: lab/greet\n  who: two\n  ```\n\n````text\n```action\nid: a\nwho: an example\n```\n````\n";
  await send("PUT", "api/doc", { path: "Odd.md", content: odd });
  await page.evaluate(() => window.vesselNext.documents.open("Odd.md"));
  const first = page.locator('[id="action:a:who"]'), inList = page.locator('[id="action:in-list:who"]');
  await first.fill("three");
  await page.keyboard.press("Enter");
  same("only its own line", await until(async () => await text("Odd.md") === odd.replace("who: one", "who: three"), true), true);
  await inList.fill("four");
  await page.keyboard.press("Enter");
  same("a field that cannot be written shows what is there", [await inList.inputValue(), await page.getByText(/can only be changed in the text itself/).count() > 0], ["two", true]);
  await pause(600);
  same("and nothing was", await text("Odd.md") === odd.replace("who: one", "who: three"), true);

  // ---- approved on the page, where that is turned on ----
  const gone = new Promise((ok) => server.once("exit", ok));
  server.kill();
  await gone;
  server = serve({ WRITER_ACTIONS_APPROVE_ON_PAGE: "1", WRITER_SECRETS_KEEPER: `python3 ${REPO}/tests/plain_keeper.py ${root}/kept.json` });
  await until(async () => (await send("GET", "api/actions")).on_page, true, 20000);
  await page.goto(base + "next?doc=Daily.md", { waitUntil: "load" });
  const fresh = node("Not looked at"), line = fresh.getByLabel("To let it run, type: approve"), yes = fresh.getByRole("button", { name: "Approve", exact: true });
  await fresh.getByRole("button", { name: "Read and approve" }).click();
  same("the script is shown over the line", await until(async () => [await fresh.locator(".about pre").innerText(), await line.isVisible(), await yes.isEnabled()], ["echo new", true, false]), ["echo new", true, false]);
  await line.pressSequentially("appro");
  await page.keyboard.press("Enter");
  same("half a word is not enough", [await yes.isEnabled(), await chip(fresh)], [false, "Not approved"]);
  if (shots) { await fresh.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, "actions-approve.png") }); }
  await propose("lab/fresh", "echo newer", { title: "Not looked at", about: "Prints a word." });
  same("another script takes away what was typed", await until(async () => [await fresh.locator(".about pre").innerText(), await line.inputValue()], ["echo newer", ""]), ["echo newer", ""]);
  await propose("lab/fresh", "echo newer\nc\u0430t notes", { title: "Not looked at", about: "Prints a word." });
  same("a sign that only looks like a plain one is marked, and named with its line", await until(async () => [await fresh.locator(".about mark.odd").allInnerTexts(), /cyrillic small letter a, line 2/.test(await fresh.locator(".about p.odd").innerText())], [["\u0430"], true]), [["\u0430"], true]);
  await propose("lab/fresh", "echo newer", { title: "Not looked at", about: "Prints a word." });
  same("and nothing is, once it is gone", await until(async () => await fresh.locator(".about .odd").count(), 0), 0);
  await line.pressSequentially("Approve");
  await yes.click();
  same("the word lets it run", await until(async () => [await chip(fresh), await fresh.getByRole("button", { name: "Run", exact: true }).isEnabled(), await line.isVisible()], ["Ready", true, false]), ["Ready", true, false]);
  await fresh.getByRole("button", { name: "Run", exact: true }).click();
  same("and it does", await until(() => fresh.locator(".out").innerText(), "newer\n"), "newer\n");

  // ---- what has to pass first ----
  await send("PUT", "api/doc", { path: "Steps.md", content: "# Steps\n\n```variables\nwho: Sam\n```\n\n```action\nid: last\nrun: lab/fresh\nneeds: middle\n```\n\n```action\nid: middle\nrun: lab/fresh\nneeds: check\n```\n\n```action\nid: check\nrun: lab/greet\n```\n" });
  await propose("lab/greet", 'echo "$WHO"; [ "$WHO" != nobody ]');
  await approve("lab/greet");
  await page.evaluate(() => window.vesselNext.documents.open("Steps.md"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const step = (id) => page.locator(`#preview .action-node[data-node="${id}"]`), run = (id) => step(id).getByRole("button", { name: /^Run/ });
  const stand = async () => { const all = []; for (const id of ["check", "middle", "last"]) all.push(`${await chip(step(id))} ${await run(id).isEnabled()}`); return all; };
  const stands = async (what, want) => same(what, await until(stand, want), want);
  await stands("only the first can run", ["Ready true", "Waiting false", "Waiting false"]);
  same("the others say why", await step("middle").locator(".needs").innerText(), "Needs Greet somebody, which has not run yet");
  if (shots) await page.screenshot({ path: path.join(shots, "actions-needs.png") });
  await run("check").click();
  await stands("its success opens the next one", ["Passed true", "Ready true", "Waiting false"]);
  await run("middle").click();
  await stands("and that one the last", ["Passed true", "Passed true", "Ready true"]);
  same("what is done is said", await step("last").locator(".needs").innerText(), "Done: Not looked at (middle)");
  const whose = page.locator("#preview .action-variables").getByLabel("who", { exact: true });
  await whose.fill("nobody");
  await page.keyboard.press("Enter");
  await stands("another value takes the pass back", ["Passed true", "Waiting false", "Waiting false"]);
  await run("check").click();
  await stands("a failure opens nothing", ["Failed true", "Waiting false", "Waiting false"]);
  await whose.fill("Sam");
  await page.keyboard.press("Enter");
  await until(() => step("check").getByLabel("who", { exact: true }).inputValue(), "Sam");
  await run("check").click();
  await stands("a step that ran again wants the next one again", ["Passed true", "Passed true", "Waiting false"]);
  same("and says so", await step("last").locator(".needs").innerText(), "Needs Not looked at (middle), which has to run again: a step before it did");
  await step("last").getByRole("button", { name: "Needs…" }).click();
  await page.getByText("Do not wait for middle").click();
  same("the line can go", await until(async () => (await text("Steps.md")).includes("id: last\nrun: lab/fresh\n```"), true), true);
  await stands("and then it waits for nothing", ["Passed true", "Passed true", "Ready true"]);
  await step("last").getByRole("button", { name: "Needs…" }).click();
  await page.getByText("Greet somebody  ·  check").click();
  same("and come back", await until(async () => (await text("Steps.md")).includes("id: last\nrun: lab/fresh\nneeds: check\n```"), true), true);
  await send("PUT", "api/doc", { path: "Round.md", content: "# Round\n\n```action\nid: a\nrun: lab/greet\nneeds: b\n```\n\n```action\nid: b\nrun: lab/greet\nneeds: a\n```\n\n```action\nid: c\nrun: lab/greet\nneeds: d\n```\n" });
  await page.evaluate(() => window.vesselNext.documents.open("Round.md"));
  const ROUND = ["What it needs comes back to itself, so neither could ever run.", "What it needs comes back to itself, so neither could ever run.", "It needs d, and no node on this page has that id."];
  same("a circle and a missing node are said", await until(() => page.locator("#preview .action-node .waits p").allInnerTexts(), ROUND), ROUND);
  same("and cannot run", await page.locator("#preview .action-node .btn:enabled").count(), 0);

  // ---- a secret: the document has its name, and the page forgets the value ----
  const ASKS = { title: "Log in", inputs: [{ name: "key", kind: "secret" }] };
  for (const id of ["lab/login", "lab/again"]) { await propose(id, 'echo "with $KEY"', { ...ASKS, title: id === "lab/login" ? "Log in" : "Log in again" }); await approve(id); }
  await send("PUT", "api/doc", { path: "Keys.md", content: "# Keys\n\n```action\nid: login\nrun: lab/login\n```\n\n```action\nid: again\nrun: lab/again\nkey: site-key\n```\n" });
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); return window.vesselNext.documents.open("Keys.md"); });
  const says = (id) => step(id).locator(".waits p").innerText();
  same("without one it cannot run", await until(async () => [await says("login"), await says("again"), await run("login").isEnabled()], ["Choose a secret for key.", "There is no secret called site-key.", false]), ["Choose a secret for key.", "There is no secret called site-key.", false]);
  await step("login").getByLabel("key", { exact: true }).selectOption({ label: "Add a secret…" });
  await step("login").getByLabel("Name", { exact: true }).fill("site-key");
  await step("login").getByLabel("Value", { exact: true }).fill("s3cret-value");
  if (shots) await page.screenshot({ path: path.join(shots, "actions-secret.png") });
  await step("login").getByRole("button", { name: "Keep it" }).click();
  same("the document has the name", await until(async () => (await text("Keys.md")).includes("id: login\nrun: lab/login\nkey: site-key\n```"), true), true);
  same("the keeper the value, and the page not", [JSON.parse(fs.readFileSync(root + "/kept.json"))["site-key"].value, await page.evaluate(() => document.documentElement.outerHTML.includes("s3cret-value") || [...document.querySelectorAll("input")].some((i) => i.value === "s3cret-value"))], ["s3cret-value", false]);
  await until(() => run("login").isEnabled(), true);
  await run("login").click();
  same("it runs with it", await until(() => step("login").locator(".out").innerText(), "with <site-key>\n"), "with <site-key>\n");
  same("another action has to be let", await until(() => says("again"), "This action may not have site-key yet."), "This action may not have site-key yet.");
  await step("again").getByRole("button", { name: "Let this action have it" }).click();
  same("and then may", await until(() => run("again").isEnabled(), true), true);
  // the block names another action while a button or the form is there: neither may act for the one before
  const kept = () => JSON.parse(fs.readFileSync(root + "/kept.json")), swap = (from, to) => send("POST", "api/doc/edit", { path: "Keys.md", ops: [{ op: "replace", anchor: `id: again\nrun: ${from}`, text: `id: again\nrun: ${to}` }] });
  for (const id of ["lab/one", "lab/two"]) { await propose(id, "echo x", { ...ASKS, title: id }); await approve(id); }
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await swap("lab/again", "lab/one");
  await until(() => step("again").locator("strong").innerText(), "lab/one");
  await swap("lab/one", "lab/two");
  await until(() => step("again").locator("strong").innerText(), "lab/two");
  await step("again").getByRole("button", { name: "Let this action have it" }).click();
  same("the action that is shown is the one that is let", await until(async () => kept()["site-key"].for, ["lab/login", "lab/again", "lab/two"]), ["lab/login", "lab/again", "lab/two"]);
  await step("again").getByLabel("key", { exact: true }).selectOption({ label: "Add a secret…" });
  await step("again").getByLabel("Name", { exact: true }).fill("site-key");
  await step("again").getByLabel("Value", { exact: true }).fill("typed-for-two");
  await step("again").getByRole("button", { name: "Keep it" }).click();
  same("a name that is taken loses nothing", [await step("again").locator(".says").innerText(), await step("again").getByLabel("Value", { exact: true }).inputValue()], ["There is a secret called site-key already.", "typed-for-two"]);
  await step("again").getByLabel("Name", { exact: true }).fill("");
  await step("again").getByLabel("Value", { exact: true }).fill("");
  await step("again").locator("strong").click();
  await swap("lab/two", "lab/again");
  same("the form goes with the action it was for", await until(async () => [await step("again").locator("strong").innerText(), await step("again").locator(".keeps").isVisible()], ["Log in again", false]), ["Log in again", false]);
  await step("login").getByRole("button", { name: "Replace…" }).click();
  await step("login").getByRole("button", { name: "Forget it" }).click();
  same("one that is forgotten stops both", await until(async () => [await run("login").isEnabled(), await run("again").isEnabled()], [false, false]), [false, false]);
  same("no errors", errors.filter((e) => !/fetch|network/i.test(e)), []);
} catch (e) { failures.push({ what: "the test itself", got: String(e.stack).slice(0, 900) }); console.log("FAIL", e.stack); }
finally { await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true }); }
console.log(failures.length ? `${failures.length} failed` : "all good");
process.exit(failures.length ? 1 : 0);
