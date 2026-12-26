import 'server-only';
import { currentAccount, deleteAuthUser } from '../identity';
import { activeSession, getScheduleStore, getSharedStore, getSocialStore, withRequestDatabase } from '../store';
import { createAccountHandler, createScheduleHandler, createSocialHandler, createSyncHandler } from './handlers';
import { createAttachmentsHandler } from './attachments';
import { sharedEnabled } from './config';

const dependencies = {
  enabled: sharedEnabled,
  authenticate: (token: string) => currentAccount(token, activeSession),
  store: getSharedStore,
};

function scoped(handler: (request: Request) => Promise<Response>) {
  return (request: Request) => withRequestDatabase(() => handler(request));
}

export const ledgerRoute = scoped(createSyncHandler(dependencies, 'ledger'));
export const invitesRoute = scoped(createSyncHandler(dependencies, 'invites'));
export const attachmentsRoute = scoped(createAttachmentsHandler(dependencies));
export const socialRoute = scoped(createSocialHandler({
  ...dependencies, social: (account, input) => getSocialStore()(account, input),
}));
export const accountRoute = scoped(createAccountHandler({ ...dependencies, deleteAuth: deleteAuthUser }));
export const scheduleRoute = scoped(createScheduleHandler({
  ...dependencies,
  schedule: {
    read: account => getScheduleStore().read(account),
    write: (account, input) => getScheduleStore().write(account, input),
  },
}));
