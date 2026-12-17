import 'server-only';
import { currentAccount, deleteAuthUser } from '../identity';
import { activeSession, getScheduleStore, getSharedStore, getSocialStore } from '../store';
import { createAccountHandler, createScheduleHandler, createSocialHandler, createSyncHandler } from './handlers';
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
export const accountRoute = createAccountHandler({ ...dependencies, deleteAuth: deleteAuthUser });
export const scheduleRoute = createScheduleHandler({
  ...dependencies,
  schedule: {
    read: account => getScheduleStore().read(account),
    write: (account, input) => getScheduleStore().write(account, input),
  },
});
