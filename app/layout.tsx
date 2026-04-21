import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Monura",
  description:
    "Monura helps users manage food storage with live pantry visibility, expiry tracking, reserve alerts, and module-based workspaces.",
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
      <body>{children}</body>
    </html>
  );
}
