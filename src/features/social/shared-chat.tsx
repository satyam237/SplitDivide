'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock, Send, ShieldCheck } from 'lucide-react';
import type { OutboundMessage, SocialClient } from '../../contracts/messaging';
import { openMessages, registerDevice, sealMessage, type ChatLine } from '../../client/device-chat';
import { SyncError } from '../../client/shared';

type Props = { client: SocialClient; peerId: string; friendName: string };

// Both the draft and decrypted history belong to this account and recipient.
export function SharedChat(props: Props) {
  return <ConversationPanel key={JSON.stringify([props.client.accountId, props.peerId])} {...props}/>;
}

function ConversationPanel({ client, peerId, friendName }: Props) {
  const inputId = useId();
  const log = useRef<HTMLDivElement>(null);
  const pending = useRef<OutboundMessage | null>(null);
  const mounted = useRef(false);
  const [messages, setMessages] = useState<ChatLine[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const thread = useQuery({
    queryKey: ['direct-messages', client.accountId, peerId],
    queryFn: async ({ signal }) => {
      await registerDevice(client);
      const view = await client.conversation(peerId, signal);
      if (view.peerId !== peerId) throw new Error('Unexpected conversation.');
      return view;
    },
    gcTime: 0, retry: false, refetchInterval: 2500, refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always',
  });
  const view = thread.data;
  const denied = thread.error instanceof SyncError && ['forbidden', 'unauthorized'].includes(thread.error.code);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // React Query retains structurally equal data across polls. Only unlock a
  // changed transcript, and ignore any slower result from a superseded read.
  useEffect(() => {
    if (!view || denied) return;
    let active = true;
    registerDevice(client).then(local => openMessages(local, view)).then(lines => {
      if (!active) return;
      setMessages(lines);
      if (pending.current && lines.some(line => line.mine && line.id === pending.current?.id && line.text !== null)) {
        pending.current = null;
        setDraft('');
        setError('');
      }
    }).catch(() => {
      if (active) setError('Couldn’t unlock messages on this device.');
    });
    return () => { active = false; };
  }, [client, view, denied]);

  const latest = messages?.at(-1);
  const follow = useRef(true);
  useEffect(() => {
    if (log.current && (follow.current || latest?.mine)) log.current.scrollTop = log.current.scrollHeight;
  }, [latest?.id, latest?.mine]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view || denied || sending || !draft.trim() || !view.peerDevices.length) return;
    setSending(true);
    setError('');
    try {
      // Preserve the exact packet when the server might have saved it already.
      const packet = pending.current ?? await sealMessage(await registerDevice(client), view, draft);
      if (!mounted.current) return;
      pending.current = packet;
      await client.send(peerId, packet);
      if (!mounted.current) return;
      pending.current = null;
      setDraft('');
      void thread.refetch();
    } catch (caught) {
      if (!mounted.current) return;
      if (caught instanceof SyncError && caught.code === 'conflict') {
        pending.current = null;
        setError('Chat devices changed. Check your message and send again.');
      } else {
        setError('Couldn’t confirm delivery. Your draft is here. Try sending again.');
      }
      void thread.refetch();
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  const ready = !!view?.peerDevices.length && !denied;
  return <section className="friend-chat" aria-label={`Chat with ${friendName}`}>
    <div className="chat-status">
      <span className="lock-pill"><Lock size={13} aria-hidden="true"/> Encrypted</span>
      <span className="hint">Only you and {friendName} can read these messages.</span>
    </div>
    <div className="panel chat-card">
      <div className="chat-log" role="log" aria-live="polite" aria-label={`Messages with ${friendName}`}
        ref={log} onScroll={({ currentTarget: target }) => {
          follow.current = target.scrollHeight - target.scrollTop - target.clientHeight < 36;
        }}>
        {denied ? <p className="chat-empty">You no longer have access to this chat.</p>
          : !view && thread.isError ? <p className="chat-empty">Couldn’t open chat. Check your connection and allow browser storage.</p>
          : !view || !messages ? <p className="chat-empty" role="status">Opening conversation…</p>
          : !messages.length ? <p className="chat-empty">{ready ? `Say hello to ${friendName}.`
            : `${friendName} needs to sign in on a device before you can send messages.`}</p>
          : messages.map(message => <div key={message.id} className={message.mine ? 'chat-bubble' : 'chat-bubble incoming'}>
            <span className="sr-only">{message.mine ? 'You' : friendName}</span>
            {message.text === null
              ? <p className="chat-failed">This message can’t be opened on this device.</p>
              : <p>{message.text}</p>}
            <time dateTime={message.sentAt}>{new Date(message.sentAt).toLocaleString('en-IN', {
              day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
            })}</time>
          </div>)}
      </div>
      {!denied && <form className="chat-composer" onSubmit={submit}>
        <label className="sr-only" htmlFor={inputId}>Message {friendName}</label>
        <input id={inputId} type="text" autoComplete="off" maxLength={2000}
          placeholder={`Message ${friendName}…`} value={draft} readOnly={sending}
          onChange={event => { pending.current = null; setDraft(event.target.value); setError(''); }}/>
        <button className="primary" type="submit" disabled={sending || !ready || !draft.trim()}>
          <Send size={17} aria-hidden="true"/>{sending ? 'Sending…' : 'Send'}
        </button>
      </form>}
    </div>
    {!denied && (thread.isError || thread.isPaused) && <p className="hint" role="status">
      Chat is reconnecting. <button className="text-action" onClick={() => void thread.refetch()}>Retry</button>
    </p>}
    {error && <p className="error chat-error" role="alert">{error}</p>}
    <details className="chat-crypto">
      <summary><ShieldCheck size={17} aria-hidden="true"/> Encryption details</summary>
      <p>Messages are encrypted for devices registered to you and {friendName}. The server stores encrypted messages and delivery details.</p>
      <p>Each browser keeps its own private key. New devices can only read messages sent after they joined.
        Clearing browser data removes your key and access to older messages here.</p>
      <p className="hint">This chat shows the 100 most recent messages.</p>
    </details>
  </section>;
}
