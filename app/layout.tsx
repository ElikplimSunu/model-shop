import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import AccountProvider from "./account";
import Workshop from "./workshop";
import Assistant from "./assistant";

const sans = Archivo({ variable: "--font-sans", subsets: ["latin"] });
const mono = IBM_Plex_Mono({ variable: "--font-mono", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: { template: "%s · Model Shop", default: "Model Shop" }, // pages set their own name; the home page is the site name alone
  description: "Turn a building's floor plans into the building: in 3D at true size, with every room, wall, door and window measured.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#191c1c" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body><AccountProvider><Workshop>{children}</Workshop></AccountProvider><Assistant /></body>
    </html>
  );
}
