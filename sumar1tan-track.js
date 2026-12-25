// Sumar1tan visitor tracking. Stores a random browser ID; never names, emails or search text.
(function () {
  var url = window.SUMAR1TAN_SUPABASE_URL, key = window.SUMAR1TAN_SUPABASE_ANON_KEY;
  var IDLE = 30 * 60 * 1000, current = "home", lastInput = Date.now(), lastBeat = 0;
  var memory = {};
  function get(store, k) { try { return window[store].getItem(k); } catch (e) { return memory[k] || null; } }
  function set(store, k, v) { memory[k] = v; try { window[store].setItem(k, v); } catch (e) {} }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 12); }

  function findSource() {
    var q = new URLSearchParams(location.search), tag = q.get("utm_source") || q.get("ref");
    if (tag) {
      // Drop the tag from the address bar so bookmarks and reloads don't count as shares.
      ["ref", "utm_source", "utm_medium", "utm_campaign"].forEach(function (k) { q.delete(k); });
      try { history.replaceState(history.state, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); } catch (e) {}
      return tag === "share" ? "Shared link" : tag.slice(0, 60);
    }
    try {
      var host = new URL(document.referrer).hostname.replace(/^www\./, "");
      if (host === location.hostname) return "";
      if (/instagram\.com$/.test(host)) return "Instagram";
      if (/facebook\.com$/.test(host)) return "Facebook";
      if (/(^|\.)google\./.test(host)) return "Google";
      if (host === "t.co" || host === "x.com") return "X";
      return host;
    } catch (e) { return ""; }
  }
  var arrivedFrom = findSource();

  // A visit ends after 30 minutes without activity.
  function visit() {
    var s = null, now = Date.now();
    try { s = JSON.parse(get("sessionStorage", "s1t_visit")); } catch (e) {}
    if (!s || now - s.last > IDLE) s = { id: newId(), src: arrivedFrom };
    s.last = now;
    set("sessionStorage", "s1t_visit", JSON.stringify(s));
    return s;
  }

  function track(event, detail) {
    if (!url || !key || get("localStorage", "s1t_ignore") === "1") return;
    if (navigator.webdriver || /bot|crawl|spider|headless|lighthouse/i.test(navigator.userAgent)) return;
    var visitor = get("localStorage", "s1t_vid");
    if (!visitor) set("localStorage", "s1t_vid", visitor = newId());
    var s = visit(), headers = { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" };
    if (key.indexOf("eyJ") === 0) headers.Authorization = "Bearer " + key;
    fetch(url.replace(/\/$/, "") + "/rest/v1/analytics_events", {
      method: "POST", keepalive: true, headers: headers,
      body: JSON.stringify({
        visitor_id: visitor, session_id: s.id, event: event, page: current, referrer: s.src,
        detail: String(detail || "").slice(0, 120),
        device: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "Mobile" : "Desktop"
      })
    }).catch(function () {});
  }

  window.s1t = {
    track: track,
    page: function (p) { current = p; track("page_view"); },
    share: function (done) {
      var link = location.origin + location.pathname + "?ref=share";
      if (navigator.share) {
        navigator.share({ title: document.title, url: link }).then(function () { track("share"); }).catch(function () {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(link).then(function () { track("share"); done && done("Link copied!"); })
          .catch(function () { done && done("Copy the link from your address bar."); });
      } else { done && done("Copy the link from your address bar."); }
    }
  };

  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href="Sumar1tan-App.html"]');
    if (a) track("app_click", a.getAttribute("data-shift"));
  });
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach(function (n) {
    addEventListener(n, function () { lastInput = Date.now(); }, { passive: true, capture: true });
  });
  function beat() {
    var now = Date.now();
    if (now - lastBeat < 5000) return;
    lastBeat = now; track("heartbeat");
  }
  // Only count people who are actually there: tab visible and used in the last 5 minutes.
  setInterval(function () { if (document.visibilityState === "visible" && Date.now() - lastInput < 300000) beat(); }, 60000);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && Date.now() - lastInput < 300000) beat();
  });
})();
