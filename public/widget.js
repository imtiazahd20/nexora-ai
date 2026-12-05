(function () {
  var s = document.currentScript;
  if (!s) return;
  var key = s.getAttribute("data-key");
  if (!key) return;
  var origin = new URL(s.src).origin;
  var color = s.getAttribute("data-color") || "#f9d34f";
  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", "Open chat");
  btn.textContent = "Chat";
  btn.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483646;padding:12px 20px;border:2px solid #17141f;border-radius:999px;background:" + color + ";color:#17141f;font:700 15px system-ui,sans-serif;cursor:pointer;box-shadow:3px 3px 0 #17141f";
  var frame = document.createElement("iframe");
  frame.title = "Website chat";
  frame.src = origin + "/embed/chat?key=" + encodeURIComponent(key);
  frame.style.cssText = "position:fixed;right:20px;bottom:76px;z-index:2147483646;width:min(380px,calc(100vw - 40px));height:min(540px,calc(100vh - 100px));border:2px solid #17141f;border-radius:16px;background:#fff;display:none;box-shadow:4px 4px 0 #17141f";
  btn.onclick = function () {
    var open = frame.style.display === "none";
    frame.style.display = open ? "block" : "none";
    btn.textContent = open ? "Close" : "Chat";
    btn.setAttribute("aria-label", open ? "Close chat" : "Open chat");
  };
  document.body.appendChild(frame);
  document.body.appendChild(btn);
})();
