const { chromium } = require("playwright");
const base = "http://localhost:3123";
const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  await page.goto(base + "/");
  const g1 = await page.textContent("#generated");
  await page.reload();
  const g2 = await page.textContent("#generated");
  check("inline 'use cache' query is cached across requests", g1 === g2, `${g1} ${g2}`);

  // Not logged in: auth middleware redirect() passes through mutation
  await page.goto(base + "/new");
  await page.fill("#title", "Anything");
  await page.click("#submit");
  await page.waitForURL("**/login", { timeout: 10000 }).catch(() => {});
  check("middleware redirect() inside mutation", page.url().endsWith("/login"), page.url());

  await page.context().addCookies([{ name: "user", value: "u1", url: base }]);
  await page.goto(base + "/new");
  const submit = async (title) => { await page.fill("#title", title); await page.click("#submit"); };

  await submit("ab");
  await page.waitForSelector("#error");
  check("validation fieldErrors via useActionState", (await page.textContent("#error")) === "Title must be at least 3 characters", await page.textContent("#error"));

  await submit("taken");
  await page.waitForFunction(() => document.querySelector("#error")?.getAttribute("data-code") === "TITLE_TAKEN", null, { timeout: 10000 }).catch(() => {});
  check("ActionError code + message reach client", (await page.getAttribute("#error", "data-code")) === "TITLE_TAKEN", await page.textContent("#error"));

  await submit("dupe");
  await page.waitForFunction(() => document.querySelector("#error")?.getAttribute("data-code") === "DUPLICATE", null, { timeout: 10000 }).catch(() => {});
  check("wrapping middleware maps handler error to ActionError", (await page.getAttribute("#error", "data-code")) === "DUPLICATE", await page.textContent("#error"));

  await submit("boom");
  await page.waitForFunction(() => document.querySelector("#error")?.getAttribute("data-code") === "INTERNAL_ERROR", null, { timeout: 10000 }).catch(() => {});
  const boomText = await page.textContent("#error");
  check("unexpected error masked", boomText === "Something went wrong" && !boomText.includes("secret"), boomText);

  await submit("My second post");
  await page.waitForURL("**/posts/2", { timeout: 10000 }).catch(() => {});
  check("handler redirect() after mutation", page.url().endsWith("/posts/2"), page.url());
  await page.waitForSelector("#title");
  check("new post page renders via validated getPost", (await page.textContent("h1#title")) === "My second post");

  await page.goto(base + "/");
  const g3 = await page.textContent("#generated");
  const list = await page.textContent("ul");
  check("updateTag('posts') invalidated inline-cached query", g3 !== g1 && list.includes("My second post"), `${g1} -> ${g3}`);

  await page.goto(base + "/me");
  await page.waitForSelector("#mine");
  check("per-user query (cookie middleware + separate cached fn)", (await page.textContent("#mine")).replace(/\s+/g, " ") === "u1: 2 posts", await page.textContent("#mine"));

  // Route streams behind <Suspense>, so the status is already 200; Next renders the not-found UI instead
  await page.goto(base + "/posts/999");
  check("notFound() from query", (await page.content()).includes("This page could not be found"));

  await browser.close();
  console.log(results.join("\n"));
})();
