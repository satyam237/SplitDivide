import { sharedEnabled } from '../server/sync/config';
import WorkspacePage from './workspace';

// Runtime-only config. No account or ledger state passes through the document.
export const dynamic = 'force-dynamic';

export default function Page() {
  return <WorkspacePage sharedEnabled={sharedEnabled()}/>;
}
