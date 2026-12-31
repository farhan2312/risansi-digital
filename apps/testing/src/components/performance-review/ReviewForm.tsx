"use client";

import { useEffect, useState } from "react";
import { Loader2, Save, Sparkles, TriangleAlert } from "lucide-react";
import NativeSelect from "@/components/ui/NativeSelect";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Button } from "@/components/shadcn/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { Field, TEXTAREA } from "@/screens/requisition-new/parts";
import { cn } from "@/lib/utils";
import { REVIEW_OUTCOMES, REVIEW_REASON_OTHER, REVIEW_REASONS, type ReviewOutcome } from "@/types/testing";

export interface ReviewFormValues {
  outcome: ReviewOutcome;
  reason: string;
  remarks: string;
  action_points: string[];
}

const MAX_REMARKS = 2000;

const OUTCOME_ON: Record<ReviewOutcome, string> = {
  Improved: "data-[state=on]:text-pos-strong",
  Deteriorated: "data-[state=on]:text-neg-strong",
  "No change": "",
};

/**
 * Records why a pump's performance changed between the two reports on screen: Improved / Deteriorated / No
 * change (pre-picked from the VE and ME change until somebody chooses), a reason from REVIEW_REASONS, remarks
 * and action points, one per line. Same rules as POST /api/performance-reviews, checked here first.
 */
const ReviewForm = ({
  suggested,
  onSave,
}: {
  suggested: ReviewOutcome | null;
  /** Saves the review; throws with the message to show when it can't. */
  onSave: (values: ReviewFormValues) => Promise<void>;
}) => {
  const [outcome, setOutcome] = useState<ReviewOutcome | "">(suggested ?? "");
  const [pickedByHand, setPickedByHand] = useState(false);
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [actionPoints, setActionPoints] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Follows the figures (another pair of reports, another head) until somebody picks a result themselves.
  useEffect(() => {
    if (!pickedByHand) setOutcome(suggested ?? "");
  }, [suggested, pickedByHand]);

  const reasonRequired = outcome !== "No change";

  const submit = async () => {
    setError("");
    if (!outcome) return setError("Pick whether performance improved, deteriorated or did not change.");
    if (reasonRequired && !reason) return setError("Pick why the performance changed.");
    if (reason === REVIEW_REASON_OTHER && !remarks.trim()) return setError("Add remarks to say what the other reason is.");
    setSaving(true);
    try {
      await onSave({
        outcome,
        reason,
        remarks: remarks.trim(),
        action_points: actionPoints
          .split("\n")
          .map((p) => p.trim())
          .filter((p) => p !== ""),
      });
      setReason("");
      setRemarks("");
      setActionPoints("");
      setPickedByHand(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Could not save the review. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-2">
        <Field
          label="Result"
          required
          hint={
            suggested && outcome === suggested && !pickedByHand ? (
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3" aria-hidden="true" />
                Picked from the VE and ME change. You can change it.
              </span>
            ) : undefined
          }
        >
          <ToggleGroup
            type="single"
            value={outcome}
            onValueChange={(v) => {
              if (!v) return;
              setOutcome(v as ReviewOutcome);
              setPickedByHand(true);
            }}
            className={cn(SEGMENTED, "w-fit")}
            aria-label="Result"
          >
            {REVIEW_OUTCOMES.map((o) => (
              <ToggleGroupItem key={o} value={o} className={cn(SEGMENT, "h-8 px-4", OUTCOME_ON[o])}>
                {o}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>

        <Field label="Why it changed" htmlFor="review_reason" required={reasonRequired}>
          <NativeSelect id="review_reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select a reason</option>
            {REVIEW_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label="Remarks" htmlFor="review_remarks" required={reason === REVIEW_REASON_OTHER} hint="What was found, what was changed between the two tests.">
          <textarea
            id="review_remarks"
            rows={4}
            maxLength={MAX_REMARKS}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className={TEXTAREA}
          />
        </Field>

        <Field label="Action points" htmlFor="review_actions" hint="One action point per line.">
          <textarea
            id="review_actions"
            rows={4}
            value={actionPoints}
            onChange={(e) => setActionPoints(e.target.value)}
            placeholder={"e.g. Use the new stator compound on the next batch\nRecheck rotor size before assembly"}
            className={TEXTAREA}
          />
        </Field>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-3 py-2 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          {saving ? "Saving..." : "Save review"}
        </Button>
      </div>
    </div>
  );
};

export default ReviewForm;
