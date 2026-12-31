/* Tests run against synthetic HTML only. No real Instagram content is fetched. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const script = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/reels_filter.js"), "utf8");
let passed = 0;

const css = `<style>
body{margin:0;background:#111;color:white;font:16px Arial}
main{height:720px;overflow:auto;scroll-snap-type:y mandatory}
article,[data-testid="reel-card"],.reel-card{box-sizing:border-box;position:relative;height:720px;width:100%;scroll-snap-align:start;border:1px solid #333}
video{display:block;width:100%;height:580px;background:#222}
img{display:block;width:100%;height:420px;background:#444}
img[width="32"]{width:32px;height:32px}
nav{background:#222}
.feed article{height:auto;min-height:300px;scroll-snap-align:none}
</style>`;
const shell = content => "<!doctype html><html><head>" + css + "</head><body>" + content + "</body></html>";
const reel = (id, title, marker = "", extra = "") => `<article id="${id}" data-post-id="${id}"><header><a href="/reel/${id}/">${title}</a> ${marker}</header><video></video><section data-testid="caption">${extra}</section></article>`;
const feed = (id, marker = "", caption = "") => `<article id="${id}"><header><a href="/p/${id}/">Creator</a>${marker}</header><img width="400" height="420"><p data-testid="caption">${caption}</p></article>`;

async function run() {
  const browser = await chromium.launch({
    headless:true,
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath:process.env.CHROMIUM_EXECUTABLE } : {}),
    args:["--no-sandbox"]
  });
  const page = await browser.newPage({viewport:{width:390,height:720}});
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  async function load(url, fixture, config = {}) {
    await page.unrouteAll();
    await page.route("**/*", route => {
      if (route.request().resourceType() === "document") return route.fulfill({contentType:"text/html",body:shell(fixture)});
      return route.abort();
    });
    await page.goto("https://www.instagram.com" + url);
    await page.addScriptTag({content:script});
    await page.evaluate(config => {
      window.__reelsBrowserV1.configure(config);
      window.__reelsBrowserV1.scan();
    }, config);
  }
  async function report() {return page.evaluate(() => window.__reelsBrowserV1.report());}
  async function has(id, cls) {return page.locator("#"+id).evaluate((e,c)=>e.classList.contains(c),cls);}
  async function test(name, fn) {
    await fn(); passed++; console.log("PASS  " + name);
  }
  try {
    await test("Sponsored Reel hidden and next Reel scrolled into view", async () => {
      await load("/reels/", "<main id='scroller'>" + reel("ad1","Brand","<span>Sponsored</span>") + reel("normal1","Creator")+"</main>");
      assert.equal(await has("ad1","rb-v1-reel-ad"),true);
      assert.equal(await has("normal1","rb-v1-reel-ad"),false);
      assert.equal((await report()).count,1);
      assert.equal((await report()).skipCount,1);
      await page.waitForFunction(() => document.getElementById("scroller").scrollTop > 500);
    });
    await test("Consecutive sponsored Reels are skipped together", async () => {
      await load("/reels/", "<main id='scroller'>" + reel("ad1","Brand","<span>Sponset</span>")+reel("ad2","Brand","<span>Sponsored</span>")+reel("normal1","Creator")+"</main>");
      assert.equal((await report()).count,2);
      await page.waitForFunction(() => document.getElementById("scroller").scrollTop > 1000);
    });
    await test("Normal captions mentioning sponsored content stay visible", async () => {
      await load("/reels/", "<main>" + reel("normal2","Creator","","I was sponsored by a local business") + reel("normal3","Creator","","<span>Sponsored</span>") + "</main>");
      assert.equal((await report()).count,0);
      assert.equal(await has("normal3","rb-v1-reel-ad"),false);
    });
    await test("Filter disabled initially leaves all ads visible", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span>Sponsored</span>")+reel("normal","Creator")+"</main>", {enabled:false,hideMenus:false});
      assert.equal((await report()).count,0);
      assert.equal(await has("ad1","rb-v1-reel-ad"),false);
    });
    await test("Toggle restores a hidden ad and does not double count", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span>Sponsored</span>")+reel("normal","Creator")+"</main>");
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:false}));
      assert.equal(await has("ad1","rb-v1-reel-ad"),false);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:true}));
      assert.equal(await has("ad1","rb-v1-reel-ad"),true);
      assert.equal((await report()).count,1);
    });
    await test("Sponsored feed post collapsed, organic post preserved", async () => {
      await load("/", "<div class='feed'>"+feed("ad1","<span>Sponset</span>")+feed("normal","","Sponsored")+"</div>");
      assert.equal(await has("ad1","rb-v1-feed-ad"),true);
      assert.equal(await page.locator("#ad1").evaluate(e=>getComputedStyle(e).display),"none");
      assert.equal(await has("normal","rb-v1-feed-ad"),false);
      assert.equal((await report()).count,1);
    });
    await test("Collapsed feed post without header remains hidden across scans", async () => {
      await load("/", "<div class='feed'><article id='ad1'><img width='32'><span>Sponsored</span><img width='400'><a href='/p/ad1/'>post</a></article></div>");
      for (let i=0;i<3;i++) await page.evaluate(()=>window.__reelsBrowserV1.scan());
      assert.equal(await has("ad1","rb-v1-feed-ad"),true);
      assert.equal((await report()).count,1);
    });
    await test("MutationObserver detects a newly inserted sponsored Reel", async () => {
      await load("/reels/", "<main id='scroller'>"+reel("normal","Creator")+"</main>");
      await page.locator("#scroller").evaluate((e,html)=>e.insertAdjacentHTML("beforeend",html),reel("dynamic","Brand","<span aria-label='Sponset'></span>"));
      await page.waitForFunction(()=>document.getElementById("dynamic").classList.contains("rb-v1-reel-ad"));
      assert.equal((await report()).count,1);
    });
    await test("Recycled card is restored when ad marker disappears", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span id='marker'>Sponsored</span>")+reel("normal","Creator")+"</main>");
      await page.locator("#marker").evaluate(e=>e.remove());
      await page.waitForFunction(()=>!document.getElementById("ad1").classList.contains("rb-v1-reel-ad"));
      assert.equal((await report()).count,1);
    });
    await test("Identical post ID is counted only once", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span>Sponsored</span>")+"</main>");
      await page.locator("main").evaluate((e,html)=>e.insertAdjacentHTML("beforeend",html),reel("ad1","Brand","<span>Sponsored</span>"));
      await page.evaluate(()=>window.__reelsBrowserV1.scan());
      assert.equal((await report()).count,1);
    });
    await test("Navigation hiding is reversible and does not hide content", async () => {
      await load("/", "<nav id='nav'><a href='/explore/'>Explore</a><a href='/reels/'>Reels</a></nav><nav id='other'><a href='/about/'>About</a></nav><div class='feed'>"+feed("normal")+"</div>");
      assert.equal(await has("nav","rb-v1-distraction"),true);
      assert.equal(await has("other","rb-v1-distraction"),false);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:true,hideMenus:false}));
      assert.equal(await has("nav","rb-v1-distraction"),false);
    });
    await test("Login and other non-feed pages remain untouched", async () => {
      await load("/accounts/login/", "<nav id='nav'><a href='/explore/'>Explore</a><a href='/reels/'>Reels</a></nav><form><input type='password' value='fixture-only'></form>"+feed("ad1","<span>Sponsored</span>"));
      assert.equal((await report()).count,0);
      assert.equal(await has("nav","rb-v1-distraction"),false);
      assert.equal(await page.locator("input").inputValue(),"fixture-only");
    });
    await test("SPA navigation resets the filter when leaving Reels", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span>Sponsored</span>")+reel("normal","Creator")+"</main>");
      await page.evaluate(()=>{history.pushState({}, "", "/direct/inbox/");window.__reelsBrowserV1.scan();});
      assert.equal(await has("ad1","rb-v1-reel-ad"),false);
      assert.equal((await report()).mode,"other");
    });
    await test("Lone Reel is hidden without reporting a nonexistent scroll", async () => {
      await load("/reels/", "<main>"+reel("ad1","Brand","<span>Sponsored</span>")+"</main>");
      assert.equal((await report()).count,1);
      assert.equal((await report()).skipCount,0);
    });
    await test("Unlabelled article is never guessed to be an ad", async () => {
      await load("/", "<div class='feed'>"+feed("normal","<span>Sponsored by my friends</span>","A normal post")+"</div>");
      assert.equal((await report()).count,0);
      assert.equal(await has("normal","rb-v1-feed-ad"),false);
    });
    await test("Structural fallback finds a full-height Reel outside an article", async () => {
      await load("/reels/", "<main id='scroller'><div id='ad1' class='reel-card'><video></video><div><span>Sponsored</span></div></div><div id='normal' class='reel-card'><video></video></div></main>");
      assert.equal(await has("ad1","rb-v1-reel-ad"),true);
      assert.equal(await has("normal","rb-v1-reel-ad"),false);
    });
    await test("Visible two-factor dialog on a feed route pauses filtering", async () => {
      await load("/", "<nav id='nav'><a href='/explore/'>Explore</a><a href='/reels/'>Reels</a></nav><div class='feed'>"+feed("ad1","<span>Sponsored</span>")+"</div><div role='dialog'><input autocomplete='one-time-code' value='fixture-only'></div>");
      assert.equal((await report()).authVisible,true);
      assert.equal((await report()).mode,"other");
      assert.equal((await report()).count,0);
      assert.equal(await has("ad1","rb-v1-feed-ad"),false);
      assert.equal(await has("nav","rb-v1-distraction"),false);
      assert.equal(await page.locator("input").inputValue(),"fixture-only");
    });
    await test("Opening a password dialog restores content and closing it resumes filtering", async () => {
      await load("/", "<nav id='nav'><a href='/explore/'>Explore</a><a href='/reels/'>Reels</a></nav><div class='feed'>"+feed("ad1","<span>Sponsored</span>")+"</div>");
      assert.equal(await has("ad1","rb-v1-feed-ad"),true);
      await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend","<div role='dialog' id='login'><input type='password'></div>"));
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().authVisible && !document.getElementById("ad1").classList.contains("rb-v1-feed-ad"));
      assert.equal(await has("nav","rb-v1-distraction"),false);
      await page.locator("#login").evaluate(e=>e.remove());
      await page.waitForFunction(()=>!window.__reelsBrowserV1.report().authVisible && document.getElementById("ad1").classList.contains("rb-v1-feed-ad"));
      assert.equal((await report()).count,1);
    });
    await test("Hidden password inputs do not pause ordinary Reels", async () => {
      await load("/reels/", "<input type='password' style='display:none'><main>"+reel("ad1","Brand","<span>Sponsored</span>")+reel("normal","Creator")+"</main>");
      assert.equal((await report()).authVisible,false);
      assert.equal((await report()).count,1);
      assert.equal(await has("ad1","rb-v1-reel-ad"),true);
    });
    assert.deepEqual(errors, []);
    console.log("\n" + passed + " checks passed; no browser JavaScript errors.");
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode=1; });
