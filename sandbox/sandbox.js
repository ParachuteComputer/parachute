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

  var armed = false;
  var docToken = null;

  function postToShell(msg) {
    if (!shellOrigin || window.parent === window) return;
    window.parent.postMessage(msg, shellOrigin);
  }

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function loadEnvelope() {
    return docToken !== null ? { px: "load", token: docToken } : { px: "load" };
  }

  inner.addEventListener("load", function () {
    if (!armed) return;
    postToShell(loadEnvelope());
  });

  document.addEventListener("securitypolicyviolation", function (e) {
    var directive = String(e.effectiveDirective || e.violatedDirective || "");
    var blockedURI = String(e.blockedURI || "");
    postToShell({ px: "violation", directive: directive, blockedURI: blockedURI });
  }, true);

  window.addEventListener("message", function (e) {
    if (e.source === null || e.source === window) return;

    // Messages from the untrusted inner frame are always wrapped under `data`;
    // the inner frame can never emit a top-level proxy control message.
    if (inner.contentWindow && e.source === inner.contentWindow) {
      postToShell({ px: "msg", data: e.data });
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
      armed = true;
      docToken = typeof d.token === "string" ? d.token : null;
      inner.srcdoc = d.srcdoc;
    } else if (d.px === "msg" && Object.prototype.hasOwnProperty.call(d, "data")) {
      if (inner.contentWindow) {
        inner.contentWindow.postMessage(d.data, "*");
      }
    }
  });
})();
