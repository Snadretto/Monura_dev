import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";

import "./globals.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "Monura",
  description:
    "Monura brings enabled personal organization modules together in one secure workspace.",
  icons: {
    icon: [
      {
        url: "/assets/monura_icon_dark.svg",
        media: "(prefers-color-scheme: light)"
      },
      {
        url: "/assets/monura_icon_light.svg",
        media: "(prefers-color-scheme: dark)"
      }
    ]
  }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><ThemeProvider>{children}</ThemeProvider></body>
    </html>
  );
}
