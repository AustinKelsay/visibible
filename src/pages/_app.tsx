import type { AppProps } from "next/app";
import { AppShell, fonts } from "@/components/app-shell";
import { Analytics } from "@vercel/analytics/react";
import "../app/globals.css";

export default function ReaderApp({ Component, pageProps }: AppProps) {
  return <div className={fonts + " font-sans"}>
    <AppShell><Component {...pageProps} /></AppShell>
    {pageProps.analytics && <Analytics />}
  </div>;
}
