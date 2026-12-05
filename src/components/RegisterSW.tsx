"use client";

import { useEffect } from "react";

/** Registers the tiny offline-page service worker (needed for "Install app"). Failures are harmless. */
export default function RegisterSW() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || window.location.hostname === "localhost") return;
    navigator.serviceWorker.register("/sw.js").catch(() => { /* not installable here; the site still works */ });
  }, []);
  return null;
}
