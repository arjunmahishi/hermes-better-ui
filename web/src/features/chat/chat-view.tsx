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
import { useChat } from './store'

export function ChatView() {
  return (
    <MessageScrollerProvider autoScroll>
      <ChatLayout />
    </MessageScrollerProvider>
  )
}

function ChatLayout() {
  const { messages, connection, running, error, send } = useChat()
  const { scrollToEnd } = useMessageScroller()

  return (
    <div className="flex h-full w-full flex-col gap-3 pb-4">
      {/* The scroller spans the window so its scrollbar sits at the edge, not against the messages. */}
      <div className="min-h-0 flex-1">
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent className="mx-auto w-full max-w-3xl px-4 py-4">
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
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {connection !== 'open' && <p className="text-xs text-muted-foreground">Connecting to Hermes…</p>}
        <Composer
          disabled={running}
          onSend={(text) => {
            // Sending while scrolled up jumps back to the conversation's end.
            scrollToEnd()
            send(text)
          }}
        />
      </div>
    </div>
  )
}
