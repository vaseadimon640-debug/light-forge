import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/onest/wght.css';
import './tokens.css';
import './globals.css';
import './studio.css';
import './atelier.css';
import './signature.css';
import { StudioNavigation } from '@/ui/StudioNavigation';
import { themeBootScript } from '@/ui/theme';

export const metadata: Metadata = {
  title: { default: 'LIGHT FORGE', template: '%s | LIGHT FORGE' },
  description:
    'Рабочее пространство для подготовки производственных запросов фабрикам освещения: референсные фотографии, габариты в мм, материалы, свет, 3D и двуязычный PDF EN/中文.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf8f3' },
    { media: '(prefers-color-scheme: dark)', color: '#211e1a' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
        <StudioNavigation>{children}</StudioNavigation>
      </body>
    </html>
  );
}
