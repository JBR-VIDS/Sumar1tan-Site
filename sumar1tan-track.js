(function () {
  var url = window.SUMAR1TAN_SUPABASE_URL, key = window.SUMAR1TAN_SUPABASE_ANON_KEY;
  var current = "home";
  function id(store, k) {
    var v;
    try { v = window[store].getItem(k); } catch (e) {}
    if (!v) {
      v = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      try { window[store].setItem(k, v); } catch (e) {}
    }
    return v;
  }
  var visitor = id("localStorage", "s1t_vid"), session = id("sessionStorage", "s1t_sid");
  var ref = "";
  try { var h = new URL(document.referrer).hostname; if (h !== location.hostname) ref = h; } catch (e) {}
  function track(event) {
    if (!url || !key) return;
    var headers = { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" };
    if (key.indexOf("eyJ") === 0) headers.Authorization = "Bearer " + key;
    fetch(url.replace(/\/$/, "") + "/rest/v1/analytics_events", {
      method: "POST", keepalive: true, headers: headers,
      body: JSON.stringify({
        visitor_id: visitor, session_id: session, event: event, page: current, referrer: ref,
        device: /Mobi|Android|iPhone/i.test(navigator.userAgent) ? "Mobile" : "Desktop"
      })
    }).catch(function () {});
  }
  window.s1t = {
    track: track,
    page: function (p) { current = p; track("page_view"); },
    share: function (done) {
      var link = location.href.split("#")[0];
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
    if (a) track("app_click");
  });
  setInterval(function () { if (document.visibilityState === "visible") track("heartbeat"); }, 60000);
})();
