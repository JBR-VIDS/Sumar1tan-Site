// Sumar1tan analytics. Stores a random browser ID; never names, emails or search text.
// Any other page can use it too: load sumar1tan-config.js, then this file with a data-auto attribute.
(function () {
  var url = window.SUMAR1TAN_SUPABASE_URL, key = window.SUMAR1TAN_SUPABASE_ANON_KEY;
  var auto = !!(document.currentScript && document.currentScript.hasAttribute("data-auto"));
  var VISIT_GAP = 30 * 60 * 1000, IDLE = 60 * 1000;
  var memory = {}, ua = navigator.userAgent;
  function get(store, k) { try { return window[store].getItem(k); } catch (e) { return memory[k] || null; } }
  function set(store, k, v) { memory[k] = v; try { window[store].setItem(k, v); } catch (e) {} }
  function newId() { return Date.now().toString(36) + (Math.random().toString(36) + "0000000000").slice(2, 12); }
  var off = !url || !key || navigator.webdriver || /bot|crawl|spider|headless|lighthouse/i.test(ua);
  function ignored() { return off || get("localStorage", "s1t_ignore") === "1"; }

  /* ---------- where they came from ---------- */
  var NAMES = [[/(^|\.)instagram\.com$/, "Instagram"], [/(^|\.)(facebook|fb)\.com$/, "Facebook"], [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)snapchat\.com$/, "Snapchat"],
    [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"], [/(^|\.)reddit\.com$/, "Reddit"], [/(^|\.)(linkedin\.com|lnkd\.in)$/, "LinkedIn"], [/^(t\.co|x\.com|twitter\.com)$/, "X"],
    [/(^|\.)(discord\.com|discordapp\.com)$/, "Discord"], [/(^|\.)whatsapp\.com$/, "WhatsApp"], [/(^|\.)threads\.(net|com)$/, "Threads"], [/(^|\.)pinterest\./, "Pinterest"],
    [/^mail\.google\.com$/, "Gmail"], [/^classroom\.google\.com$/, "Google Classroom"], [/^docs\.google\.com$/, "Google Docs"], [/^gemini\.google\.com$/, "Gemini"],
    [/(^|\.)outlook\./, "Outlook"], [/(^|\.)google\./, "Google"], [/^copilot\.microsoft\.com$/, "Copilot"], [/(^|\.)bing\.com$/, "Bing"], [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
    [/(^|\.)yahoo\./, "Yahoo"], [/(^|\.)ecosia\.org$/, "Ecosia"], [/^search\.brave\.com$/, "Brave Search"], [/(^|\.)(chatgpt|openai)\.com$/, "ChatGPT"], [/(^|\.)claude\.ai$/, "Claude"],
    [/(^|\.)perplexity\.ai$/, "Perplexity"], [/(^|\.)github\.com$/, "GitHub"]];
  function nameOf(host) { for (var i = 0; i < NAMES.length; i++) if (NAMES[i][0].test(host)) return NAMES[i][1]; return host; }
  function tidy(t) {
    var known = { ig: "Instagram", instagram: "Instagram", fb: "Facebook", facebook: "Facebook", tiktok: "TikTok", snapchat: "Snapchat", youtube: "YouTube", google: "Google", gmail: "Gmail", discord: "Discord", reddit: "Reddit", x: "X", twitter: "X", whatsapp: "WhatsApp", linkedin: "LinkedIn" };
    return known[t.toLowerCase()] || t;
  }
  var arrival = (function () {
    var q = new URLSearchParams(location.search), a = { src: "", med: q.get("utm_medium") || "", cam: q.get("utm_campaign") || "", ref: "" }, tag = q.get("utm_source") || q.get("ref");
    try { var host = new URL(document.referrer).hostname.replace(/^www\./, ""); if (host !== location.hostname.replace(/^www\./, "")) { a.ref = host; a.src = nameOf(host); } } catch (e) {}
    if (tag) a.src = tag === "share" ? "Shared link" : tidy(tag);
    if (tag || a.med || a.cam) {
      // Drop the tags from the address bar so bookmarks and reloads aren't counted as new arrivals.
      ["ref", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"].forEach(function (k) { q.delete(k); });
      try { history.replaceState(history.state, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); } catch (e) {}
    }
    return a;
  })();

  /* ---------- what they're using ---------- */
  function has(re) { return re.test(ua); }
  var ipad = has(/iPad/) || (has(/Macintosh/) && navigator.maxTouchPoints > 1);
  var env = {
    site: location.host + (location.host.slice(-10) === ".github.io" ? "/" + location.pathname.split("/")[1] : ""),
    dev: ipad || has(/Tablet|PlayBook|Silk/) || (has(/Android/) && !has(/Mobile/)) ? "Tablet" : has(/Mobi|iPhone|Android/) ? "Phone" : "Computer",
    br: has(/Instagram/) ? "Instagram in-app" : has(/FBAN|FBAV/) ? "Facebook in-app" : has(/musical_ly|TikTok|BytedanceWebview/i) ? "TikTok in-app" : has(/Snapchat/) ? "Snapchat in-app" : has(/Edg/) ? "Edge" : has(/OPR|Opera/) ? "Opera" :
      has(/SamsungBrowser/) ? "Samsung Internet" : has(/Firefox|FxiOS/) ? "Firefox" : has(/Chrome|CriOS/) ? "Chrome" : has(/Safari/) ? "Safari" : "Other",
    os: ipad ? "iPadOS" : has(/iPhone|iPod/) ? "iOS" : has(/Android/) ? "Android" : has(/CrOS/) ? "ChromeOS" : has(/Windows/) ? "Windows" : has(/Mac OS X/) ? "macOS" : has(/Linux/) ? "Linux" : "Other",
    scr: innerWidth < 480 ? "Small (under 480 px)" : innerWidth < 768 ? "Medium (480 to 767 px)" : innerWidth < 1280 ? "Large (768 to 1279 px)" : "Extra large (1280 px and up)",
    lang: (navigator.language || "").split("-")[0], tz: ""
  };
  try { env.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
  env.src = arrival.src; env.med = arrival.med; env.cam = arrival.cam; env.ref = arrival.ref;

  /* ---------- sending ---------- */
  var current = "home", view = null, vitals = {}, vitalsDirty = false;
  // A visit ends after 30 minutes without activity.
  function visit() {
    var s = null, now = Date.now();
    try { s = JSON.parse(get("sessionStorage", "s1t_visit")); } catch (e) {}
    if (!s || !s.id || now - s.last > VISIT_GAP) s = { id: newId() };
    s.last = now;
    set("sessionStorage", "s1t_visit", JSON.stringify(s));
    return s;
  }
  function send(events, ping) {
    if (ignored()) return;
    var vid = get("localStorage", "s1t_vid");
    if (!vid) set("localStorage", "s1t_vid", vid = newId());
    var s = visit();
    if (!s.open) {
      // A visit always starts with a page view, including when someone comes back to an old tab and clicks something.
      if (!events || !events.length) return;
      if (events[0].e !== "page_view") { view = { key: newId(), ms: 0, next: 10000, scroll: 0 }; sentMs = 0; events.unshift({ e: "page_view", p: current, d: "" }); }
      s.open = 1; set("sessionStorage", "s1t_visit", JSON.stringify(s));
    }
    var p = { v: vid, s: s.id, k: view && view.key, ev: events || [] };
    if (events && events.length) p.env = env;
    if (ping && view) { p.eng = Math.round(view.ms); p.scr = view.scroll; }
    if (vitalsDirty) { p.vit = vitals; vitalsDirty = false; }
    var headers = { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" };
    if (key.indexOf("eyJ") === 0) headers.Authorization = "Bearer " + key;
    fetch(url.replace(/\/$/, "") + "/rest/v1/rpc/analytics_track", { method: "POST", keepalive: true, headers: headers, body: JSON.stringify({ p: p }) }).catch(function () {});
  }
  function track(event, detail) {
    // Every event also reports time so far, so the last page still counts if the closing message never arrives.
    if (view) { tickFinal(); sentMs = view.ms; }
    send([{ e: event, p: current, d: String(detail || "").slice(0, 120) }], true);
  }

  /* ---------- time on page: only while the tab is showing and someone is using it ---------- */
  var lastInput = Date.now(), lastTick = Date.now(), sentMs = 0;
  function depth() {
    var h = document.documentElement.scrollHeight;
    return h ? Math.min(100, Math.round((scrollY + innerHeight) / h * 100)) : 0;
  }
  function tick() {
    var now = Date.now(), gap = Math.min(now - lastTick, 2000); lastTick = now;
    if (!view || document.visibilityState !== "visible" || now - lastInput > IDLE) return;
    view.ms += gap; view.scroll = Math.max(view.scroll, depth());
    // Report at 10 seconds, then every 20, so "active now" stays accurate without flooding the database.
    if (view.ms >= view.next) { view.next = view.ms + 20000; flush(); }
  }
  function flush() { if (view && (view.ms > sentMs || vitalsDirty)) { sentMs = view.ms; send(null, true); } }
  setInterval(tick, 1000);
  ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"].forEach(function (n) {
    addEventListener(n, function () { lastInput = Date.now(); }, { passive: true, capture: true });
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { tickFinal(); flush(); } else { lastTick = lastInput = Date.now(); }
  });
  addEventListener("pagehide", function () { tickFinal(); flush(); });
  function tickFinal() { var now = Date.now(); if (view && now - lastInput < IDLE) view.ms += Math.min(now - lastTick, 2000); lastTick = now; }

  function page(p) {
    if (view) { tickFinal(); flush(); }
    current = String(p || "home").slice(0, 40); view = { key: newId(), ms: 0, next: 10000, scroll: 0 }; sentMs = 0; lastTick = lastInput = Date.now();
    track("page_view");
  }

  /* ---------- clicks ---------- */
  var recent = [];
  function label(el) {
    var t = (el.getAttribute("aria-label") || el.innerText || el.title || "").replace(/\s+/g, " ").replace(/\s*\(\d+\)/g, "").trim();
    return t.slice(0, 60);
  }
  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("a,button,[role=button]");
    if (!el) return;
    var href = el.getAttribute("href") || "", now = Date.now(), text = label(el);
    if (/Sumar1tan-App\.html$/.test(href)) return track("app_click", el.getAttribute("data-shift"));
    if (/^https?:/.test(href) && el.hostname !== location.hostname) return track("outbound", el.hostname.replace(/^www\./, ""));
    if (!text) return;
    recent = recent.filter(function (r) { return now - r.t < 1200; }); recent.push({ t: now, el: el });
    if (recent.filter(function (r) { return r.el === el; }).length === 4) track("rage", text);
    else track("click", text);
  }, true); // capture: read the button before the page re-renders

  /* ---------- speed and errors ---------- */
  function vital(k, v) { if (v >= 0 && isFinite(v)) { vitals[k] = Math.round(v); vitalsDirty = true; } }
  function watch(type, fn, opts) { try { new PerformanceObserver(function (l) { l.getEntries().forEach(fn); }).observe(Object.assign({ type: type, buffered: true }, opts)); } catch (e) {} }
  var shift = 0, worst = 0, touched = false;
  addEventListener("pointerdown", function () { touched = true; }, { once: true, capture: true });
  watch("largest-contentful-paint", function (e) { if (!touched) vital("lcp", e.startTime); });
  watch("paint", function (e) { if (e.name === "first-contentful-paint") vital("fcp", e.startTime); });
  watch("layout-shift", function (e) { if (!e.hadRecentInput) { shift += e.value; vital("cls", shift * 1000); } });
  watch("event", function (e) { if (e.interactionId && e.duration > worst) { worst = e.duration; vital("inp", worst); } }, { durationThreshold: 40 });
  addEventListener("load", function () { setTimeout(function () {
    var n = performance.getEntriesByType("navigation")[0];
    if (n) { vital("ttfb", n.responseStart); vital("load", n.loadEventEnd); vital("cls", shift * 1000); }
  }, 0); });
  var seen = {}, errors = 0;
  function oops(m) { m = String(m || "").slice(0, 120); if (!m || seen[m] || ++errors > 5) return; seen[m] = 1; track("error", m); }
  addEventListener("error", function (e) { if (e.message) oops(e.message); });
  addEventListener("unhandledrejection", function (e) { oops(e.reason && e.reason.message || e.reason); });

  window.s1t = {
    track: track, page: page,
    share: function (done) {
      var link = location.origin + location.pathname + "?ref=share";
      if (navigator.share) navigator.share({ title: document.title, url: link }).then(function () { track("share"); }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { track("share"); done && done("Link copied!"); })
        .catch(function () { done && done("Copy the link from your address bar."); });
      else done && done("Copy the link from your address bar.");
    }
  };

  // data-auto: work out the page from the address. Only the first part is kept, so IDs and names in links are never recorded.
  if (auto) {
    var route = function () {
      var h = location.hash.replace(/^#!?\/?/, "").split(/[/?]/)[0], p = location.pathname.split("/").filter(Boolean);
      if (location.host.slice(-10) === ".github.io") p.shift();
      return h || (p[0] || "home").replace(/\.html?$/, "").replace(/^index$/, "home");
    }, last = null;
    var check = function () { var r = route(); if (r !== last) { last = r; page(r); } };
    addEventListener("hashchange", check); addEventListener("popstate", check);
    ["pushState", "replaceState"].forEach(function (m) { var o = history[m]; history[m] = function () { var r = o.apply(this, arguments); setTimeout(check, 0); return r; }; });
    check();
  }
})();
