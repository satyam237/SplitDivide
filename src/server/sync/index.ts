import 'server-only';
import { currentAccount } from '../identity';
import { activeSession, getSharedStore, getSocialStore } from '../store';
import { createSocialHandler, createSyncHandler } from './handlers';
import { createAttachmentsHandler } from './attachments';
import { sharedEnabled } from './config';

const dependencies = {
  enabled: sharedEnabled,
  authenticate: (token: string) => currentAccount(token, activeSession),
  store: getSharedStore,
};

export const ledgerRoute = createSyncHandler(dependencies, 'ledger');
export const invitesRoute = createSyncHandler(dependencies, 'invites');
export const attachmentsRoute = createAttachmentsHandler(dependencies);
export const socialRoute = createSocialHandler({
  ...dependencies, social: (account, input) => getSocialStore()(account, input),
});
