import type { Metadata } from "next";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import { Providers } from "@/app/providers";
import { fonts } from "@/components/app-shell";

export const metadata: Metadata = {
  title: "Visibible",
  description: "Explore Scripture with AI-powered insights and imagery. Read and visualize every verse of the Bible.",
};

const enableVercelAnalytics = process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "production";

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode; }>) {
  return (
    // The reader marks <html> with its appearance before React loads (src/components/spread/reader-appearance.tsx).
    <html lang="en" suppressHydrationWarning>
      <body className={fonts}>
        <Providers>{children}</Providers>
        {enableVercelAnalytics ? <Analytics /> : null}
      </body>
    </html>);
}
