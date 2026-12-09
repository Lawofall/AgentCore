/**
 * Conversation-level decision prompts. Unified DecisionCard shell; single mount
 * in ChatView above the composer.
 */
import { ApprovalPrompt } from "./ApprovalPrompt";
import { ResumePrompt } from "./ResumePrompt";
import { ResumeSettledNotices } from "./ResumeSettledNotices";
import { RunConfirmPrompt } from "./RunConfirmPrompt";
import { SettledElsewhereNotices } from "./SettledElsewhereNotices";

export function ConversationDecisionPrompts() {
  return (
    <>
      <SettledElsewhereNotices />
      <ResumeSettledNotices />
      <ResumePrompt />
      <ApprovalPrompt />
      <RunConfirmPrompt />
    </>
  );
}
