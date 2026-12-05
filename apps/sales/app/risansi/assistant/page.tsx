import Link from 'next/link';
import { Topbar } from '@/components/risansi';
import { getCurrentUser } from '@/lib/risansi-auth';
import { chatbotEnabledRoles, maySetChatbotRoles } from '@/lib/risansi-chatbot';
import { hufConfigured } from '@/lib/risansi-huf';
import { listConversations } from '@/lib/risansi-chat-db';
import { AssistantChat, type Conversation } from './AssistantChat';

export const dynamic = 'force-dynamic';

/**
 * The Sales Portal assistant.
 *
 * Gated three times over, and the duplication is the point: the nav link is
 * hidden for anybody not on the list, this page refuses them, and every one of
 * the four API routes checks again. Only the last of those is a real gate -
 * a hidden link is decoration and a page is a URL somebody can type.
 */
export default async function AssistantPage() {
  const me = await getCurrentUser();
  const allowed = await chatbotEnabledRoles();

  if (!me.email || me.id == null || !allowed.includes(me.role)) {
    return <Unavailable canFix={maySetChatbotRoles(me.role)} reason="role" />;
  }
  if (!hufConfigured()) {
    return <Unavailable canFix={maySetChatbotRoles(me.role)} reason="unconfigured" />;
  }

  let conversations: Conversation[] = [];
  try {
    conversations = (await listConversations(me.id)).map(c => ({
      id: c.id, title: c.title, createdAt: c.createdAt,
      updatedAt: c.updatedAt, questionCount: c.questionCount,
    }));
  } catch (err) {
    // An unreadable history is not a reason to refuse a question. The list
    // comes back empty and the next answer repopulates it.
    console.error('[assistant] could not load the conversation list', err);
  }

  return (
    // .asst-page is read by mobile.css: this is the one page with its own
    // composer pinned to the bottom, so it clears the tab bar itself instead
    // of taking .risansi-main's scroll padding.
    <div className="asst-page" style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 10 }}>
        <Topbar crumbs={['Assistant']} />
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <AssistantChat initialConversations={conversations} />
      </div>
    </div>
  );
}

function Unavailable({ canFix, reason }: { canFix: boolean; reason: 'role' | 'unconfigured' }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 10 }}>
        <Topbar crumbs={['Assistant']} />
      </div>
      <div style={{ flex: 1, display: 'grid', placeItems: 'center', background: 'var(--bg)', padding: 40 }}>
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--fg)', marginBottom: 8 }}>
            {reason === 'role' ? 'The assistant is not open to your role' : 'The assistant is not set up yet'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--fg-3)', lineHeight: 1.6 }}>
            {reason === 'role'
              ? 'It reads every client, deal and balance in the company, so who can use it is decided one role at a time. Ask an administrator if you need it.'
              : 'The connection to the agent has not been configured on this deployment. Nothing you do here will reach it until it is.'}
          </div>
          {canFix && (
            <div style={{ marginTop: 16 }}>
              <Link
                href="/risansi/admin/assistant"
                style={{
                  display: 'inline-block', padding: '8px 16px', borderRadius: 6,
                  border: '1px solid var(--line-strong)', color: 'var(--fg-2)',
                  fontSize: 12.5, textDecoration: 'none',
                }}
              >
                Assistant settings
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
