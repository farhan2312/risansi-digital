import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AiAssistantPage, { type AssistantConversationItem } from "@/components/risansi/ai-assistant";
import { getCurrentUser } from "@/lib/session";
import { mayUseAssistant } from "@/lib/assistant-service";
import { hufConfigured, hufMissing } from "@/lib/assistant-huf";
import { forClient, listConversations } from "@/lib/assistant-db";

export const metadata: Metadata = {
  title: "AI Assistant | Risansi",
};

export const dynamic = "force-dynamic";

/** The AI Assistant (Central Admin). Admin only — here and again on every /api/assistant handler, which is the real gate. */
export default async function AiAssistantRoute() {
  const user = await getCurrentUser();
  if (!user || !mayUseAssistant(user.role)) redirect("/risansi/dashboard");

  const configured = hufConfigured();
  let conversations: AssistantConversationItem[] = [];
  try {
    conversations = (await listConversations(user.id)).map(forClient);
  } catch (err) {
    // An unreadable history is no reason to refuse a question: the next answer refills it.
    console.error("[assistant] could not load the conversation list", err);
  }

  return <AiAssistantPage initialConversations={conversations} configured={configured} missing={configured ? [] : hufMissing()} />;
}
