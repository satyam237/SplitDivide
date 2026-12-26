'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ArrowRight, ChevronRight, CircleUserRound, History, House, MonitorSmartphone, Plus, UsersRound } from 'lucide-react';
import { shared, SignedOut } from '../client/shared';
import { useLedger } from '../client/use-ledger';
import type { Entry, Expense, Group, Member, Payment, Save } from '../contracts/ledger';
import { ExpenseUpdates } from '../features/activity/updates';
import { Activity, EntryDetail } from '../features/activity/list';
import { PaymentForm } from '../features/balances/payment';
import { ExpenseForm } from '../features/expenses/form';
import { GroupDetail } from '../features/groups/detail';
import { NewGroup, NewMember } from '../features/groups/forms';
import { GroupList, Summary } from '../features/home/overview';
import { Avatar, Logo, Sheet, warmSheet } from '../ui/elements';
import { Form } from '../ui/form';

// The dashboard and group list don't need profile storage or the chat client.
const loading = () => <p role="status" className="hint">Loading…</p>;
const SignIn = dynamic(() => import('../features/identity').then(m => m.SignIn), { loading });
const SharedAccount = dynamic(() => import('../features/identity/sharing').then(m => m.SharedAccount), { loading });
const InviteMember = dynamic(() => import('../features/identity/sharing').then(m => m.InviteMember), { loading });
const YouAccount = dynamic(() => import('../features/social/profile').then(m => m.YouAccount), { loading });
const AccountSettings = dynamic(() => import('../features/social/profile').then(m => m.AccountSettings), { loading });
const FriendList = dynamic(() => import('../features/social/friend').then(m => m.FriendList), { loading });
const FriendDetail = dynamic(() => import('../features/social/friend').then(m => m.FriendDetail), { loading });

const pages = [
  { id: 'home', label: 'Home', icon: House, href: '/' },
  { id: 'social', label: 'Social', icon: UsersRound, href: '/?view=social' },
  { id: 'activity', label: 'Activity', icon: History, href: '/?view=activity' },
  { id: 'you', label: 'You', icon: CircleUserRound, href: '/?view=you' },
];

type Modal = { kind: 'New group' | 'Account' | 'Remove sample groups' }
  | { kind: 'Add member'; group: Group }
  | { kind: 'Invite member'; group: Group; member: Member }
  | { kind: 'Add expense'; group: Group; repeat?: Expense }
  | { kind: 'Record payment'; group: Group; payment: Payment }
  | { kind: 'Details'; groupId: string; entryId: string }
  | { kind: 'Edit expense'; group: Group; expense: Expense };

function Frame({ children, view, add, profile, hasGroups }: {
  children: ReactNode; view: string; add: () => void; profile: string; hasGroups: boolean;
}) {
  return <div className="shell">
    <a className="skip" href="#content">Skip to content</a>
    <aside className="sidebar">
      <Link href="/"><Logo/></Link>
      <nav className="main-nav" aria-label="Main">{pages.map(({ id, href, icon: Icon, label }) =>
        <Link key={id} href={href} aria-current={view === id ? 'page' : undefined}><Icon size={21}/>{label}</Link>)}
        <button className="quick-add" onPointerEnter={warmSheet} onFocus={warmSheet} aria-label={hasGroups ? 'Add expense' : 'New group'} onClick={add}><Plus size={27}/></button>
      </nav>
      <Link href="/?view=you" className="profile"><Avatar name={profile}/><span className="row-content"><strong>{profile}</strong><small>{shared ? 'Shared groups' : 'Local preview'}</small></span><ChevronRight size={17}/></Link>
    </aside>
    <header className="mobile-head"><Link href="/"><Logo/></Link><Link aria-label={shared ? 'Profile' : 'Local profile'} href="/?view=you"><Avatar name={profile}/></Link></header>
    <main id="content">{children}</main>
  </div>;
}

function Workspace() {
  const params = useSearchParams();
  const router = useRouter();
  const { query, save, saving } = useLedger(id => router.push(`/?group=${id}`));
  const [modal, open] = useState<Modal | null>(null);
  if (query.error instanceof SignedOut) return <main><SignIn onSignedIn={() => window.location.reload()}/></main>;
  if (query.isError && (!shared || !query.data)) return <div className="notice" role="alert"><h1>Couldn’t load your groups</h1>
    <p>{shared ? 'Check your connection and try again.' : 'Check this browser’s storage permissions. Your saved data hasn’t been replaced.'}</p>
    <button className="primary" onClick={() => query.refetch()}>Retry</button></div>;
  if (!query.data) return <Loading/>;
  const { groups, profile } = query.data;
  const group = groups.find(g => g.id === params.get('group'));
  const requestedView = params.get('view');
  const view = requestedView === 'groups' ? 'social' : requestedView;
  const page = pages.find(item => item.id === (group ? 'social' : view)) ?? pages[0];
  const tab = params.get('tab');
  const socialTab = tab === 'friends' ? 'friends' : 'groups';
  const friendKey = params.get('friend') ?? '';
  const create = () => open({ kind: 'New group' });
  const add = () => groups.length ? open({ kind: 'Add expense', group: group ?? groups[0] }) : create();
  const inspect = (group: Group, entry: Entry) => open({ kind: 'Details', groupId: group.id, entryId: entry.id });
  const inspected = modal?.kind === 'Details' ? groups.find(g => g.id === modal.groupId) : undefined;
  const entry = modal?.kind === 'Details' ? inspected?.entries.find(e => e.id === modal.entryId) : undefined;
  const submit: Save = async command => { await save(command); open(null); };
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return <Frame view={page.id} profile={profile} add={add} hasGroups={!!groups.length}>
    {shared && query.isError && <p className="warning" role="alert">Couldn’t refresh. Balances may be out of date.</p>}
    <ExpenseUpdates groups={groups} inspect={inspect} all={page.id === 'activity'}/>
    {group ? <GroupDetail group={group} tab={tab === 'balances' || tab === 'members' ? tab : 'expenses'}
      invite={member => open({ kind: 'Invite member', group, member })}
      addMember={() => open({ kind: 'Add member', group })} addExpense={add} inspect={inspect}
      pay={payment => open({ kind: 'Record payment', group, payment })}/> : <>
      <header className="page-head">
        <div className="grow min-w-0">
          {page.id === 'home' && <p className="date">{today}</p>}
          <h1>{page.id === 'home' ? `Hi, ${profile.split(' ')[0]}` : page.label}</h1>
        </div>
        {page.id !== 'you' && <div className="actions" onPointerEnter={warmSheet} onFocus={warmSheet}>
          {(page.id === 'social' || page.id === 'home') && !!groups.length && <button className="secondary" onClick={create}><Plus/>New group</button>}
          {!!groups.length && <button className="primary desktop-add" onClick={add}><Plus/>Add expense</button>}
        </div>}
      </header>
      {page.id === 'you' && shared ? <SharedAccount profile={profile} save={save}/> :
      page.id === 'you' ? <section className="profile-panel">
        <YouAccount profile={profile} onEdit={() => open({ kind: 'Account' })}/>
        <h2><MonitorSmartphone size={21}/> Local preview</h2>
        <p>Changes stay in this browser. There’s no sign-in or sharing yet. Clearing site data will erase your changes.</p>
        {groups.some(g => g.sample) && <button className="secondary" onClick={() => open({ kind: 'Remove sample groups' })}>Remove sample groups</button>}
      </section> : !groups.length ? <section className="notice"><h2>Who are you splitting with?</h2>
        <p>Create a group for your trip, home or next dinner.</p>
        {shared && <Link className="text-action" href="/?view=you">Join with an invitation code</Link>}<button className="primary" onClick={create}><Plus/>Create your first group</button></section> : <>
        {page.id === 'home' && <>
          <Summary groups={groups}/>
          <div className="columns overview">
            <section><div className="section-head"><h2>Your groups</h2><Link className="text-action" aria-label="View all groups" href="/?view=social">View all <ArrowRight/></Link></div>
              <GroupList groups={groups.slice(0, 4)}/></section>
            <section><div className="section-head"><h2>Recent activity</h2><Link className="text-action" aria-label="View all activity" href="/?view=activity">View all <ArrowRight/></Link></div>
              <Activity groups={groups} inspect={inspect} limit={5}/></section>
          </div>
        </>}
        {page.id === 'social' && shared && <GroupList groups={groups}/>}
        {page.id === 'social' && !shared && <>
          <nav className="tabs social-tabs" aria-label="Social sections">
            {[
              { id: 'groups', label: 'Groups', href: '/?view=social&tab=groups' },
              { id: 'friends', label: 'Friends', href: '/?view=social&tab=friends' },
            ].map(item => <Link key={item.id} href={item.href} scroll={false}
              aria-current={socialTab === item.id ? 'page' : undefined}>{item.label}</Link>)}
          </nav>
          {socialTab === 'groups'
            ? <GroupList groups={groups}/>
            : friendKey
              ? <FriendDetail groups={groups} friendKey={friendKey}/>
              : <FriendList groups={groups}/>}
        </>}
        {page.id === 'activity' && <Activity groups={groups} inspect={inspect}/>}
        {groups.some(g => g.sample) && <p className="sample-note">Local preview · <Link href="/?view=you">Manage sample groups</Link></p>}
      </>}
    </>}
    {modal && <Sheet key={modal.kind} title={modal.kind} busy={saving} close={() => open(null)}>
      {modal.kind === 'New group' && <NewGroup profile={profile} save={submit}/>}
      {modal.kind === 'Account' && <AccountSettings profile={profile} save={save} onDone={() => open(null)}/>}
      {modal.kind === 'Invite member' && <InviteMember group={modal.group} member={modal.member}/>}
      {modal.kind === 'Add member' && <NewMember group={modal.group} save={submit}/>}
      {modal.kind === 'Add expense' && <ExpenseForm groups={groups} initial={modal.group} save={submit} repeat={modal.repeat}/>}
      {modal.kind === 'Record payment' && <PaymentForm group={modal.group} payment={modal.payment} save={submit}
        stale={groups.find(g => g.id === modal.group.id)?.revision !== modal.group.revision}/>}
      {modal.kind === 'Edit expense' && <ExpenseForm groups={groups} initial={modal.group} save={submit} edit={modal.expense}/>}
      {modal.kind === 'Details' && (inspected && entry ? <EntryDetail group={inspected} entry={entry}
        pay={payment => open({ kind: 'Record payment', group: inspected, payment })}
        edit={expense => open({ kind: 'Edit expense', group: inspected, expense })}
        repeat={repeat => open({ kind: 'Add expense', group: inspected, repeat })}/> :
        <p role="alert" className="sheet-body">This entry is no longer available.</p>)}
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

export default function Page() {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}><Suspense fallback={<Loading/>}><Workspace/></Suspense></QueryClientProvider>;
}
