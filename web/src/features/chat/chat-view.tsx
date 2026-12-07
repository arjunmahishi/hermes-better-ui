import { useEffect } from 'react'
import { useLocation } from 'wouter'

import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message, MessageContent } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '@/components/ui/message-scroller'

import { AssistantMessage } from './assistant-message'
import { Composer } from './composer'
import { PromptCard } from './prompts'
import { useChat, type ChatMessage, type Prompt } from './store'

const NO_MESSAGES: ChatMessage[] = []
const NO_PROMPTS: Prompt[] = []

// sessionId null is a new chat; its first message creates the session (in cwd, if set).
export function ChatView({ sessionId, cwd }: { sessionId: string | null; cwd?: string | null }) {
  return (
    <MessageScrollerProvider autoScroll>
      <ChatLayout sessionId={sessionId} cwd={cwd} />
    </MessageScrollerProvider>
  )
}

function ChatLayout({ sessionId, cwd }: { sessionId: string | null; cwd?: string | null }) {
  const chat = useChat((s) => (sessionId ? s.chats[sessionId] : undefined))
  const connection = useChat((s) => s.connection)
  const error = useChat((s) => s.error)
  const open = useChat((s) => s.open)
  const send = useChat((s) => s.send)
  const stop = useChat((s) => s.stop)
  const approve = useChat((s) => s.approve)
  const answer = useChat((s) => s.answer)
  const [, navigate] = useLocation()
  const { scrollToEnd } = useMessageScroller()

  useEffect(() => open(sessionId), [open, sessionId])

  const messages = chat?.messages ?? NO_MESSAGES
  const prompts = chat?.prompts ?? NO_PROMPTS
  const loading = sessionId !== null && !chat?.loaded

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-3 pb-4">
      {/* The scroller spans the window so its scrollbar sits at the edge, not against the messages. */}
      <div className="min-h-0 flex-1">
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent className="mx-auto w-full max-w-3xl px-4 py-4">
              {loading && messages.length === 0 && <p className="text-sm text-muted-foreground">Loading…</p>}
              {messages.map((m) => (
                <MessageScrollerItem key={m.id} messageId={m.id}>
                  <Message align={m.role === 'user' ? 'end' : 'start'}>
                    <MessageContent>
                      {m.role === 'user' ? (
                        <Bubble variant="muted" data-role="user">
                          <BubbleContent className="whitespace-pre-wrap">{m.text}</BubbleContent>
                        </Bubble>
                      ) : (
                        <AssistantMessage message={m} />
                      )}
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              ))}
              {sessionId &&
                prompts.map((p) => (
                  <MessageScrollerItem key={p.requestId}>
                    <PromptCard prompt={p} onApprove={(rid, c) => approve(sessionId, rid, c)} onAnswer={(rid, a) => answer(sessionId, rid, a)} />
                  </MessageScrollerItem>
                ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {connection !== 'open' && <p className="text-xs text-muted-foreground">Connecting to Hermes…</p>}
        <Composer
          running={Boolean(chat?.running)}
          onStop={() => sessionId && void stop(sessionId)}
          onSend={(text) => {
            // Sending while scrolled up jumps back to the conversation's end.
            scrollToEnd()
            void send({ sessionId, text, cwd, onCreated: (id) => navigate(`/s/${id}`) })
          }}
        />
      </div>
    </div>
  )
}
