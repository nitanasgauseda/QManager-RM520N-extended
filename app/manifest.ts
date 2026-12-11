import type { MetadataRoute } from "next";

// Installable app, deliberately without a service worker: OTA replaces the UI, and a cached shell would serve stale code.
export const dynamic = "force-static";

// Dark-theme --background as sRGB hex; keep in step with scripts-dev/render-app-icons.ts.
const DARK_BACKGROUND = "#040608";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard/",
    name: "QManager",
    short_name: "QManager",
    start_url: "/dashboard/",
    scope: "/",
    display: "standalone",
    background_color: DARK_BACKGROUND,
    theme_color: DARK_BACKGROUND,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
