"use client";

// Add a client price reference link (user, 2026-12-23; client wise from the top of the
// page, 2026-12-24): the client - found in the sales portal's client master, or its name
// and code typed when it isn't there - and a SharePoint file's link, name and date, to
// the client's pump or spare price sheets. A client with price refs already gets one
// more; a new one starts its list. Shown on Client Quoted Prices and the Commercial
// Summary's Client Price Ref. Only the link is kept.
import { useState } from "react";
import { Link2 } from "lucide-react";

import { Button } from "@/components/shadcn/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Alert, Field } from "@/components/shadcn/field";
import { Input } from "@/components/shadcn/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import ClientLookup from "../../components/projects/ClientLookup";
import { fileDateFromName, fileNameFromUrl, priceRefUrlProblem } from "../../lib/client-price-ref";
import { addClientPriceRef, type ClientPriceRef } from "../../services/clientPriceRefService";

export default function AddPriceRefModal({
  kind: startKind,
  client: startClient,
  onClose,
  onAdded,
}: {
  /** The tab the page is on. */
  kind: "pump" | "spare";
  /** The client open on the page, to start with (any client can be picked). */
  client?: { code: string | null; name: string } | null;
  onClose: () => void;
  onAdded: (row: ClientPriceRef, kind: "pump" | "spare") => void;
}) {
  const [kind, setKind] = useState<"pump" | "spare">(startKind);
  const [clientName, setClientName] = useState(startClient?.name ?? "");
  const [clientCode, setClientCode] = useState(startClient?.code ?? "");
  const [url, setUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileDate, setFileDate] = useState("");
  // Filled from the link / name until typed over.
  const [nameTyped, setNameTyped] = useState(false);
  const [dateTyped, setDateTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const urlProblem = url.trim() ? priceRefUrlProblem(url) : null;
  const ready = Boolean(clientName.trim() && clientCode.trim() && url.trim() && !urlProblem && fileName.trim());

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
      const row = await addClientPriceRef({
        kind,
        clientCode: clientCode.trim(),
        clientName: clientName.trim(),
        url: url.trim(),
        fileName: fileName.trim(),
        fileDate: fileDate || undefined,
      });
      onAdded(row, kind);
      onClose();
    } catch (e) {
      setError((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't add the link. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="md" className="max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="size-4 text-primary" /> Add price ref link
          </DialogTitle>
          <DialogDescription>A SharePoint price sheet for a client: it joins the client&apos;s price refs, or starts them.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {error && <Alert>{error}</Alert>}
          <Field label="Price sheet for">
            <Tabs value={kind} onValueChange={(v) => setKind(v === "spare" ? "spare" : "pump")}>
              <TabsList className="w-full max-w-[260px]" aria-label="Pump or spare price sheet">
                <TabsTrigger value="pump" className="flex-1">Pump</TabsTrigger>
                <TabsTrigger value="spare" className="flex-1">Spare</TabsTrigger>
              </TabsList>
            </Tabs>
          </Field>
          <section className="flex flex-col gap-3 rounded-md border border-border p-3">
            <ClientLookup
              hint="Searches the sales portal's clients. Pick one to fill the name and code, or type them when the client isn't there."
              onSelect={(c) => {
                setClientName(c.legal_name);
                setClientCode(c.code);
              }}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_180px]">
              <Field label="Client name" required>
                <Input value={clientName} maxLength={255} onChange={(e) => setClientName(e.target.value)} />
              </Field>
              <Field label="Client code" required>
                <Input value={clientCode} maxLength={100} className="font-mono" onChange={(e) => setClientCode(e.target.value)} />
              </Field>
            </div>
          </section>
          <Field label="SharePoint link" required error={urlProblem}>
            <Input value={url} placeholder="https://risansi.sharepoint.com/sites/..." onChange={(e) => onUrl(e.target.value)} aria-invalid={Boolean(urlProblem)} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_180px]">
            <Field label="File name" required hint="Filled from the link when it has the file name; a sharing link doesn't, so type it.">
              <Input value={fileName} maxLength={300} placeholder="A001_SPARE_CLIENT_20112023.xlsx" onChange={(e) => onName(e.target.value)} />
            </Field>
            <Field label="File date" hint="From the name's ddmmyyyy; optional.">
              <Input
                type="date"
                value={fileDate}
                onChange={(e) => {
                  setFileDate(e.target.value);
                  setDateTyped(true);
                }}
              />
            </Field>
          </div>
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
