"use client";

// Add a client price reference link (user, 2026-12-23): a SharePoint file's link, its
// name and date, to the client's pump or spare price sheets on Client Quoted Prices (and
// the Commercial Summary's Client Price Ref). Only the link is kept.
import { useState } from "react";
import { Link2 } from "lucide-react";

import { Button } from "@/components/shadcn/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Alert, Field } from "@/components/shadcn/field";
import { Input } from "@/components/shadcn/input";
import { fileDateFromName, fileNameFromUrl, priceRefUrlProblem } from "../../lib/client-price-ref";
import { addClientPriceRef, type ClientPriceRef } from "../../services/clientPriceRefService";

export default function AddPriceRefModal({
  kind,
  client,
  onClose,
  onAdded,
}: {
  kind: "pump" | "spare";
  client: { code: string; name: string };
  onClose: () => void;
  onAdded: (row: ClientPriceRef) => void;
}) {
  const [url, setUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileDate, setFileDate] = useState("");
  // Filled from the link / name until typed over.
  const [nameTyped, setNameTyped] = useState(false);
  const [dateTyped, setDateTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const urlProblem = url.trim() ? priceRefUrlProblem(url) : null;
  const ready = Boolean(url.trim() && !urlProblem && fileName.trim());

  const onUrl = (v: string) => {
    setUrl(v);
    if (!nameTyped) {
      const name = fileNameFromUrl(v);
      setFileName(name);
      if (!dateTyped) setFileDate(fileDateFromName(name));
    }
  };
  const onName = (v: string) => {
    setFileName(v);
    setNameTyped(true);
    if (!dateTyped) setFileDate(fileDateFromName(v));
  };

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const row = await addClientPriceRef({ kind, clientCode: client.code, clientName: client.name, url: url.trim(), fileName: fileName.trim(), fileDate: fileDate || undefined });
      onAdded(row);
      onClose();
    } catch (e) {
      setError((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't add the link. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="md" className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="size-4 text-primary" /> Add {kind === "spare" ? "spare " : ""}price ref link
          </DialogTitle>
          <DialogDescription className="truncate">
            {client.name} · {client.code}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {error && <Alert>{error}</Alert>}
          <Field label="SharePoint link" required error={urlProblem}>
            <Input value={url} autoFocus placeholder="https://risansi.sharepoint.com/sites/..." onChange={(e) => onUrl(e.target.value)} aria-invalid={Boolean(urlProblem)} />
          </Field>
          <Field label="File name" required hint="Filled from the link when it has the file name; a sharing link doesn't, so type it.">
            <Input value={fileName} maxLength={300} placeholder="A001_SPARE_CLIENT_20112023.xlsx" onChange={(e) => onName(e.target.value)} />
          </Field>
          <Field label="File date" hint="From the name's ddmmyyyy when it has one; optional.">
            <Input
              type="date"
              value={fileDate}
              className="w-[180px]"
              onChange={(e) => {
                setFileDate(e.target.value);
                setDateTyped(true);
              }}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready || busy} onClick={() => void save()}>
            {busy ? "Adding…" : "Add link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
