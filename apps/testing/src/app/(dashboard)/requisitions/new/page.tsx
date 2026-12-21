"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useNewRequisition } from "@/components/requisition/NewRequisitionDialog";

/** New Requisition is a pop-up now, not a page. An old link or bookmark to /requisitions/new (and the
 *  "Raise an Improvement Project requisition" link on VE & ME Performance) lands on All Requisitions
 *  with the pop-up open. */
export default function NewRequisitionRoute() {
  const router = useRouter();
  const { openNewRequisition } = useNewRequisition();
  useEffect(() => {
    router.replace("/requisitions");
    openNewRequisition();
  }, [router, openNewRequisition]);
  return null;
}
