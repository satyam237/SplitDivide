import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/dm-sans';
import '../styles/app.css';
import { RegisterWorker } from '../features/install';

export const metadata: Metadata = {
  title: 'Splitdvide · Shared expenses',
  description: 'Split bills with friends, track group spending and settle up.',
  manifest: '/manifest.webmanifest',
};
export const viewport: Viewport = { themeColor: '#f5f8f5', viewportFit: 'cover', interactiveWidget: 'resizes-content' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en-IN"><body><RegisterWorker/>{children}</body></html>;
}
