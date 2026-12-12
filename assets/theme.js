// The site is always light (Оля, Dec 12): no day/night switch, and the phone's dark mode is not followed.
(function () {
  try { localStorage.removeItem("adonai.theme"); } catch (e) {}
  document.documentElement.setAttribute("data-theme", "light");
})();
