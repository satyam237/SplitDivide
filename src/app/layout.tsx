import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/dm-sans';
import '../styles/app.css';

export const metadata: Metadata = {
  title: 'Splitdvide · Shared expenses',
  description: 'Split bills with friends, track group spending and settle up.',
};
export const viewport: Viewport = { themeColor: '#f8f9f5', viewportFit: 'cover', interactiveWidget: 'resizes-content' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
