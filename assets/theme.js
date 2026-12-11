// Applies the saved or system theme before the page draws, so it never flashes.
(function () {
  var t = null;
  try { t = localStorage.getItem("adonai.theme"); } catch (e) {}
  if (t !== "light" && t !== "dark") t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
})();
