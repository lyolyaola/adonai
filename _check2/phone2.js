const q = new URLSearchParams(location.search), f = document.getElementById("f");
if (q.get("w")) f.style.width = q.get("w") + "px";
if (q.get("h")) f.style.height = q.get("h") + "px";
f.src = "index.html?r=" + Date.now() + "#/" + (q.get("p") || "companies");
