import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, IBM_Plex_Mono, Instrument_Serif, JetBrains_Mono, Newsreader, Space_Grotesk } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Lettering for the site looks (see [data-skin] in globals.css).
const instrument = Instrument_Serif({ variable: "--font-instrument", subsets: ["latin"], weight: "400", style: ["normal", "italic"] });
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"], style: ["normal", "italic"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600"] });
const grotesk = Space_Grotesk({ variable: "--font-grotesk", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"] });
const fontVars = [geistSans, geistMono, instrument, newsreader, plexMono, grotesk, jetbrains].map((f) => f.variable).join(" ");

// Picks the site look before first paint: ?skin=<name> (remembered on this
// device), or the saved one. "classic" is the original look.
const SKIN_SCRIPT = `try{var q=new URLSearchParams(location.search).get("skin");if(q){localStorage.setItem("mindmahp:skin",q)}var s=q||localStorage.getItem("mindmahp:skin");if(s&&s!=="classic")document.documentElement.dataset.skin=s}catch(e){}`;

export const metadata: Metadata = {
  title: "Mindmahp",
  description: "A personal chat bot with its own living mindmap.",
};

export const viewport: Viewport = {
  themeColor: "#07080c",
  // Lets the page reach under Safari's bars; content keeps clear of them
  // with env(safe-area-inset-*) padding.
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${fontVars} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SKIN_SCRIPT }} />
      </head>
      <body className="h-full overflow-hidden">{children}</body>
    </html>
  );
}
