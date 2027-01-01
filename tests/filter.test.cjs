/* Tests run against synthetic HTML only. No real Instagram content is fetched. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const script = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/reels_filter.js"), "utf8");
let passed = 0;
const failures = [];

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
const shell = content => "<!doctype html><html><head><meta charset='utf-8'>" + css + "</head><body>" + content + "</body></html>";
const reel = (id, title, marker = "", extra = "") => `<article id="${id}" data-post-id="${id}"><header><a href="/reel/${id}/">${title}</a> ${marker}</header><video></video><section data-testid="caption">${extra}</section></article>`;
const feed = (id, marker = "", caption = "") => `<article id="${id}"><header><a href="/p/${id}/">Creator</a>${marker}</header><img width="400" height="420"><p data-testid="caption">${caption}</p></article>`;

async function run() {
  const browser = await chromium.launch({
    headless:true,
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath:process.env.CHROMIUM_EXECUTABLE } : {}),
    args:["--no-sandbox"]
  });
  const page = await browser.newPage({viewport:{width:390,height:720}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  async function load(url, fixture, config = {}) {
    await page.unrouteAll();
    await page.route("**/*", route => {
      if (route.request().resourceType() === "document") return route.fulfill({contentType:"text/html; charset=utf-8",body:shell(fixture)});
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
    console.log("TEST  " + name);
    try { await fn(); passed++; console.log("PASS  " + name); }
    catch (err) { failures.push(name); console.error("FAIL  " + name, err); }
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
    await test("KI-filter is opt-in by default and independent of ad filter", async () => {
      const fixture = "<main>" + reel("ai1","Creator","<span>AI info</span>") +
        reel("ad1","Brand","<span>Sponsored</span>") + reel("normal","Creator") + "</main>";
      await load("/reels/", fixture);
      assert.equal((await report()).aiCount,0);
      assert.equal(await has("ai1","rb-v1-reel-ai"),false);
      assert.equal(await has("ad1","rb-v1-reel-ad"),true);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:false,aiEnabled:true}));
      assert.equal(await has("ai1","rb-v1-reel-ai"),true);
      assert.equal(await has("ad1","rb-v1-reel-ad"),false);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===1);
      assert.equal((await report()).count,1);
    });
    await test("AI-labelled Reels are skipped to the next organic Reel", async () => {
      await load("/reels/", "<main id='scroller'>" +
        reel("ai1","Creator","<span>Laget med KI</span>") +
        reel("ai2","Creator","<button aria-label='AI info'></button>") +
        reel("normal","Creator") + "</main>", {enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>1000);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===2);
      assert.equal((await report()).count,0);
      assert.equal((await report()).skipCount,2);
    });
    await test("KI-labelled feed posts hidden and restored by the separate toggle", async () => {
      await load("/", "<div class='feed'>" + feed("ai1","<button><span>KI-informasjon</span></button>") +
        feed("normal","","AI info") + feed("unlabelled","<span>AI art creator</span>") + "</div>",
        {enabled:false,aiEnabled:true});
      assert.equal(await has("ai1","rb-v1-feed-ai"),true);
      assert.equal(await has("normal","rb-v1-feed-ai"),false);
      assert.equal(await has("unlabelled","rb-v1-feed-ai"),false);
      assert.equal((await report()).aiCount,1);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:false}));
      assert.equal(await has("ai1","rb-v1-feed-ai"),false);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:true}));
      assert.equal(await has("ai1","rb-v1-feed-ai"),true);
      assert.equal((await report()).aiCount,1);
    });
    await test("Dual-labelled posts remain hidden until both filters are off", async () => {
      await load("/", "<div class='feed'>" + feed("both","<span>Sponsored</span><button>Made with AI</button>") +
        "</div>", {enabled:true,aiEnabled:true});
      assert.equal((await report()).hidden,1);
      assert.equal((await report()).count,1);
      assert.equal((await report()).aiCount,1);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:false}));
      assert.equal(await has("both","rb-v1-feed-ad"),false);
      assert.equal(await has("both","rb-v1-feed-ai"),true);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:false}));
      assert.equal(await page.locator("#both").evaluate(e=>getComputedStyle(e).display),"block");
      await page.evaluate(()=>window.__reelsBrowserV1.configure({enabled:true}));
      assert.equal(await has("both","rb-v1-feed-ad"),true);
      assert.equal((await report()).count,1);
    });
    await test("AI discussion in a Reel caption is not classified as a disclosure", async () => {
      await load("/reels/", "<main>" + reel("caption","Creator","","<span>AI info</span>") +
        reel("discussion","Creator","<span>AI info about today's news</span>") +
        "<article id='plain'><video></video><p><span>AI info</span></p></article></main>",
        {enabled:false,aiEnabled:true});
      assert.equal((await report()).aiCount,0);
    });
    await test("Dynamic KI label and auth overlay restore/resume safely", async () => {
      await load("/", "<div class='feed'>" + feed("ai1","<button id='label'></button>") + "</div>", {aiEnabled:true});
      await page.locator("#label").evaluate(e=>e.setAttribute("aria-label","AI info"));
      await page.waitForFunction(()=>document.getElementById("ai1").classList.contains("rb-v1-feed-ai"));
      await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend","<div role='dialog' id='challenge'><input autocomplete='one-time-code'></div>"));
      await page.waitForFunction(()=>!document.getElementById("ai1").classList.contains("rb-v1-feed-ai"));
      await page.locator("#challenge").evaluate(e=>e.remove());
      await page.waitForFunction(()=>document.getElementById("ai1").classList.contains("rb-v1-feed-ai"));
      await page.locator("#label").evaluate(e=>e.removeAttribute("aria-label"));
      await page.waitForFunction(()=>!document.getElementById("ai1").classList.contains("rb-v1-feed-ai"));
      assert.equal((await report()).aiCount,1);
    });
    await test("Norwegian KI-innhold disclosure under account name after video is skipped", async () => {
      const card = "<article id='ki1' data-post-id='ki1'><video></video>" +
        "<div><a href='/creator/'>Creator</a><div id='badge'>KI-innhold</div></div></article>";
      await load("/reels/", "<main id='scroller'>" + card + reel("normal","Creator") + "</main>", {enabled:false,aiEnabled:true});
      assert.equal(await has("ki1","rb-v1-reel-ai"),true);
      assert.equal(await has("normal","rb-v1-reel-ai"),false);
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>500);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===1);
      assert.equal((await report()).skipCount,1);
      assert.equal((await report()).aiHidden,0);
      assert.equal(await page.locator("#ki1").evaluate(e=>getComputedStyle(e).visibility),"visible");
    });
    await test("KI-innhold in a split localized badge and accessibility suffix is recognized", async () => {
      await load("/", "<div class='feed'>" +
        feed("split","<div><span>KI</span><span>–innhold</span></div>") +
        feed("label","<button aria-label='KI-innhold. Finn ut mer'></button>") +
        feed("normal","","KI-innhold") + "</div>", {enabled:false,aiEnabled:true});
      assert.equal(await page.locator("#split header div").textContent(),"KI–innhold");
      assert.equal(await has("split","rb-v1-feed-ai"),true);
      assert.equal(await has("label","rb-v1-feed-ai"),true);
      assert.equal(await has("normal","rb-v1-feed-ai"),false);
      assert.equal((await report()).aiCount,2);
      assert.equal((await report()).aiHidden,2);
    });
    await test("KI-innhold feed label beneath media stays filtered across scans", async () => {
      const card = "<article id='ai1'><img width='400'><div><a href='/creator/'>Creator</a>" +
        "<span>KI-innhold</span></div></article>";
      await load("/", "<div class='feed'>" + card + feed("normal") + "</div>", {enabled:false,aiEnabled:true});
      for (let i=0;i<4;i++) await page.evaluate(()=>window.__reelsBrowserV1.scan());
      assert.equal(await has("ai1","rb-v1-feed-ai"),true);
      assert.equal(await has("normal","rb-v1-feed-ai"),false);
      assert.equal((await report()).aiCount,1);
    });
    await test("KI-innhold in a div-based mobile feed card with distinct permalink", async () => {
      const card = "<div id='ki1'><img width='400'><div><a href='/p/ki1/'>Creator</a>" +
        "<span>KI-innhold</span></div></div>";
      await load("/", "<main>"+card+"<div id='normal'><img width='400'><a href='/p/normal/'>Creator</a></div></main>",
        {enabled:false,aiEnabled:true});
      for (let i=0;i<4;i++) await page.evaluate(()=>window.__reelsBrowserV1.scan());
      assert.equal(await has("ki1","rb-v1-feed-ai"),true);
      assert.equal(await has("normal","rb-v1-feed-ai"),false);
      assert.equal((await report()).aiCount,1);
    });
    await test("KI overlay next to one visible Reel maps to that Reel", async () => {
      await load("/reels/", "<main id='scroller' style='position:relative'>" +
        reel("ai1","Creator") + reel("normal","Creator") +
        "<div style='position:absolute;top:650px;left:10px'>KI-innhold</div></main>",
        {enabled:false,aiEnabled:true});
      assert.equal(await has("normal","rb-v1-reel-ai"),false);
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>500);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===1);
    });
    await test("Diagnostic counts unattached label without hiding unrelated content", async () => {
      await load("/", "<div>KI-innhold</div><div class='feed'>" + feed("normal") + "</div>", {enabled:false,aiEnabled:true});
      const stats=await report();
      assert(stats.aiCandidates>=1);
      assert(stats.aiUnresolved>=1);
      assert.equal(stats.aiHidden,0);
      assert.equal(await has("normal","rb-v1-feed-ai"),false);
    });
    const viewportCard = (id, marked) => "<div id='"+id+"' style='height:720px;position:relative;background:#444;scroll-snap-align:start'>" +
      "<div style='position:absolute;bottom:56px;left:30px'>Creator</div>" +
      (marked ? "<span class='detected-badge' style='position:absolute;bottom:32px;left:30px'>KI-innhold</span>" : "") +
      "</div>";
    await test("Visible unmapped KI labels skip next Reel and precheck consecutive loaded labels", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("ki1",true)+viewportCard("ki2",true)+viewportCard("normal",false)+"</main>",
        {enabled:false,aiEnabled:true});
      console.log("Precheck initial:", JSON.stringify(await report()), "scroll",await page.locator("#scroller").evaluate(e=>e.scrollTop));
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>1250, null, {timeout:12000});
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiFallbackSuccess===2, null, {timeout:12000});
      const stats=await report();
      assert.equal(stats.aiMapped,0);
      assert.equal(stats.aiCount,2);
      assert.equal(stats.aiFallbackAttempts,1);
      assert(stats.aiNextKnown>=1);
      assert.equal(await has("normal","rb-v1-reel-ai"),false);
    });
    await test("Off-screen preloaded KI labels do not skip an ordinary current Reel", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+viewportCard("ki1",true)+viewportCard("ki2",true)+"</main>",
        {enabled:false,aiEnabled:true});
      const stats=await report();
      assert(stats.aiUnresolved>=2);
      assert.equal(stats.aiVisible,0);
      assert.equal(stats.aiFallbackAttempts,0);
      assert.equal(stats.aiSwipeRequest,0);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),0);
    });
    await test("Unmapped KI badge with no scrollable card issues one native swipe request", async () => {
      await load("/reels/", "<main style='overflow:hidden;position:relative;height:720px'><span id='chip' style='position:absolute;left:30px;bottom:36px'>KI-innhold</span></main>",
        {enabled:false,aiEnabled:true});
      const stats=await report();
      assert.equal(stats.aiMapped,0);
      assert(stats.aiVisible>=1);
      assert(stats.aiSwipeRequest>0);
      assert.equal(stats.aiCount,0);
      assert.equal(await page.evaluate(token=>window.__reelsBrowserV1.claimAiSwipe(token),stats.aiSwipeRequest),true);
      assert.equal(await page.evaluate(token=>window.__reelsBrowserV1.claimAiSwipe(token),stats.aiSwipeRequest),false);
      assert.equal((await report()).aiCount,0);
      await page.locator("#chip").evaluate(e=>e.remove());
      await page.evaluate(()=>window.__reelsBrowserV1.scan());
      assert.equal((await report()).aiFallbackSuccess,1);
      assert.equal((await report()).aiCount,1);
    });
    await test("An occluded preloaded KI badge cannot request a swipe", async () => {
      await load("/reels/", "<main style='position:relative;overflow:hidden'>"+
        "<span style='position:absolute;left:30px;bottom:36px;z-index:1'>KI-innhold</span>"+
        "<div style='position:absolute;inset:0;background:#444;z-index:2'>Ordinary Reel</div></main>",
        {enabled:false,aiEnabled:true});
      const stats=await report();
      assert(stats.aiUnresolved>=1);
      assert.equal(stats.aiVisible,0);
      assert.equal(stats.aiSwipeRequest,0);
      assert.equal(stats.aiFallbackAttempts,0);
    });
    await test("Claim revalidates KI filter and visible marker before swipe", async () => {
      await load("/reels/", "<main style='position:relative;overflow:hidden'><span id='chip' style='position:absolute;left:30px;bottom:36px'>KI-innhold</span></main>", {enabled:false,aiEnabled:true});
      const token=(await report()).aiSwipeRequest;
      assert(token>0);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:false}));
      assert.equal(await page.evaluate(t=>window.__reelsBrowserV1.claimAiSwipe(t),token),false);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:true}));
      const next=(await report()).aiSwipeRequest;
      assert(next>0);
      await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend","<div role='dialog'><input type='password'></div>"));
      assert.equal(await page.evaluate(t=>window.__reelsBrowserV1.claimAiSwipe(t),next),false);
      assert.equal((await report()).aiCount,0);
    });
    await test("Reserve mechanism stops after one unsuccessful native swipe when no scroller exists", async () => {
      await load("/reels/", "<main style='position:relative;overflow:hidden'><span style='position:absolute;left:30px;bottom:36px'>KI-innhold</span></main>",
        {enabled:false,aiEnabled:true});
      const stats=await page.evaluate(()=>{
        const api=window.__reelsBrowserV1;
        let clock=Date.now();
        Date.now=()=>clock;
        api.scan();
        const token=api.report().aiSwipeRequest;
        if(!token||!api.claimAiSwipe(token)) throw Error("missing swipe request");
        clock+=1600;
        api.scan(); return api.report();
      });
      assert.equal(stats.aiFallbackAttempts,1);
      assert.equal(stats.aiFallbackSuccess,0);
      assert.equal(stats.aiCount,0);
      assert.equal(stats.aiSwipeRequest,0);
    });
    await test("Ordinary Reels remain visible and manually scrollable after a KI skip", async () => {
      const card = "<article id='ki1' data-post-id='ki1'><video></video><div><a href='/creator/'>Creator</a><span>KI-innhold</span></div></article>";
      await load("/reels/", "<main id='scroller'>"+card+reel("normal1","Creator")+reel("normal2","Creator")+"</main>", {enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>500);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===1);
      const normal = await page.locator("#normal1").evaluate(e=>({visible:getComputedStyle(e).visibility, pointer:getComputedStyle(e).pointerEvents}));
      assert.equal(normal.visible,"visible");
      assert.equal(normal.pointer,"auto");
      await page.evaluate(()=>document.getElementById("scroller").scrollBy({top:720,behavior:"auto"}));
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop>1250);
      await page.evaluate(()=>window.__reelsBrowserV1.scan());
      const stats=await report();
      assert.equal(stats.aiSwipeRequest,0);
      assert.equal(stats.aiCount,1);
      assert.equal(await has("normal2","rb-v1-reel-ai"),false);
    });
    await test("Many irrelevant nodes and preloaded badges never trigger a skip on an ordinary Reel", async () => {
      const irrelevant = "<span>some ordinary text</span>".repeat(3000);
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+
        viewportCard("ki1",true)+"<div>"+irrelevant+"</div></main>", {enabled:false,aiEnabled:true});
      const stats=await report();
      assert(stats.aiCandidates>=1);
      assert.equal(stats.aiVisible,0);
      assert.equal(stats.aiSwipeRequest,0);
      assert.equal(stats.aiFallbackAttempts,0);
      assert(Number.isFinite(stats.scanMs));
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),0);
    });
    await test("KI skip aligns the next whole card rather than the WebView height", async () => {
      const card = (id, marked) => "<div id='"+id+"' style='height:620px;position:relative;scroll-snap-align:start;background:#444'>" +
        (marked ? "<span style='position:absolute;bottom:32px;left:30px'>KI-innhold</span>" : "") + "</div>";
      await load("/reels/", "<main id='scroller' style='height:620px'>"+card("ki1",true)+card("normal",false)+card("last",false)+"</main><nav style='height:100px'>Menu</nav>", {enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-620)<3);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiFallbackSuccess===1);
      const offset=await page.evaluate(()=>document.getElementById("normal").getBoundingClientRect().top-document.getElementById("scroller").getBoundingClientRect().top);
      assert(Math.abs(offset)<3);
      assert.equal((await report()).aiSwipeRequest,0);
    });
    const simulateGesture = async (scrollTop, startX=190, startY=580, endX=185, endY=150, hold=0) => {
      await page.evaluate(({startX,startY,scrollTop})=>{
        const el=document.getElementById("scroller");
        const t=new Touch({identifier:1,target:el,clientX:startX,clientY:startY});
        el.dispatchEvent(new TouchEvent("touchstart",{bubbles:true,touches:[t],changedTouches:[t]}));
        el.scrollTo({top:scrollTop,behavior:"instant"});
      },{startX,startY,scrollTop});
      if(hold) await page.waitForTimeout(hold);
      await page.evaluate(({endX,endY})=>{
        const el=document.getElementById("scroller");
        const t=new Touch({identifier:1,target:el,clientX:endX,clientY:endY});
        el.dispatchEvent(new TouchEvent("touchend",{bubbles:true,touches:[],changedTouches:[t]}));
      },{endX,endY});
    };
    await test("Rolling buffer checks the next six real slots without masking the current ordinary Reel", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+
        Array.from({length:5},(_,i)=>viewportCard("ki"+i,true)).join("")+
        viewportCard("normal2",false)+viewportCard("normal3",false)+"</main>",{enabled:false,aiEnabled:true,advanceAllowed:false});
      const stats=await report();
      assert.equal(stats.aiBuffered,6);
      assert.equal(stats.aiBufferedMarked,5);
      assert.equal(stats.aiNextReady,6);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),0);
      assert.equal(await page.locator("#ki0").evaluate(e=>getComputedStyle(e).scrollSnapAlign),"start");
      assert.equal(await page.locator("#ki0").evaluate(e=>getComputedStyle(e).visibility),"visible");
      assert.equal(await page.locator("#rb-v1-ai-curtain").count(),0);
      assert.equal(await page.locator(".rb-v1-ai-preview,.rb-v1-ai-preview-media").count(),0);
    });
    await test("Six consecutive marked slots are passed by one instant aligned jump, even on a smooth scroller", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-behavior:smooth'>"+
        Array.from({length:6},(_,i)=>viewportCard("ki"+i,true)).join("")+viewportCard("normal",false)+viewportCard("last",false)+"</main>",
        {enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-4320)<3,null,{timeout:1100});
      const stats=await report();
      assert.equal(stats.aiCount,6);
      assert.equal(stats.aiFallbackAttempts,1);
      assert.equal(stats.aiFallbackSuccess,6);
      const top=await page.locator("#normal").evaluate(e=>e.getBoundingClientRect().top);
      assert(Math.abs(top)<3);
      assert.equal(await page.locator("#rb-v1-ai-curtain").count(),0);
    });
    await test("An upward gesture towards a prepared KI run lands at the first non-marked slot", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+
        Array.from({length:5},(_,i)=>viewportCard("ki"+i,true)).join("")+
        viewportCard("ready",false)+viewportCard("after",false)+"</main>",{enabled:false,aiEnabled:true});
      assert.equal((await report()).aiNextReady,6);
      await simulateGesture(720);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-4320)<3,null,{timeout:1000});
      const stats=await report();
      assert.equal(stats.aiEarlyHops,1);
      assert.equal(stats.aiCount,5);
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiBuffered===1);
      assert.equal((await report()).aiNextReady,1);
    });
    await test("Buffer extends past six marked slots to find a loaded non-marked destination", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+
        Array.from({length:9},(_,i)=>viewportCard("ki"+i,true)).join("")+
        viewportCard("ready",false)+viewportCard("after",false)+"</main>",{enabled:false,aiEnabled:true});
      assert.equal((await report()).aiBuffered,10);
      assert.equal((await report()).aiBufferedMarked,9);
      assert.equal((await report()).aiNextReady,10);
      await simulateGesture(720);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-7200)<3,null,{timeout:1300});
      assert.equal((await report()).aiCount,9);
      assert.equal((await report()).aiEarlyHops,1);
    });
    await test("Contiguous full-height plain slots without CSS snap use real card geometry", async () => {
      const plain=(id,marked)=>viewportCard(id,marked).replace("scroll-snap-align:start","scroll-snap-align:none").replace("height:720px","height:620px");
      await load("/reels/", "<main id='scroller' style='height:620px;scroll-snap-type:none'>"+
        plain("ki1",true)+plain("ki2",true)+plain("ready",false)+plain("after",false)+"</main>",
        {enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-1240)<3,null,{timeout:1100});
      assert.equal((await report()).aiCount,2);
      assert.equal(await page.locator("#ready").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
    });
    await test("Group navigation never crosses an intervening unmarked slot", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("ki1",true)+viewportCard("ki2",true)+
        viewportCard("ordinary",false)+viewportCard("laterki",true)+viewportCard("last",false)+"</main>",{enabled:false,aiEnabled:true});
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-1440)<3);
      await page.waitForTimeout(700);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),1440);
      assert.equal((await report()).aiCount,2);
    });
    await test("A recycled future badge is revalidated before a gesture can skip its card", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+viewportCard("ki1",true)+viewportCard("last",false)+"</main>",
        {enabled:false,aiEnabled:true});
      assert.equal((await report()).aiNextReady,2);
      await page.locator("#ki1 .detected-badge").evaluate(e=>e.textContent="Vanlig");
      await simulateGesture(720);
      await page.waitForTimeout(750);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),720);
      assert.equal((await report()).aiCount,0);
      assert.equal((await report()).aiEarlyHops,0);
    });
    await test("User touch is not interrupted by a buffered skip before release", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+viewportCard("ki1",true)+viewportCard("last",false)+"</main>",{enabled:false,aiEnabled:true});
      await page.evaluate(()=>{
        const el=document.getElementById("scroller");
        const t=new Touch({identifier:1,target:el,clientX:190,clientY:550});
        el.dispatchEvent(new TouchEvent("touchstart",{bubbles:true,touches:[t],changedTouches:[t]}));
        el.scrollTo({top:720,behavior:"instant"});
      });
      await page.waitForTimeout(450);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),720);
      assert.equal((await report()).aiCount,0);
      await page.evaluate(()=>{
        const el=document.getElementById("scroller");
        el.dispatchEvent(new TouchEvent("touchend",{bubbles:true,touches:[],changedTouches:[]}));
      });
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-1440)<3,null,{timeout:1500});
      assert.equal((await report()).aiCount,1);
    });
    await test("A newly revealed KI badge is handled by the bounded idle mutation pass", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",true).replace("KI-innhold","Vanlig")+viewportCard("last",false)+"</main>",
        {enabled:false,aiEnabled:true});
      await page.locator("#normal .detected-badge").evaluate(e=>e.textContent="KI-innhold");
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1000});
      assert.equal((await report()).aiCount,1);
    });
    await test("Buffer clears and cannot jump during authentication or when KI filter is disabled", async () => {
      await load("/reels/", "<main id='scroller'>"+viewportCard("normal",false)+viewportCard("ki1",true)+viewportCard("last",false)+"</main>",{enabled:false,aiEnabled:true});
      assert.equal((await report()).aiBuffered,2);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:false}));
      assert.equal((await report()).aiBuffered,0);
      await page.evaluate(()=>window.__reelsBrowserV1.configure({aiEnabled:true}));
      assert.equal((await report()).aiBuffered,2);
      await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend","<div role='dialog' style='position:fixed;inset:0'><input type='password'></div>"));
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiBuffered===0,null,{timeout:1000});
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),0);
      assert.equal((await report()).aiCount,0);
    });
    // Positioning must work without either content filter.
    const plainSlot=(id,marked=false,height="720px")=>viewportCard(id,marked)
      .replace("scroll-snap-align:start","scroll-snap-align:none").replace("height:720px","height:"+height);
    await test("Ordinary split view settles on one whole card with both filters disabled", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("first")+plainSlot("second")+plainSlot("third")+"</main>",
        {enabled:false,aiEnabled:false,fullscreen:false});
      await page.waitForTimeout(180);
      await simulateGesture(410);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1300});
      assert.equal((await report()).positionCorrections,1);
      assert.equal(await page.locator("#second").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
      // A reverse swipe can correct to the preceding card as well.
      await simulateGesture(290,190,150,190,580);
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop<3,null,{timeout:1300});
      assert.equal((await report()).positionCorrections,2);
      assert.equal((await report()).aiCount,0);
    });
    await test("Exactly half-visible cards follow the direction of the user's previous aligned position", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("first")+plainSlot("second")+plainSlot("third")+"</main>",{enabled:false,aiEnabled:false});
      await page.waitForTimeout(220);
      await simulateGesture(360);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1300});
      await page.waitForTimeout(200);
      await simulateGesture(360,190,150,190,580);
      await page.waitForFunction(()=>document.getElementById("scroller").scrollTop<3,null,{timeout:1300});
    });
    await test("A Reel already aligned after a swipe is never moved again", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("first")+plainSlot("second")+plainSlot("third")+"</main>",{enabled:false,aiEnabled:false});
      await simulateGesture(720);
      await page.waitForTimeout(700);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),720);
      assert.equal((await report()).positionCorrections,0);
    });
    await test("Site navigation consumes viewport space but half-card correction uses the actual 620px scrollport", async () => {
      await load("/reels/", "<main id='scroller' style='height:620px;scroll-snap-type:none'>"+
        plainSlot("first",false,"620px")+plainSlot("second",false,"620px")+plainSlot("third",false,"620px")+
        "</main><nav style='height:100px'>Menu</nav>",{enabled:false,aiEnabled:false,fullscreen:false});
      await page.waitForTimeout(180);
      await simulateGesture(345);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-620)<3,null,{timeout:1300});
      assert.equal(await page.locator("#second").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
    });
    await test("A user holding a partially visible pair is not repositioned until release", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("first")+plainSlot("second")+plainSlot("third")+"</main>",{enabled:false,aiEnabled:false});
      await page.evaluate(()=>{
        const el=document.getElementById("scroller"),t=new Touch({identifier:1,target:el,clientX:190,clientY:550});
        el.dispatchEvent(new TouchEvent("touchstart",{bubbles:true,touches:[t],changedTouches:[t]}));
        el.scrollTo({top:410,behavior:"instant"});
      });
      await page.waitForTimeout(450);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),410);
      assert.equal((await report()).positionCorrections,0);
      await page.evaluate(()=>document.getElementById("scroller").dispatchEvent(new TouchEvent("touchend",{bubbles:true,touches:[],changedTouches:[]})));
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1300});
    });
    await test("Entering and leaving fullscreen restores the same Reel after viewport height changes", async () => {
      await page.setViewportSize({width:390,height:620});
      try {
        await load("/reels/", "<main id='scroller' style='height:100vh;scroll-snap-type:none;overflow-anchor:none'>"+
          ["a","b","c","d","e"].map(id=>plainSlot(id,false,"100vh")).join("")+"</main>",
          {enabled:false,aiEnabled:false,fullscreen:false,viewportRevision:0});
        await page.evaluate(()=>document.getElementById("scroller").scrollTo({top:1240,behavior:"instant"}));
        await page.waitForTimeout(350);
        assert.equal(await page.locator("#c").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
        await page.evaluate(()=>window.__reelsBrowserV1.prepareViewportChange());
        await page.setViewportSize({width:390,height:900});
        await page.evaluate(()=>window.__reelsBrowserV1.configure({fullscreen:true,viewportRevision:1}));
        await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-1800)<4,null,{timeout:1800});
        assert.equal(await page.locator("#c").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
        await page.waitForTimeout(300);
        await page.evaluate(()=>window.__reelsBrowserV1.prepareViewportChange());
        await page.setViewportSize({width:390,height:620});
        await page.evaluate(()=>window.__reelsBrowserV1.configure({fullscreen:false,viewportRevision:2}));
        await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-1240)<4,null,{timeout:1800});
        assert.equal(await page.locator("#c").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
      } finally { await page.setViewportSize({width:390,height:720}); }
    });
    await test("A buffered KI jump that lands short is corrected once to the intended whole card", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("ki1",true)+plainSlot("ready")+plainSlot("last")+"</main>",
        {enabled:false,aiEnabled:true,advanceAllowed:false});
      await page.evaluate(()=>{
        const el=document.getElementById("scroller"), real=el.scrollTo.bind(el); let calls=0;
        el.scrollTo=options=>{ calls++; return real({...options,top:calls===1?options.top-240:options.top}); };
        window.__reelsBrowserV1.configure({advanceAllowed:true});
      });
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1800});
      await page.waitForFunction(()=>window.__reelsBrowserV1.report().aiCount===1);
      assert.equal((await report()).positionCorrections,1);
      assert.equal(await page.locator("#ready").evaluate(e=>Math.round(e.getBoundingClientRect().top)),0);
    });
    await test("If Instagram refuses a correction, the app stops trying instead of locking navigation", async () => {
      await load("/reels/", "<main id='scroller' style='scroll-snap-type:none'>"+
        plainSlot("first")+plainSlot("second")+plainSlot("third")+"</main>",{enabled:false,aiEnabled:false});
      await page.evaluate(()=>{
        const el=document.getElementById("scroller");
        el.scrollTop=410;
        window.positionAttempts=0;
        el.scrollTo=()=>{ window.positionAttempts++; };
      });
      await page.waitForTimeout(1800);
      const attempts=await page.evaluate(()=>window.positionAttempts);
      assert(attempts>=1 && attempts<=2, "Unexpected number of correction attempts: "+attempts);
      assert.equal(await page.locator("#scroller").evaluate(e=>e.scrollTop),410);
      await page.waitForTimeout(1100);
      assert.equal(await page.evaluate(()=>window.positionAttempts),attempts);
      await page.evaluate(()=>delete document.getElementById("scroller").scrollTo);
      await simulateGesture(430);
      await page.waitForFunction(()=>Math.abs(document.getElementById("scroller").scrollTop-720)<3,null,{timeout:1300});
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, [], "Browser filter test failures");
    console.log("\n" + passed + " checks passed; no browser JavaScript errors.");
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode=1; });
