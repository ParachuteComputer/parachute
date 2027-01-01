(function () {
  "use strict";

  var inner = document.getElementById("inner");
  if (!inner) return;

  var ORIGIN_RE = /^(?:https?:\/\/[^/\s?#@]+|tauri:\/\/localhost)$/;
  var params = new URLSearchParams(window.location.search);
  var explicitShell = params.has("shell");
  var rawShell = explicitShell ? (params.get("shell") || "") : "";
  var shellOrigin = explicitShell && ORIGIN_RE.test(rawShell) ? rawShell : null;
  var shellInvalid = explicitShell && shellOrigin === null;

  var activeFrame = null;
  var activeOnLoad = null;
  var activeToken = null;

  function withToken(msg, token) {
    if (token !== null) msg.token = token;
    return msg;
  }

  function postToShell(msg) {
    if (!shellOrigin || window.parent === window) return;
    window.parent.postMessage(msg, shellOrigin);
  }

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  // Replace the inner iframe on every load so a stale load event or message from a
  // superseded srcdoc can never be reported under the next document's token.
  function loadDoc(srcdoc, token) {
    var prev = inner;
    if (activeOnLoad) {
      prev.removeEventListener("load", activeOnLoad);
      activeOnLoad = null;
    }
    var next = prev.cloneNode(false);
    var frameToken = typeof token === "string" ? token : null;
    activeToken = frameToken;
    var onLoad = function () {
      if (next !== activeFrame) return;
      postToShell(withToken({ px: "load" }, frameToken));
    };
    next.addEventListener("load", onLoad);
    next.srcdoc = srcdoc;
    activeFrame = next;
    activeOnLoad = onLoad;
    inner = next;
    if (prev.parentNode) {
      prev.parentNode.replaceChild(next, prev);
    }
  }

  document.addEventListener("securitypolicyviolation", function (e) {
    var directive = String(e.effectiveDirective || e.violatedDirective || "");
    var blockedURI = String(e.blockedURI || "");
    postToShell(withToken({ px: "violation", directive: directive, blockedURI: blockedURI }, activeToken));
  }, true);

  window.addEventListener("message", function (e) {
    if (e.source === null || e.source === window) return;

    // Messages from the untrusted inner frame are always wrapped under `data`;
    // the inner frame can never emit a top-level proxy control message.
    if (inner.contentWindow && e.source === inner.contentWindow) {
      postToShell(withToken({ px: "msg", data: e.data }, activeToken));
      return;
    }

    if (e.source !== window.parent || shellInvalid) return;
    if (typeof e.origin !== "string" || e.origin === "" || e.origin === "null") return;

    var d = e.data;
    if (!isPlainObject(d)) return;

    if (shellOrigin === null) {
      if (d.px !== "load" && d.px !== "msg") return;
      if (!ORIGIN_RE.test(e.origin)) return;
      shellOrigin = e.origin;
    } else if (e.origin !== shellOrigin) {
      return;
    }

    if (d.px === "load" && typeof d.srcdoc === "string") {
      loadDoc(d.srcdoc, d.token);
    } else if (d.px === "msg" && Object.prototype.hasOwnProperty.call(d, "data")) {
      if (inner.contentWindow) {
        inner.contentWindow.postMessage(d.data, "*");
      }
    }
  });
})();
