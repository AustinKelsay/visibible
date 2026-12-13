import { EB_Garamond, Geist, Geist_Mono } from "next/font/google";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { GuestSessionProvider } from "@/context/guest-session-context";
import { CreditsDialog, SessionProvider } from "@/context/session-context";
import { PreferencesProvider } from "@/context/preferences-context";
import { BulkGenerationProvider } from "@/context/bulk-generation-context";

// Let the stylesheet load before fonts compete for bandwidth. The browser requests only faces used on this page.
const geistSans = Geist({ preload: false, variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ preload: false, variable: "--font-geist-mono", subsets: ["latin"] });

const ebGaramond = EB_Garamond({ preload: false, variable: "--font-eb-garamond", subsets: ["latin"] });
export const fonts = `${geistSans.variable} ${geistMono.variable} ${ebGaramond.variable} antialiased`;

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <GuestSessionProvider enabled={Boolean(process.env.NEXT_PUBLIC_CONVEX_URL?.trim())}>
      <ConvexClientProvider>
        <SessionProvider>
          <PreferencesProvider>
            <BulkGenerationProvider>
              {children}
              <CreditsDialog />
            </BulkGenerationProvider>
          </PreferencesProvider>
        </SessionProvider>
      </ConvexClientProvider>
    </GuestSessionProvider>);
}
