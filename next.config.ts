import type { NextConfig } from "next";

// `pnpm build:static` writes a plain-files copy of the site to out/ for static hosting such as GitHub Pages.
// It has no server, so every route.ts (the /api handlers) is left out: only .tsx files become pages.
const nextConfig: NextConfig = process.env.NEXT_PUBLIC_STATIC === "1"
  ? { output: "export", basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined, pageExtensions: ["tsx"], trailingSlash: true, images: { unoptimized: true } }
  // Files a packaged build must never carry: the routes read folders by name, so the build tool lists everything it can see.
  : {
    ...(process.env.MODEL_SHOP_IMAGE && { output: "standalone" as const }), // for the container (Dockerfile)
    ...(process.env.NEXT_PUBLIC_OBJECTS === "off" && { redirects: async () => [{ source: "/", destination: "/buildings", permanent: false }] }),
    outputFileTracingExcludes: { '/*': ['.drawings/**/*', '.env*', 'demo/**/*', 'handoff/**/*', 'WORKLOG*.md'] },
  };

export default nextConfig;
