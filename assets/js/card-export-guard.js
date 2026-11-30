(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BolognaCardExportGuard = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Guards the async canvas.toBlob path against tree/style/theme changes.
  // Every change invalidates the pending export token and releases the old
  // Blob URL, so a late callback from tree A can never show tree A's card.
  function createCardExportGuard(deps) {
    var version = 0;
    var previewUrl = "";

    function query(selector) { return deps.query ? deps.query(selector) : null; }
    function revoke(url) {
      if (!url || !deps.revoke) return;
      try { deps.revoke(url); } catch (_) {}
    }
    function hidePreview() {
      var preview = query("#card-preview");
      if (preview) preview.hidden = true;
      var image = query("#card-image");
      if (image) {
        if (image.removeAttribute) image.removeAttribute("src");
        else image.src = "";
      }
      var link = query("#card-download");
      if (link) {
        if (link.removeAttribute) { link.removeAttribute("href"); link.removeAttribute("download"); }
        else { link.href = ""; link.download = ""; }
      }
      var button = query("#exportCard");
      if (button) button.disabled = false;
    }

    function invalidate() {
      version += 1;
      hidePreview();
      revoke(previewUrl);
      previewUrl = "";
    }
    function begin() {
      invalidate();
      return version;
    }
    function accepts(token) { return token === version; }
    function publish(token, blob, seed) {
      if (!accepts(token) || !blob || !deps.createUrl) return false;
      var previous = previewUrl;
      previewUrl = deps.createUrl(blob);
      var link = query("#card-download");
      if (link) {
        link.href = previewUrl;
        link.download = "bologna-christmas-tree-" + String(seed || "").slice(0, 8) + ".png";
      }
      var image = query("#card-image");
      if (image) image.src = previewUrl;
      var preview = query("#card-preview");
      if (preview) preview.hidden = false;
      revoke(previous);
      return true;
    }

    return {
      invalidate: invalidate,
      begin: begin,
      accepts: accepts,
      publish: publish,
      get version() { return version; },
      get previewUrl() { return previewUrl; }
    };
  }

  return { createCardExportGuard: createCardExportGuard };
});
