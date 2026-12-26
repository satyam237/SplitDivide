'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { Lock, Send, ShieldCheck } from 'lucide-react';
import { readConversation, sendChatMessage, type ChatMessage } from '../../client/chat';
import { canEncrypt } from '../../client/crypto';

function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function FriendChat({ friendKey, friendName }: { friendKey: string; friendName: string }) {
  const inputId = useId();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [safety, setSafety] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    readConversation(friendKey).then(conversation => {
      if (!active) return;
      setMessages(conversation.messages);
      setSafety(conversation.safetyCode);
    }).catch(() => {
      if (!active) return;
      setMessages([]);
      setError(canEncrypt()
        ? 'Couldn’t unlock this conversation. Check this browser’s storage and try again.'
        : 'Secure messaging isn’t available in this browser.');
    });
    return () => { active = false; };
  }, [friendKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !draft.trim()) return;
    setSending(true);
    setError('');
    try {
      const message = await sendChatMessage(friendKey, draft);
      setMessages(current => [...(current ?? []), message]);
      setDraft('');
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : 'Couldn’t send. Your message is still here.');
    } finally {
      setSending(false);
    }
  }

  const loading = messages === null;
  return <section className="friend-chat" aria-labelledby={`${inputId}-title`}>
    <div className="section-head">
      <h2 id={`${inputId}-title`}>Messages</h2>
      <span className="lock-pill"><Lock size={13} aria-hidden="true"/> Encrypted</span>
    </div>
    <div className="panel chat-card">
      <div className="chat-log" role="log" aria-live="polite" aria-label={`Messages with ${friendName}`}>
        {loading && <p className="chat-empty" role="status">Unlocking conversation…</p>}
        {!loading && !messages.length && <p className="chat-empty">
          No messages yet. Say hello to {friendName} — this chat is end-to-end encrypted.
        </p>}
        {!loading && messages.map(message => <div key={message.id} className="chat-bubble">
          {message.verified
            ? <p>{message.text}</p>
            : <p className="chat-failed">This message couldn’t be decrypted or verified.</p>}
          <time dateTime={message.sentAt}>{timeLabel(message.sentAt)}</time>
        </div>)}
      </div>
      <form className="chat-composer" onSubmit={submit}>
        <label className="sr-only" htmlFor={inputId}>Message {friendName}</label>
        <input id={inputId} type="text" autoComplete="off" maxLength={2000}
          placeholder={`Message ${friendName}…`} value={draft} readOnly={sending}
          onChange={event => { setDraft(event.target.value); setError(''); }}/>
        <button className="primary" type="submit" disabled={sending || loading || !draft.trim()}>
          <Send size={17} aria-hidden="true"/>{sending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </div>
    {error && <p className="error chat-error" role="alert">{error}</p>}
    <details className="chat-crypto">
      <summary><ShieldCheck size={17} aria-hidden="true"/> Encryption details</summary>
      <p>Messages are encrypted with AES-256-GCM using a key derived from an ECDH exchange. Only ciphertext is stored in this browser; plaintext stays in memory while you read this chat.</p>
      {safety && <p>Safety code: <code>{safety}</code></p>}
      <p className="hint">The local preview keeps your private key in this browser and simulates {friendName}’s public key on this device. In shared mode, each person’s private key stays on their own device.</p>
    </details>
  </section>;
}
