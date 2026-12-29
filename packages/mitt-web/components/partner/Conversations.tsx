import { useMemo } from "react";
import { conversationsIn, titleIn, type Partner, type PartnerView } from "@/lib/partner";
import { ago, useNow } from "@/lib/time";
import { UnreadBadge } from "../shell/Sides";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";

/** Which conversation this is, as the heading over it, and the way to the others. */
export function Conversations({ partner: { threadId = "", letters, unread, open }, view }: { partner: Partner; view: PartnerView }) {
  const now = useNow(30_000);
  const threads = useMemo(() => conversationsIn(view.threads ?? [], threadId), [view.threads, threadId]);
  const title = titleIn(threads.find(({ id }) => id === threadId), letters);
  const items = threads.map((thread): MenuItem => {
    const isHere = thread.id === threadId;
    return {
      key: thread.id,
      label: isHere ? title : titleIn(thread),
      current: isHere,
      end: isHere || !unread.in(thread.id) ? <time dateTime={thread.updatedAt}>{thread.running ? "at work" : ago(thread.updatedAt, now)}</time> : <UnreadBadge count={unread.in(thread.id)} />,
      run: () => open(thread.id),
    };
  });
  // With one conversation there is nowhere to go.
  if (threads.length < 2) return <h1 className="title">{title}</h1>;
  const elsewhere = unread.total - unread.in(threadId);
  return (
    <h1 className="title conversation">
      <Menu
        label={`Your conversations with ${view.name}`}
        button="conversation-now"
        width={340}
        items={items}
        face={
          <>
            <span className="conversation-title">{title}</span>
            <UnreadBadge count={elsewhere} />
            <span className="chevron" aria-hidden />
          </>
        }
      />
    </h1>
  );
}

/** Starts afresh. What the agent remembers, and what it is on, stays as it is. */
export const NewConversation = ({ onNew }: { onNew: () => void }) => (
  <button type="button" className="button small conversation-new" onClick={onNew} title="Start afresh. It still remembers what it knows of you.">
    <Icon name="plus" />
    <span>New conversation</span>
  </button>
);
