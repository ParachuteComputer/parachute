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
  var bound = false;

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

  function applyScheme(scheme) {
    if (scheme === "light" || scheme === "dark") {
      document.documentElement.style.colorScheme = scheme;
    }
  }

  function violationMessage(e) {
    var directive = String(e.effectiveDirective || e.violatedDirective || "");
    var blockedURI = String(e.blockedURI || "");
    return { px: "violation", directive: directive, blockedURI: blockedURI };
  }

  // Violations before any document loads belong to sandbox.html itself (e.g., script-src).
  function onPreLoadViolation(e) {
    postToShell(violationMessage(e));
  }
  document.addEventListener("securitypolicyviolation", onPreLoadViolation, true);

  // Bind at most one document per proxy page load. Its listeners (including the
  // document-level CSP violation listener) close over the delivery token once,
  // so a queued frame-src violation from document A can never be stamped with
  // document B's token (browsers target `document`, not the iframe element).
  // Callers reload sandbox.html to load a replacement document.
  function loadDoc(srcdoc, token, scheme) {
    if (bound) return;
    bound = true;
    applyScheme(scheme);
    document.removeEventListener("securitypolicyviolation", onPreLoadViolation, true);
    var prev = inner;
    var next = prev.cloneNode(false);
    var frameToken = typeof token === "string" ? token : null;
    // Acknowledge receipt before assigning srcdoc so slow applet startup cannot trip the shell's handshake timeout.
    postToShell(withToken({ px: "ack" }, frameToken));
    next.addEventListener("load", function () {
      if (next !== activeFrame) return;
      postToShell(withToken({ px: "load" }, frameToken));
    });
    document.addEventListener("securitypolicyviolation", function (e) {
      postToShell(withToken(violationMessage(e), frameToken));
    }, true);
    window.addEventListener("message", function (e) {
      // Messages from the untrusted inner frame are always wrapped under `data`;
      // the inner frame can never emit a top-level proxy control message.
      if (next.contentWindow && e.source === next.contentWindow) {
        postToShell(withToken({ px: "msg", data: e.data }, frameToken));
      }
    });
    next.srcdoc = srcdoc;
    activeFrame = next;
    inner = next;
    if (prev.parentNode) {
      prev.parentNode.replaceChild(next, prev);
    }
  }

  window.addEventListener("message", function (e) {
    if (e.source === null || e.source === window) return;

    // Inner frame messages are handled only by the per-document listener bound in loadDoc.
    if (inner.contentWindow && e.source === inner.contentWindow) return;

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
      loadDoc(d.srcdoc, d.token, d.scheme);
    } else if (d.px === "scheme") {
      applyScheme(d.scheme);
    } else if (d.px === "msg" && Object.prototype.hasOwnProperty.call(d, "data")) {
      if (bound && inner.contentWindow) {
        inner.contentWindow.postMessage(d.data, "*");
      }
    }
  });
})();
