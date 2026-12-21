"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FilePlus2 } from "lucide-react";

import NewRequisitionForm from "@/screens/requisition-new/NewRequisitionForm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

interface NewRequisitionContextValue {
  /** Opens the New Requisition pop-up over whatever page is showing. */
  openNewRequisition: () => void;
}

const NewRequisitionContext = createContext<NewRequisitionContextValue | null>(null);

/** Every "New Requisition" button in the portal (sidebar, Dashboard, All Requisitions, ...) opens
 *  this one wide pop-up instead of going to a separate page. Mounted once in DashboardLayout. */
export const useNewRequisition = (): NewRequisitionContextValue => {
  const ctx = useContext(NewRequisitionContext);
  if (!ctx) throw new Error("useNewRequisition must be used inside NewRequisitionProvider");
  return ctx;
};

export const NewRequisitionProvider = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Bumped on every open so the form always starts empty, never with a half-filled earlier attempt.
  const [formKey, setFormKey] = useState(0);

  const openNewRequisition = useCallback(() => {
    setFormKey((k) => k + 1);
    setOpen(true);
  }, []);
  const value = useMemo(() => ({ openNewRequisition }), [openNewRequisition]);

  return (
    <NewRequisitionContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // A stray click beside the pop-up must not throw away a half-filled form: close it with
          // Cancel, the X or Esc.
          onInteractOutside={(e) => e.preventDefault()}
          className="flex max-h-[92vh] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl"
        >
          <DialogHeader className="shrink-0 gap-1 border-b border-border px-6 py-4 text-left">
            <DialogTitle className="flex items-center gap-2 text-lg font-semibold text-text-h">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                <FilePlus2 className="size-4" />
              </span>
              New Requisition
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Log a testing request as received from the source team.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto bg-background px-6 pt-5 pb-4">
            {open && (
              <NewRequisitionForm
                key={formKey}
                onCancel={() => setOpen(false)}
                onCreated={(requisition) => {
                  setOpen(false);
                  router.push(`/requisitions/${requisition.requisition_no ?? requisition.id}`);
                }}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </NewRequisitionContext.Provider>
  );
};
