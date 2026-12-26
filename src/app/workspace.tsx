'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SharedClient } from '../client/shared';
import { ArrowRight, ChevronRight, CircleUserRound, History, House, MonitorSmartphone, Plus, UsersRound, Wallet } from 'lucide-react';
import { useLedger } from '../client/use-ledger';
import { previewAttachments } from '../client/attachments';
import type { Entry, Expense, Group, Payment, PaymentEntry, PersonalEntry, Save } from '../contracts/ledger';
import { Activity, EntryDetail } from '../features/activity/list';
import { ExpenseUpdates } from '../features/activity/updates';
import { EarlierPaymentForm } from '../features/balances/earlier-payment';
import { PaymentForm } from '../features/balances/payment';
import { RouteConfirmation } from '../features/balances/settlement';
import { VoidPayment } from '../features/balances/void';
import { ExpenseForm } from '../features/expenses/form';
import { VoidExpense } from '../features/expenses/void';
import { GroupDetail } from '../features/groups/detail';
import { DeleteGroup, GroupSettings } from '../features/groups/settings';
import { Insights } from '../features/insights';
import { InstallApp } from '../features/install';
import { ClaimInvite, GroupInvitations, ManageInvite, clearInviteLink, useInviteLink } from '../features/groups/invites';
import { SharedWorkspace } from '../features/identity/workspace';
import { PasswordSettings } from '../features/identity/password';
import { MemberAccess, NewGroup, NewMember } from '../features/groups/forms';
import { GroupList, NewGroupNotice, Summary } from '../features/home/overview';
import { PersonalForm, DeleteRecord } from '../features/personal/form';
import { PersonalLedger, RecordDetail } from '../features/personal/ledger';
import { ScheduleAlerts } from '../features/schedule';
import { preferencesKey } from '../features/schedule/dates';
import { update as updateSchedule } from '../features/schedule/preferences';
import { AcceptFriendInvite, useFriendInviteLink } from '../features/social/friend-invite';
import { Avatar, Logo, Sheet, warmSheet, who } from '../ui/elements';
import { Form } from '../ui/form';

// Keep profile editing and conversations off the dashboard's initial path.
const loading = () => <p role="status" className="hint">Loading…</p>;
const YouAccount = dynamic(() => import('../features/social/profile').then(m => m.YouAccount), { loading });
const AccountSettings = dynamic(() => import('../features/social/profile').then(m => m.AccountSettings), { loading });
const FriendList = dynamic(() => import('../features/social/friend').then(m => m.FriendList), { loading });
const FriendDetail = dynamic(() => import('../features/social/friend').then(m => m.FriendDetail), { loading });

const pages = [
  { id: 'home', label: 'Home', icon: House, href: '/' },
  { id: 'social', label: 'Social', icon: UsersRound, href: '/?view=social' },
  { id: 'activity', label: 'Activity', icon: History, href: '/?view=activity' },
  { id: 'personal', label: 'Personal', icon: Wallet, href: '/?view=personal' },
];
// Account settings stay reachable from the profile link in the header and sidebar.
const views = [...pages, { id: 'you', label: 'You', icon: CircleUserRound, href: '/?view=you' }];

type Modal = { kind: 'New group' | 'Account' | 'Remove sample groups' }
  | { kind: 'Add member' | 'Group permissions' | 'Group settings' | 'Delete group'; group: Group }
  | { kind: 'Remove member'; group: Group; memberId: string }
  | { kind: 'Delete account' }
  | { kind: 'Group invite'; group: Group; memberId: string }
  | { kind: 'Add expense'; group: Group; repeat?: Expense; onPosted?: () => void }
  | { kind: 'Edit expense'; group: Group; expense: Expense }
  | { kind: 'Void expense'; group: Group; expense: Expense }
  | { kind: 'Change settlement route'; group: Group }
  | { kind: 'Record payment'; group: Group; payment: Payment }
  | { kind: 'Record earlier payment'; group: Group; beforeExpenseId: string }
  | { kind: 'Void payment'; group: Group; payment: PaymentEntry }
  | { kind: 'Details'; group: Group; entry: Entry }
  | { kind: 'New record'; direction: PersonalEntry['direction'] }
  | { kind: 'Record details'; entry: PersonalEntry }
  | { kind: 'Edit record'; entry: PersonalEntry }
  | { kind: 'Delete record'; entry: PersonalEntry };

function Frame({ children, view, contentKey, add, addLabel, profile, shared }: {
  children: ReactNode; view: string; contentKey: string; add?: () => void; addLabel: string;
  profile: string; shared: boolean;
}) {
  const profileHref = view === 'you' ? '/' : '/?view=you';
  const profileLabel = view === 'you' ? 'Back to home' : shared ? 'Shared profile' : 'Local profile';
  return <div className="shell">
    <a className="skip" href="#content">Skip to content</a>
    <aside className="sidebar">
      <Link href="/"><Logo/></Link>
      <nav className="main-nav" aria-label="Main">{pages.map(({ id, href, icon: Icon, label }) =>
        <Link key={id} href={href} aria-current={view === id ? 'page' : undefined}><Icon size={21}/>{label}</Link>)}
        <button className="quick-add" onPointerEnter={warmSheet} onFocus={warmSheet} aria-label={addLabel} disabled={!add} onClick={add}><Plus size={27}/></button>
      </nav>
      <Link href={profileHref} aria-label={profileLabel} className="profile"><Avatar name={profile}/><span className="row-content"><strong>{profile}</strong><small>{shared ? 'Shared groups' : 'Local preview'}</small></span><ChevronRight size={17}/></Link>
    </aside>
    <header className="mobile-head"><Link href="/"><Logo/></Link><Link aria-label={profileLabel} href={profileHref}><Avatar name={profile}/></Link></header>
    <main id="content" key={contentKey} className="page-enter">{children}</main>
  </div>;
}

function Workspace({ shared, provider, logOut, hasEmail }: {
  shared?: SharedClient; provider?: SupabaseClient; logOut?: (everywhere?: boolean) => Promise<void>; hasEmail?: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const { query, save, saving, refresh, syncStatus, offline, pending, queueError, flushQueue } = useLedger(
    id => router.push(`/?group=${id}`), shared, provider);
  const [requestedModal, open] = useState<Modal | null>(null);
  const token = useInviteLink();
  const friendToken = useFriendInviteLink();
  const [friendAlreadyAdded, setFriendAlreadyAdded] = useState(false);
  const showFriendAlreadyAdded = useCallback(() => setFriendAlreadyAdded(true), []);
  useEffect(() => {
    if (!shared) return;
    // Register before anyone opens a conversation so peers can send while we're away.
    // Chat retries registration and surfaces failures without blocking ledger access.
    let active = true;
    void import('../client/device-chat').then(({ registerDevice }) => {
      if (active) return registerDevice(shared.social);
    }).catch(() => {});
    return () => { active = false; };
  }, [shared]);
  if (query.isError && (!shared || !query.data)) return <div className="notice" role="alert"><h1>Couldn’t load your groups</h1>
    <p>{shared ? 'Check your connection and retry. No preview data was loaded.' : 'Check this browser’s storage permissions. Your saved data hasn’t been replaced.'}</p>
    <button className="primary" onClick={refresh}>Retry</button>
    {logOut && <button className="secondary" onClick={() => void logOut()}>Sign out</button>}</div>;
  if (!query.data) return <Loading/>;
  const { groups, profile } = query.data;
  const group = groups.find(g => g.id === params.get('group'));
  const modalGroup = requestedModal && 'group' in requestedModal ? groups.find(g => g.id === requestedModal.group.id) : undefined;
  const personalModal = requestedModal && 'entry' in requestedModal && !('group' in requestedModal) ? requestedModal : null;
  const personalEntry = personalModal ? query.data.personal.find(item => item.id === personalModal.entry.id) : undefined;
  const modal = requestedModal && (!('group' in requestedModal) || modalGroup) && (!personalModal || personalEntry)
    ? requestedModal : null;
  const detailEntry = modal?.kind === 'Details'
    ? modalGroup?.entries.find(entry => entry.id === modal.entry.id) ?? modal.entry : undefined;
  const requestedView = params.get('view');
  const view = requestedView === 'groups' ? 'social' : requestedView;
  const page = views.find(item => item.id === (group ? 'social' : view)) ?? pages[0];
  const tab = params.get('tab');
  const socialTab = tab === 'friends' ? 'friends' : 'groups';
  const friendKey = params.get('friend') ?? '';
  const directMessage = page.id === 'social' && socialTab === 'friends' && !!friendKey;
  const create = () => open({ kind: 'New group' });
  const personalUnavailable = page.id === 'personal' && query.data.personalEnabled === false;
  const addRecord = (direction: PersonalEntry['direction']) => open({ kind: 'New record', direction });
  const add = () => page.id === 'personal' ? addRecord('spent')
    : groups.length ? open({ kind: 'Add expense', group: group ?? groups[0] }) : create();
  const inspect = (group: Group, entry: Entry) => open({ kind: 'Details', group, entry });
  const submit: Save = async command => {
    await save(command);
    if (command.type === 'deleteGroup') {
      if (!shared) updateSchedule(preferencesKey(), current => ({
        ...current, drafts: current.drafts.filter(draft => draft.groupId !== command.groupId),
      }));
      router.replace('/?view=groups');
    }
    if (command.type === 'addExpense' && modal?.kind === 'Add expense') modal.onPosted?.();
    open(null);
  };
  const attachmentClient = shared ? shared.attachments : previewAttachments;
  const canAttach = query.data.attachmentsEnabled !== false;
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  const addLabel = page.id === 'personal' ? 'Add record' : groups.length ? 'Add expense' : 'New group';
  const contentKey = `${page.id}:${group?.id ?? ''}:${tab ?? ''}:${friendKey}`;
  return <Frame view={page.id} contentKey={contentKey} profile={profile} add={personalUnavailable ? undefined : add} addLabel={addLabel} shared={!!shared}>
    {shared && <NewGroupNotice groups={groups}/>}
    <ScheduleAlerts groups={groups} personal={query.data.personal} accountId={shared?.accountId} client={shared}/>
    <ExpenseUpdates groups={groups} inspect={inspect} all={page.id === 'activity'}/>
    {shared && friendAlreadyAdded && !friendToken && <div className="notice">
      <span role="status">Friend already added.</span>
      <button className="text-action" onClick={() => setFriendAlreadyAdded(false)}>Dismiss</button>
    </div>}
    {shared && (query.isError || syncStatus === 'failed' || offline || pending > 0 || queueError) && <div className="notice" role="status">
      {query.isError ? 'Couldn’t refresh. Showing the last confirmed ledger.'
        : offline ? 'Offline. Showing the last confirmed ledger.' : null}
      {syncStatus === 'failed' && !offline && <span> Live updates disconnected. Checking for changes until reconnected.</span>}
      {pending > 0 && <span> {pending} queued {pending === 1 ? 'change is' : 'changes are'} saved on this device and will sync when you reconnect.</span>}
      {queueError && <span role="alert"> {queueError}</span>}
      {offline && query.isFetching && <span> Reconnecting…</span>}
      <button className="text-action" onClick={() => { void flushQueue(); refresh(); }}>
        {offline || pending > 0 ? 'Sync now' : 'Refresh now'}
      </button>
    </div>}
    {group ? <GroupDetail group={group} tab={tab === 'balances' || tab === 'members' ? tab : 'expenses'}
      client={shared} refresh={refresh}
      permissions={() => open({ kind: 'Group permissions', group })}
      addMember={() => open({ kind: 'Add member', group })} addExpense={add} inspect={inspect}
      settings={() => open({ kind: 'Group settings', group })}
      manageInvite={shared ? memberId => open({ kind: 'Group invite', group, memberId }) : undefined}
      removeMember={member => open({ kind: 'Remove member', group, memberId: member })}
      changeRoute={() => open({ kind: 'Change settlement route', group })}
      recordEarlier={beforeExpenseId => open({ kind: 'Record earlier payment', group, beforeExpenseId })}
      pay={payment => open({ kind: 'Record payment', group, payment })}/> : shared && params.has('group') ?
      <section className="notice"><h1>Group unavailable</h1><p>This group doesn’t exist or isn’t shared with this account.</p>
        <Link className="text-action" href="/?view=groups">All groups</Link></section> : <>
      {!directMessage && <header className="page-head">
        <div className="grow min-w-0">
          {page.id === 'home' && <p className="date">{today}</p>}
          <h1>{page.id === 'home' ? `Hi, ${profile.split(' ')[0]}` : page.label}</h1>
        </div>
        {page.id !== 'you' && <div className="actions" onPointerEnter={warmSheet} onFocus={warmSheet}>
          {(page.id === 'social' || (page.id === 'home' && !!groups.length)) && <button className="secondary" onClick={create}><Plus/>New group</button>}
          {page.id === 'personal' && !personalUnavailable && <button className="primary desktop-add" onClick={add}><Plus/>Add record</button>}
          {page.id !== 'personal' && !!groups.length && <button className="primary desktop-add" onClick={add}><Plus/>Add expense</button>}
        </div>}
      </header>}
      {shared && !!query.data.groupInvites?.length && (page.id === 'home' || page.id === 'social') &&
        <GroupInvitations invites={query.data.groupInvites} client={shared} refresh={refresh}/>}
      {page.id === 'you' ? <section className="profile-panel">
        <YouAccount client={shared?.social} profile={profile} onEdit={() => open({ kind: 'Account' })}/>
        <InstallApp/>
        <h2><MonitorSmartphone size={21}/> {shared ? 'Shared groups' : 'Local preview'}</h2>
        {shared ? <><p>Your groups sync to signed-in devices. Only linked members can see a shared group.</p>
          {hasEmail && <PasswordSettings/>}
          <button className="secondary" onClick={() => void logOut?.()}>Sign out</button>
          <button className="secondary" onClick={() => void logOut?.(true)}>Log out everywhere</button>
          <button className="secondary danger" onClick={() => open({ kind: 'Delete account' })}>Delete account</button></> : <>
          <p>Changes stay in this browser. There’s no sign-in or sharing yet. Clearing site data will erase your changes.</p>
          {groups.some(g => g.sample) && <button className="secondary" onClick={() => open({ kind: 'Remove sample groups' })}>Remove sample groups</button>}
        </>}
      </section> : personalUnavailable ? <section className="notice" aria-label="Personal records unavailable">
        <h2>Personal records need a server update</h2>
        <p>Private storage isn’t set up yet. Your group expenses are still available.</p>
        <button className="secondary" disabled={query.isFetching} onClick={refresh}>
          {query.isFetching ? 'Checking…' : 'Check again'}
        </button>
      </section> : page.id === 'personal' ? <PersonalLedger personal={query.data.personal} add={addRecord}
        inspect={entry => open({ kind: 'Record details', entry })} groups={groups} accountId={shared?.accountId}
        client={shared}
        repeat={(group, expense, onPosted) => open({ kind: 'Add expense', group, repeat: expense, onPosted })}/> : page.id === 'home' && !groups.length ? <section className="notice"><h2>Who are you splitting with?</h2>
        <p>Create a group for your trip, home or next dinner.</p><button className="primary" onClick={create}><Plus/>Create your first group</button></section> : <>
        {page.id === 'home' && <>
          <Summary groups={groups} client={shared?.social}/>
          <div className="columns overview">
            <section><div className="section-head"><h2>Your groups</h2><Link className="text-action" aria-label="View all groups" href="/?view=groups">View all <ArrowRight/></Link></div>
              <GroupList groups={groups.slice(0, 4)}/></section>
            <section><div className="section-head"><h2>Recent activity</h2><Link className="text-action" aria-label="View all activity" href="/?view=activity">View all <ArrowRight/></Link></div>
              <Activity groups={groups} inspect={inspect} limit={5}/></section>
          </div>
        </>}
        {page.id === 'social' && <>
          {!directMessage && <nav className="tabs social-tabs" aria-label="Social sections">
            {[
              { id: 'groups', label: 'Groups', href: '/?view=social&tab=groups' },
              { id: 'friends', label: 'Friends', href: '/?view=social&tab=friends' },
            ].map(item => <Link key={item.id} href={item.href} scroll={false}
              aria-current={socialTab === item.id ? 'page' : undefined}>{item.label}</Link>)}
          </nav>}
          {socialTab === 'groups'
            ? groups.length ? <GroupList groups={groups}/>
              : <div className="empty items-center">No groups yet. <button className="text-action" onClick={create}>Create a group</button></div>
            : friendKey
              ? <FriendDetail client={shared?.social} groups={groups} friendKey={friendKey}/>
              : <FriendList client={shared?.social} groups={groups}/>}
        </>}
        {page.id === 'activity' && <Insights groups={groups} personal={query.data.personal} inspect={inspect}/>}
        {groups.some(g => g.sample) && <p className="sample-note">Local preview · <Link href="/?view=you">Manage sample groups</Link></p>}
      </>}
    </>}
    {shared && token && <ClaimInvite key={token} client={shared} token={token} joined={() => {
      clearInviteLink(); open(null); refresh(); router.replace('/?view=groups');
    }}/>}
    {shared && friendToken && !token && <AcceptFriendInvite key={friendToken} client={shared.social} token={friendToken}
      alreadyAdded={showFriendAlreadyAdded} joined={() => {
        setFriendAlreadyAdded(false); open(null); router.replace('/?view=social&tab=friends');
      }}/>}
    {modal && !(shared && token) && <Sheet key={modal.kind} title={modal.kind} busy={saving} close={() => open(null)}>
      {modal.kind === 'New group' && <NewGroup profile={profile} save={submit} groups={groups} client={shared?.social}/>}
      {modal.kind === 'Account' && <AccountSettings client={shared?.social} profile={profile} save={save} onDone={() => open(null)}/>}
      {modal.kind === 'Add member' && modalGroup && <NewMember group={modalGroup} save={submit} groups={groups} client={shared?.social}/>}
      {(modal.kind === 'Group settings' || modal.kind === 'Group permissions' || modal.kind === 'Delete group') && modalGroup && (
        modal.group.revision !== modalGroup.revision
          ? <p className="sheet-body" role="alert">This group changed. Close and reopen settings to review the latest details.</p>
          : modal.kind === 'Group permissions' ? <MemberAccess group={modalGroup} save={submit}/>
          : modal.kind === 'Delete group' ? <DeleteGroup group={modalGroup} save={submit} cancel={() => open(null)}/>
          : <GroupSettings group={modalGroup} save={submit}
            permissions={shared ? () => open({ kind: 'Group permissions', group: modalGroup }) : undefined}
            remove={() => open({ kind: 'Delete group', group: modalGroup })}/>
      )}
      {modal.kind === 'Remove member' && modalGroup && <Form label="Remove member" submit={() => submit({
        type: 'removeMember', groupId: modalGroup.id, revision: modalGroup.revision, memberId: modal.memberId,
      })}>
        <p>Remove {who(modalGroup, modal.memberId)} from {modalGroup.name}? Their past entries stay in the history.</p>
        <p className="hint">A member with a nonzero balance must be settled first. Their invite link is revoked.</p>
      </Form>}
      {modal.kind === 'Delete account' && shared && <Form label="Delete account" submit={async () => {
        await shared.deleteAccount();
        open(null);
        await logOut?.();
      }}>
        <p>Delete your account and all private data stored for it? This removes your personal records, solo groups, profile and chat data. It can’t be undone.</p>
        <p className="hint">Leave any group shared with other people and settle open balances before deleting your account.</p>
      </Form>}
      {modal.kind === 'Group invite' && shared && modalGroup?.inviteSlots?.includes(modal.memberId) &&
        <ManageInvite group={modalGroup} memberId={modal.memberId} client={shared} refresh={refresh}/>}
      {modal.kind === 'Group invite' && !modalGroup?.inviteSlots?.includes(modal.memberId) && <p className="p-4">This slot is no longer available.</p>}
      {modal.kind === 'Add expense' && <ExpenseForm groups={groups} initial={modalGroup ?? modal.group} save={submit} repeat={modal.repeat}
        upload={attachmentClient.upload} canAttach={canAttach}/>}
      {modal.kind === 'Edit expense' && <ExpenseForm groups={groups} initial={modalGroup ?? modal.group} save={submit} editing={modal.expense}
        upload={attachmentClient.upload} canAttach={canAttach}/>}
      {modal.kind === 'Void expense' && <VoidExpense group={modalGroup ?? modal.group} expense={modal.expense} save={submit}/>}
      {modal.kind === 'Change settlement route' && modalGroup?.ownerId === modalGroup?.viewerId &&
        <RouteConfirmation group={modal.group} save={submit}/>}
      {modal.kind === 'Record payment' && <PaymentForm group={modal.group} payment={modal.payment} save={submit}/>}
      {modal.kind === 'Record earlier payment' &&
        <EarlierPaymentForm group={modal.group} initialCutoff={modal.beforeExpenseId} save={submit}/>}
      {modal.kind === 'Void payment' && <VoidPayment group={modalGroup ?? modal.group} payment={modal.payment} save={submit}/>}
      {modal.kind === 'Details' && detailEntry && <EntryDetail group={modalGroup ?? modal.group} entry={detailEntry}
        edit={expense => open({ kind: 'Edit expense', group: modal.group, expense })}
        voidEntry={expense => open({ kind: 'Void expense', group: modal.group, expense })}
        voidPayment={payment => open({ kind: 'Void payment', group: modal.group, payment })}
        recordEarlier={beforeExpenseId => open({ kind: 'Record earlier payment', group: modalGroup ?? modal.group, beforeExpenseId })}
        readAttachment={attachmentClient.read}
        toggleSharePaid={(expense, { from, to, id: paymentId }, paid) => save({ type: 'setExpenseSharePaid', groupId: modal.group.id,
          revision: (modalGroup ?? modal.group).revision, id: expense.id, version: expense.version, from, to, paid, paymentId })}
        togglePaid={(target, expense, guestId, paid) => save({ type: 'setGuestPaid', groupId: target.id,
          revision: target.revision, id: expense.id, version: expense.version, guestId, paid })}/>}
      {modal.kind === 'New record' && <PersonalForm initialDirection={modal.direction} save={submit}/>}
      {modal.kind === 'Record details' && personalEntry && <RecordDetail entry={personalEntry} save={submit}
        edit={() => open({ kind: 'Edit record', entry: personalEntry })}
        remove={() => open({ kind: 'Delete record', entry: personalEntry })}/>}
      {modal.kind === 'Edit record' && personalEntry && <PersonalForm entry={modal.entry} save={submit}/>}
      {modal.kind === 'Delete record' && personalEntry && <DeleteRecord entry={modal.entry} save={submit}/>}
      {modal.kind === 'Remove sample groups' && <Form label="Remove samples" submit={() => submit({ type: 'removeSamples' })}>
        <p>Remove {groups.filter(g => g.sample).map(g => g.name).join(', ')}? Groups you created or added to will stay.</p>
      </Form>}
    </Sheet>}
  </Frame>;
}

function Loading() {
  return <div className="shell loading" role="status">
    <div className="sidebar" aria-hidden="true"><Logo/></div>
    <div className="mobile-head" aria-hidden="true"><Logo/></div>
    <div className="loading-content">
      <div className="page-head">Loading your groups…</div>
      <div className="loading-card" aria-hidden="true"/>
    </div>
  </div>;
}

export default function WorkspacePage({ sharedEnabled }: { sharedEnabled: boolean }) {
  const [client] = useState(() => new QueryClient());
  if (sharedEnabled) return <Suspense fallback={<Loading/>}>
    <SharedWorkspace Workspace={Workspace}/>
  </Suspense>;
  return <QueryClientProvider client={client}><Suspense fallback={<Loading/>}><Workspace/></Suspense></QueryClientProvider>;
}
