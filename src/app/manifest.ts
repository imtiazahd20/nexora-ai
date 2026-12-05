import type { MetadataRoute } from "next";

/** Lets people install NEXORA as an app (Chrome, Edge, Safari "Add to Dock / Home Screen"). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NEXORA AI",
    short_name: "NEXORA",
    description: "Your company brain: chat, agents and workflows in one workspace.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fffdf8",
    theme_color: "#f9d34f",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  };
}
