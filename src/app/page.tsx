'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ArrowRight, ChevronRight, CircleUserRound, History, House, MonitorSmartphone, Plus, UsersRound } from 'lucide-react';
import { useLedger } from '../client/use-ledger';
import type { Entry, Expense, Group, Payment, Save } from '../contracts/ledger';
import { Activity, EntryDetail } from '../features/activity/list';
import { PaymentForm } from '../features/balances/payment';
import { ExpenseForm } from '../features/expenses/form';
import { GroupDetail } from '../features/groups/detail';
import { NewGroup, NewMember, Rename } from '../features/groups/forms';
import { GroupList, Summary } from '../features/home/overview';
import { Avatar, Logo, Sheet } from '../ui/elements';
import { Form } from '../ui/form';

const pages = [
  { id: 'home', label: 'Home', icon: House, href: '/' },
  { id: 'groups', label: 'Groups', icon: UsersRound, href: '/?view=groups' },
  { id: 'activity', label: 'Activity', icon: History, href: '/?view=activity' },
  { id: 'you', label: 'You', icon: CircleUserRound, href: '/?view=you' },
];

type Modal = { kind: 'New group' | 'Change name' | 'Remove sample groups' }
  | { kind: 'Add member'; group: Group }
  | { kind: 'Add expense'; group: Group; repeat?: Expense }
  | { kind: 'Record payment'; group: Group; payment: Payment }
  | { kind: 'Details'; group: Group; entry: Entry };

function Frame({ children, view, add, profile, hasGroups }: {
  children: ReactNode; view: string; add: () => void; profile: string; hasGroups: boolean;
}) {
  return <div className="shell">
    <a className="skip" href="#content">Skip to content</a>
    <aside className="sidebar">
      <Link href="/"><Logo/></Link>
      <nav className="main-nav" aria-label="Main">{pages.map(({ id, href, icon: Icon, label }) =>
        <Link key={id} href={href} aria-current={view === id ? 'page' : undefined}><Icon size={21}/>{label}</Link>)}
        <button className="quick-add" aria-label={hasGroups ? 'Add expense' : 'New group'} onClick={add}><Plus size={27}/></button>
      </nav>
      <Link href="/?view=you" className="profile"><Avatar name={profile}/><span className="row-content"><strong>{profile}</strong><small>Local preview</small></span><ChevronRight size={17}/></Link>
    </aside>
    <header className="mobile-head"><Link href="/"><Logo/></Link><Link aria-label="Local profile" href="/?view=you"><Avatar name={profile}/></Link></header>
    <main id="content">{children}</main>
  </div>;
}

function Workspace() {
  const params = useSearchParams();
  const router = useRouter();
  const { query, save, saving } = useLedger(id => router.push(`/?group=${id}`));
  const [modal, open] = useState<Modal | null>(null);
  if (query.isError) return <div className="notice" role="alert"><h1>Couldn’t load your groups</h1>
    <p>Check this browser’s storage permissions. Your saved data hasn’t been replaced.</p>
    <button className="primary" onClick={() => query.refetch()}>Retry</button></div>;
  if (!query.data) return <Loading/>;
  const { groups, profile } = query.data;
  const group = groups.find(g => g.id === params.get('group'));
  const page = pages.find(item => item.id === (group ? 'groups' : params.get('view'))) ?? pages[0];
  const tab = params.get('tab');
  const create = () => open({ kind: 'New group' });
  const add = () => groups.length ? open({ kind: 'Add expense', group: group ?? groups[0] }) : create();
  const inspect = (group: Group, entry: Entry) => open({ kind: 'Details', group, entry });
  const submit: Save = async command => { await save(command); open(null); };
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return <Frame view={page.id} profile={profile} add={add} hasGroups={!!groups.length}>
    {group ? <GroupDetail group={group} tab={tab === 'balances' || tab === 'members' ? tab : 'expenses'}
      addMember={() => open({ kind: 'Add member', group })} addExpense={add} inspect={inspect}
      pay={payment => open({ kind: 'Record payment', group, payment })}/> : <>
      <header className="page-head">
        <div className="grow min-w-0">
          {page.id === 'home' && <p className="date">{today}</p>}
          <h1>{page.id === 'home' ? `Hi, ${profile.split(' ')[0]}` : page.label}</h1>
        </div>
        {page.id !== 'you' && <div className="actions">
          {(page.id === 'groups' || page.id === 'home') && !!groups.length && <button className="secondary" onClick={create}><Plus/>New group</button>}
          {!!groups.length && <button className="primary desktop-add" onClick={add}><Plus/>Add expense</button>}
        </div>}
      </header>
      {page.id === 'you' ? <section className="profile-panel">
        <div className="panel"><button className="row" onClick={() => open({ kind: 'Change name' })}>
          <Avatar name={profile}/><span className="row-content"><strong>{profile}</strong><small>Change display name</small></span><ChevronRight/>
        </button></div>
        <h2><MonitorSmartphone size={21}/> Local preview</h2>
        <p>Changes stay in this browser. There’s no sign-in or sharing yet. Clearing site data will erase your changes.</p>
        {groups.some(g => g.sample) && <button className="secondary" onClick={() => open({ kind: 'Remove sample groups' })}>Remove sample groups</button>}
      </section> : !groups.length ? <section className="notice"><h2>Who are you splitting with?</h2>
        <p>Create a group for your trip, home or next dinner.</p><button className="primary" onClick={create}><Plus/>Create your first group</button></section> : <>
        {page.id === 'home' && <>
          <Summary groups={groups}/>
          <div className="columns overview">
            <section><div className="section-head"><h2>Your groups</h2><Link className="text-action" href="/?view=groups">View all <ArrowRight/></Link></div>
              <GroupList groups={groups.slice(0, 4)}/></section>
            <section><div className="section-head"><h2>Recent activity</h2><Link className="text-action" href="/?view=activity">View all <ArrowRight/></Link></div>
              <Activity groups={groups} inspect={inspect} limit={5}/></section>
          </div>
        </>}
        {page.id === 'groups' && <GroupList groups={groups}/>}
        {page.id === 'activity' && <Activity groups={groups} inspect={inspect}/>}
        {groups.some(g => g.sample) && <p className="sample-note">Local preview · <Link href="/?view=you">Manage sample groups</Link></p>}
      </>}
    </>}
    {modal && <Sheet key={modal.kind} title={modal.kind} busy={saving} close={() => open(null)}>
      {modal.kind === 'New group' && <NewGroup profile={profile} save={submit}/>}
      {modal.kind === 'Change name' && <Rename profile={profile} save={submit}/>}
      {modal.kind === 'Add member' && <NewMember group={modal.group} save={submit}/>}
      {modal.kind === 'Add expense' && <ExpenseForm groups={groups} initial={modal.group} save={submit} repeat={modal.repeat}/>}
      {modal.kind === 'Record payment' && <PaymentForm group={modal.group} payment={modal.payment} save={submit}/>}
      {modal.kind === 'Details' && <EntryDetail group={modal.group} entry={modal.entry} repeat={repeat => open({ kind: 'Add expense', group: modal.group, repeat })}/>}
      {modal.kind === 'Remove sample groups' && <Form label="Remove samples" submit={() => submit({ type: 'removeSamples' })}>
        <p>Remove {groups.filter(g => g.sample).map(g => g.name).join(', ')}? Groups you created or added to will stay.</p>
      </Form>}
    </Sheet>}
  </Frame>;
}

function Loading() {
  return <div role="status" className="notice"><Logo/>Loading your groups…</div>;
}

export default function Page() {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}><Suspense fallback={<Loading/>}><Workspace/></Suspense></QueryClientProvider>;
}
