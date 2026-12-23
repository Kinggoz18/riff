import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { deployment } from "@/brand";
import { readActiveTheme, readSignedIn } from "@/composition";
import { PictureRetry } from "@/ui/picture-retry";
import { UsageEventsProvider } from "@/ui/usage/usage-events";

export const metadata: Metadata = { title: "Riff", description: "AI video studio",
  icons: { icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/art/favicon-32.png", sizes: "32x32" }, { url: "/art/favicon-512.png", sizes: "512x512" }], apple: "/art/favicon-180.png" },
  // Where the deployment asks (`deployment.indexing`), no page of the app is listed by search engines.
  ...(deployment.indexing === "noindex" ? { robots: { index: false, follow: false } } : {}),
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [theme, signedIn] = await Promise.all([readActiveTheme(), readSignedIn()]);
  return (
    <html lang="en" data-theme={theme.id} suppressHydrationWarning>
      <head>
        {/* The chosen theme's colours. The default theme needs none: globals.css is already it. */}
        <style id="riff-theme" dangerouslySetInnerHTML={{ __html: theme.css }} />
      </head>
      <body suppressHydrationWarning><PictureRetry /><UsageEventsProvider signedIn={signedIn}>{children}</UsageEventsProvider></body>
    </html>
  );
}
