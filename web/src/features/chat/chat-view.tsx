import { useEffect } from 'react'
import { useLocation } from 'wouter'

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

import { modKey } from '@/features/palette/palette'
import { useSessions } from '@/features/sessions/store'

import { AssistantMessage } from './assistant-message'
import { Composer } from './composer'
import { PromptCard } from './prompts'
import { useChat, type ChatMessage, type Prompt } from './store'
import { ThinkingIndicator } from './thinking-indicator'
import { UserMessage } from './user-message'

const NO_MESSAGES: ChatMessage[] = []
const NO_PROMPTS: Prompt[] = []

// sessionId null is a new chat; its first message creates the session (filed into categoryId, if set).
export function ChatView({ sessionId, categoryId }: { sessionId: string | null; categoryId?: string | null }) {
  return (
    <MessageScrollerProvider autoScroll>
      <ChatLayout sessionId={sessionId} categoryId={categoryId} />
    </MessageScrollerProvider>
  )
}

function ChatLayout({ sessionId, categoryId }: { sessionId: string | null; categoryId?: string | null }) {
  const chat = useChat((s) => (sessionId ? s.chats[sessionId] : undefined))
  const categoryName = useSessions((s) => (categoryId ? s.categories.find((c) => c.id === categoryId)?.name : undefined))
  const move = useSessions((s) => s.move)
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
              {loading && messages.length === 0 && (
                <div className="m-auto">
                  <ThinkingIndicator label="Loading" />
                </div>
              )}
              {sessionId === null && messages.length === 0 && (
                <div className="m-auto flex flex-col items-center gap-1 text-center">
                  <p className="text-lg font-medium">What should Hermes do?</p>
                  <p className="text-sm text-muted-foreground">{categoryName ? <>New chat in <span className="font-medium text-foreground">{categoryName}</span></> : <>{modKey}K finds chats and commands</>}</p>
                </div>
              )}
              {messages.map((m) => (
                <MessageScrollerItem key={m.id} messageId={m.id}>
                  <Message align={m.role === 'user' ? 'end' : 'start'}>
                    <MessageContent>
                      {m.role === 'user' ? <UserMessage message={m} /> : <AssistantMessage message={m} />}
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              ))}
              {chat?.pending && !messages.some((m) => m.streaming) && (
                <MessageScrollerItem key="pending">
                  <Message align="start">
                    <MessageContent>
                      <ThinkingIndicator />
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              )}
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
          onSend={(text, files) => {
            // Sending while scrolled up jumps back to the conversation's end.
            scrollToEnd()
            void send({
              sessionId,
              text,
              files,
              onCreated: (id) => {
                if (categoryId) void move(id, categoryId)
                navigate(`/s/${id}`)
              },
            })
          }}
        />
      </div>
    </div>
  )
}
