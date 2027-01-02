// The first frame of a page. index.html loads this before the body, as a
// classic script from the site itself (the content security policy allows no
// inline script). It marks the document as a page that is starting, so the crawl
// text stays out of sight and a plain wait shows; src/lib/appReadyMark.js removes
// the mark when the page itself commits. The signed-out look is set by the app
// (src/lib/siteLook.js).
(function () {
  var root = document.documentElement;
  root.setAttribute("data-boot-surface", "page");
  // If the app has not started after half a minute (a failed download, a
  // browser too old for it), the page's readable text comes back.
  setTimeout(function () {
    if (document.querySelector("#root>.crawl-fallback")) root.removeAttribute("data-boot-surface");
  }, 30000);
})();
