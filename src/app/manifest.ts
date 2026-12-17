import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Splitdvide', short_name: 'Splitdvide',
    description: 'Split bills with friends, track spending and settle up.',
    start_url: '/', scope: '/', display: 'standalone',
    background_color: '#f5f8f5', theme_color: '#f5f8f5',
    icons: [192, 512].map(size => ({
      src: `/install-${size}.png`, sizes: `${size}x${size}`, type: 'image/png',
    })),
  };
}
