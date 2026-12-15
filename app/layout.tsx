import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "WoW Forever Raid Manager",
    template: "%s · WoW Forever Raid Manager",
  },
  description:
    "Multi-guild raid scheduling, deterministic roster drafting, consume requirements, and personalized Discord reminders for WoW Forever.",
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} dark`}>
      <body className="min-h-dvh antialiased selection:bg-[#0a84ff]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
