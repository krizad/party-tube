import type { Metadata, Viewport } from 'next';
import { Prompt } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/Theme';
import { LanguageProvider } from '@/lib/i18n';

const prompt = Prompt({
  subsets: ['thai', 'latin'],
  weight: ['300', '400', '500', '600', '700', '800'],
  variable: '--font-prompt',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'PartyTube - Collaborative YouTube Music & Karaoke Queue',
  description: 'Party hosts open the player on a big screen, guests scan a QR code on their phones to search and add YouTube songs to a live real-time queue.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'PartyTube',
  },
};

export const viewport: Viewport = {
  themeColor: '#121212',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th" className={prompt.variable} suppressHydrationWarning>
      <head>
        {/* Apply the saved palette before first paint, including on direct room links. */}
        <script dangerouslySetInnerHTML={{ __html: `
          (function () {
            var theme;
            try { theme = localStorage.getItem('partytube_theme'); } catch {}
            if (theme !== 'light' && theme !== 'dark') {
              theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
            }
            document.documentElement.dataset.theme = theme;
          })();
        ` }} />
      </head>
      <body className="font-sans min-h-screen bg-party-canvas text-party-ink antialiased selection:bg-party-accent selection:text-party-canvas">
        <LanguageProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
