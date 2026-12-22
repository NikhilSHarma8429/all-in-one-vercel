import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { LIMITS } from '@aio/shared/constants';
import type { ChatMessage, ClientMessage, User } from '@aio/shared/protocol';

export function Chat({ chat, you, send }: { chat: ChatMessage[]; you: User; send(m: ClientMessage): boolean }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // Follow new messages, unless the person scrolled up to read.
  useLayoutEffect(() => { if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [chat]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && send({ t: 'chat', text })) { setText(''); atEnd.current = true; }
  };
  return (
    <div className="chat">
      <div className="messages" ref={list} role="log" aria-label="Chat" tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {chat.length === 0 && <p className="muted">No messages yet. Say hi.</p>}
        {chat.map((m, i) => (
          <div key={m.id} className={m.userId === you.id ? 'mine' : ''}>
            {chat[i - 1]?.userId !== m.userId && <span className="from">{m.userId === you.id ? 'You' : m.name}</span>}
            <p title={new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}>{m.text}</p>
          </div>
        ))}
      </div>
      <form className="row" onSubmit={submit}>
        <label className="sr" htmlFor="message">Message</label>
        <input id="message" value={text} maxLength={LIMITS.chat} autoComplete="off" placeholder="Message" onChange={(e) => setText(e.target.value)} />
        <button>Send</button>
      </form>
    </div>
  );
}
