import { useEffect } from 'react';
import { FileQuestion } from 'lucide-react';
import { Layout, NarrowPage } from './components/Layout';
import { StatusPanel } from './components/StatusPanel';
import { Button } from './components/ui/Button';
import { DownloadPage } from './pages/DownloadPage';
import { FilesPage } from './pages/FilesPage';
import { HomePage } from './pages/HomePage';
import { SharePage } from './pages/SharePage';
import { navigate, usePathname } from './lib/router';

function route(path: string): { title: string; element: JSX.Element } {
  if (path === '/') return { title: 'VaultDrop — temporary file sharing', element: <HomePage /> };
  if (path === '/files') return { title: 'My shares · VaultDrop', element: <FilesPage /> };
  let m = /^\/d\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  if (m) return { title: 'Download a file · VaultDrop', element: <DownloadPage key={m[1]} token={m[1]} /> };
  m = /^\/s\/([0-9a-f-]{36})\/?$/.exec(path);
  if (m) return { title: 'Link ready · VaultDrop', element: <SharePage key={m[1]} id={m[1]} /> };
  return {
    title: 'Page not found · VaultDrop',
    element: (
      <NarrowPage>
        <StatusPanel
          icon={<FileQuestion className="h-6 w-6" />}
          tone="neutral"
          title="Page not found"
          action={<Button onClick={() => navigate('/')}>Go to VaultDrop</Button>}
        >
          The address may be mistyped.
        </StatusPanel>
      </NarrowPage>
    ),
  };
}

export default function App() {
  const path = usePathname();
  const { title, element } = route(path);
  useEffect(() => {
    document.title = title;
  }, [title]);
  return <Layout>{element}</Layout>;
}
