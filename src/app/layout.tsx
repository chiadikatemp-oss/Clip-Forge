import type { Metadata, Viewport } from "next";
import "./globals.css";
import { StudioProvider } from "@/lib/store";

export const metadata: Metadata = {
  metadataBase: new URL("https://clipforge.app"),
  title: {
    default: "ClipForge — turn long videos into viral shorts, free",
    template: "%s · ClipForge",
  },
  description:
    "ClipForge finds your strongest moments, reframes them to 9:16 with active-speaker tracking and writes word-by-word captions. Your video never leaves your device. Free, no watermark.",
  keywords: [
    "AI clip maker",
    "youtube to shorts",
    "podcast clip maker",
    "free video clipper",
    "no watermark",
    "local AI video editor",
  ],
  openGraph: {
    title: "ClipForge — turn long videos into viral shorts",
    description: "Free AI clipping that runs on your own machine. No upload, no watermark.",
    type: "website",
    url: "https://clipforge.app",
  },
  twitter: { card: "summary_large_image" },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#f7f6f2",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <StudioProvider>{children}</StudioProvider>
      </body>
    </html>
  );
}
