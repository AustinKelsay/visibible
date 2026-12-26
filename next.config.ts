import { paymentOrigin } from "./src/lib/payment-origin";
import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";
// Local Convex uses a separate loopback origin for requests and stored media.
const developmentConvexSource = isProduction ? "" :
  [process.env.NEXT_PUBLIC_CONVEX_URL, process.env.NEXT_PUBLIC_CONVEX_SITE_URL]
    .filter(value => value && URL.canParse(value))
    .map(value => new URL(value!).origin).join(" ");

const nextConfig: NextConfig = {
  devIndicators: false,
  // Only the Pages reader uses the lightweight browser renderer. App Router
  // pages and React Server Components require Next's own React build.
  webpack(config, { isServer }) {
    if (!isServer) config.module.rules.push({
      issuerLayer: "pages-dir-browser",
      resolve: { alias: {
        "react$": "preact/compat",
        "react-dom$": "preact/compat",
        "react-dom/client$": "preact/compat/client",
        "react/jsx-runtime$": "preact/jsx-runtime",
        "react/jsx-dev-runtime$": "preact/jsx-dev-runtime",
      } },
    });
    return config;
  },
  // The generic image engine reads the owner-authored work, brief, depiction profile and style files at request time.
  outputFileTracingIncludes: {
    "/api/generate-image": ["./works/*/work.json", "./works/*/brief.json", "./works/*/depiction.json", "./styles/*.json"],
    // The prose reader's pages read the same imported text and inputs.
    "/read/[work]": ["./works/*/work.json", "./works/*/brief.json", "./works/*/depiction.json", "./styles/*.json"],
    "/read/[work]/[moment]": ["./works/*/work.json", "./works/*/brief.json", "./works/*/depiction.json", "./styles/*.json"],
    // The Bible reader, chat and video routes fall back to the imported World English Bible (src/lib/scripture.ts).
    "/[book]/[chapter]/[verse]": ["./works/bible-web/work.json"],
    "/api/reader": ["./works/bible-web/work.json"],
    "/stories/in-the-beginning": ["./works/bible-web/work.json"],
    "/api/chat": ["./works/bible-web/work.json"],
    "/api/generate-video": ["./works/bible-web/work.json"],
  },
  async rewrites() {
    const origin = paymentOrigin();
    return origin ? [{ source: "/lnurlp/:path*", destination: origin + "/lnurlp/:path*" }] : [];
  },
  async headers() {
    const cspDirectives = [
      "default-src 'self'",
      // Keep inline scripts for Next runtime compatibility. Restrict eval to development only.
      `script-src 'self' 'unsafe-inline'${isProduction ? "" : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: https: ${developmentConvexSource}`,
      `media-src 'self' https: ${developmentConvexSource}`,
      "font-src 'self'",
      `connect-src 'self' https: wss:${isProduction ? "" : ` ws: ${developmentConvexSource}`}`,
      "frame-ancestors 'none'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      ...(isProduction ? ["upgrade-insecure-requests"] : []),
    ];

    const securityHeaders = [
      {
        // Prevent clickjacking by disallowing framing
        key: "X-Frame-Options",
        value: "DENY",
      },
      {
        // Prevent MIME type sniffing
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
      {
        // Control referrer information sent with requests
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      {
        // Restrict browser features and APIs
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      {
        // Isolate the browsing context; resources stay embeddable for the public API and images.
        key: "Cross-Origin-Opener-Policy",
        value: "same-origin",
      },
      {
        key: "Cross-Origin-Resource-Policy",
        value: "cross-origin",
      },
      {
        // Content Security Policy
        key: "Content-Security-Policy",
        value: cspDirectives.join("; "),
      },
      ...(isProduction
        ? [
          {
            // HSTS: force HTTPS on subsequent requests for one year.
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains; preload",
          },
        ]
        : []),
    ];

    return [
      // Only the public archive. Verse filenames can change between editions.
      {
        source: "/paintings/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
      },
      {
        // Apply security headers to all routes
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
