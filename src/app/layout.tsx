import type { Metadata, Viewport } from "next";
import RegisterSW from "@/components/RegisterSW";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource/caveat/600.css";
import "@fontsource/caveat/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "NEXORA AI — Enterprise Intelligence",
  description: "One AI workspace for your entire organization.",
  applicationName: "NEXORA AI",
  appleWebApp: { capable: true, title: "NEXORA", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" }
};

export const viewport: Viewport = { themeColor: "#f9d34f" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}<RegisterSW /></body>
    </html>
  );
}
