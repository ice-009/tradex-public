import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/components/AuthProvider";
import { ThemeController } from "@/terminal/ThemeController";
import { THEME_BOOT_SCRIPT } from "@/terminal/themeBoot";
import "./globals.css";
import "@/terminal/kit/kit.css";

// Inter for the whole UI; tabular figures are switched on in globals.css. next/font
// self-hosts it at build time, and --font-ui falls back to the system stack without it.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Tradex Charts",
  description: "Live charting for the Indian markets: streaming candles, indicators, drawing tools and multi-chart layouts on data from your Market Data Hub.",
  // Added to the iPad / iPhone Home Screen it opens full-screen, like an app.
  appleWebApp: { capable: true, title: "Tradex", statusBarStyle: "black" },
};

// iPad / Mac: browser chrome in the frame colour (--bg-2) of the OS's theme, and lay
// out under the home indicator (the dock pads itself).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e4e2dc" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0d10" },
  ],
  colorScheme: "dark light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // data-theme: dark until the boot script below (themeBoot.ts) sets the saved or the
    // OS theme, before first paint. It changes <html>'s attributes ahead of hydration,
    // hence suppressHydrationWarning (it covers this element's attributes only).
    <html
      lang="en"
      className={`${inter.variable} h-full antialiased`}
      data-scroll-behavior="smooth"
      data-theme="dark"
      data-theme-choice="system"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeController />
        <AuthProvider>
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
