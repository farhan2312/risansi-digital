'use client';

import { useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { deleteComplaintAttachment } from '@/app/actions/risansi-complaints-v2';
import { shrinkImage, isImage, fmtBytes, UPLOAD_CEILING_BYTES } from '@/lib/shrink-image';
import { CAPA_VENDOR_CATEGORY, CAPA_INHOUSE_CATEGORY, isCapaCategory } from '@/lib/risansi-complaint-flow';

// The files on a complaint, by slot.
//
// Two of the slots are CAPA documents and they are two different documents:
// the one asked of the vendor, and Risansi's own. They follow page 5's edit
// rule rather than page 1's, and neither is locked by closure — a CAPA lands
// a month or two after the complaint is finished, which is why nothing here
// gates a closure any more.

export interface AttachmentMeta {
  id: number; category: string; file_name: string; mime_type: string; byte_size: number;
  caption: string | null; uploaded_by: string | null; uploaded_at: string;
}

export const SLOTS: { key: string; label: string; hint: string }[] = [
  { key: 'complaint', label: 'Complaint attachments', hint: 'Photos, videos, emails and documents from the customer.' },
  { key: 'photo',     label: 'Photos',                hint: 'Of the part, the site, the damage.' },
  { key: CAPA_VENDOR_CATEGORY,  label: 'Vendor CAPA',  hint: "The CAPA asked of the vendor, as it came back. Often a month or two after the complaint itself is finished — file it whenever it lands, closed or not." },
  { key: CAPA_INHOUSE_CATEGORY, label: 'In-House CAPA', hint: 'Risansi\'s own corrective and preventive action — the RIL/MKT/03 report, done in its workbook and attached here.' },
  { key: 'customer',  label: 'Customer communication', hint: 'Letters, emails, confirmations.' },
  { key: 'other',     label: 'Other documents (MOM)', hint: '' },
];

const fmtSize = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function ComplaintAttachments({ complaintId, files, canEdit, canEditCapa, only }: {
  complaintId: number;
  files: AttachmentMeta[];
  canEdit: boolean;
  canEditCapa: boolean;
  /** Restrict to these slots (page 1 shows photos; page 5 shows the rest). */
  only?: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [, start] = useTransition();

  /**
   * Upload, shrinking photographs on the way.
   *
   * The server allows 20 MB and the platform carries 4.5, so a phone photo
   * used to fail with nothing useful said about it — which is what happened
   * on complaint 425. A photograph is re-drawn smaller here; anything else
   * that is over the limit is named, with its size, before it is sent.
   */
  const upload = async (category: string, picked: File[]) => {
    if (!picked.length) return;
    setBusy(category); setErr('');
    for (const original of picked) {
      let f = original;
      try {
        f = await shrinkImage(original);
      } catch {
        f = original;   // shrinking is an optimisation, never a gate
      }

      if (f.size > UPLOAD_CEILING_BYTES) {
        setErr(isImage(f)
          ? `${original.name} is ${fmtBytes(f.size)} and could not be made smaller here — `
            + `${fmtBytes(UPLOAD_CEILING_BYTES)} is the most that can be sent. `
            + 'Save it as a JPEG and try again.'
          : `${original.name} is ${fmtBytes(f.size)}. ${fmtBytes(UPLOAD_CEILING_BYTES)} is the most that can be sent — `
            + 'compress the PDF, or split it, and attach it again.');
        break;
      }

      const fd = new FormData();
      fd.set('file', f); fd.set('category', category);
      const res = await fetch(`/api/risansi/complaints/${complaintId}/attachments`, { method: 'POST', body: fd });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        // 413 never reaches our handler — the platform refuses the body first,
        // so there is no JSON to read and the generic message would be wrong.
        setErr(res.status === 413
          ? `${original.name} is too large for the server to accept (${fmtBytes(f.size)}).`
          : j.error || `Could not upload ${original.name}.`);
        break;
      }
    }
    setBusy(null);
    router.refresh();
  };

  const remove = (id: number) => {
    if (!confirm('Remove this file? It cannot be recovered.')) return;
    start(async () => {
      const res = await deleteComplaintAttachment(id);
      if (!res.ok) { setErr(res.error); return; }
      router.refresh();
    });
  };

  const slots = only ? SLOTS.filter(s => only.includes(s.key)) : SLOTS;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
      {slots.map(slot => {
        const mine = files.filter(f => f.category === slot.key);
        const isCapa = isCapaCategory(slot.key);
        const may = isCapa ? canEditCapa : canEdit;
        // Filled reads as filled. Empty is no longer a warning: a CAPA that
        // has not arrived yet is the normal state of a closed complaint, and
        // orange on every one of them said something was wrong when nothing
        // was.
        return (
          <div key={slot.key} style={{ ...SLOT, borderColor: isCapa && mine.length ? 'var(--pos)' : 'var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>{slot.label}</span>
              <span style={{ fontSize: 10.5, color: 'var(--fg-3)', marginLeft: 'auto', fontFamily: 'var(--font-mono)' }}>{mine.length || (isCapa ? 'not yet' : '—')}</span>
            </div>
            {slot.hint && <div style={{ fontSize: 10.5, color: 'var(--fg-3)', marginTop: 2, lineHeight: 1.4 }}>{slot.hint}</div>}
            <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {mine.map(f => (
                <li key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <a href={`/api/risansi/complaint-attachment/${f.id}`} target="_blank" rel="noreferrer"
                    style={{ color: 'var(--brand-blue, #1A5CB8)', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={f.file_name}>
                    {/^image\//.test(f.mime_type) ? '🖼' : f.mime_type === 'application/pdf' ? '📄' : '📎'} {f.file_name}
                  </a>
                  <span style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{fmtSize(f.byte_size)}</span>
                  {may && <button type="button" onClick={() => remove(f.id)} title="Remove" style={X}>×</button>}
                </li>
              ))}
            </ul>
            {may && (
              <label style={{ ...UP, marginTop: 8, cursor: busy ? 'wait' : 'pointer', opacity: busy && busy !== slot.key ? 0.6 : 1 }}>
                {busy === slot.key ? 'Uploading…' : '⤒ Add file'}
                <input type="file" multiple disabled={!!busy} style={{ display: 'none' }}
                  accept={isCapa ? '.pdf,.xlsx,.xls,.docx,.doc,image/*' : undefined}
                  onChange={e => { const picked = Array.from(e.target.files ?? []); e.target.value = ''; upload(slot.key, picked); }} />
              </label>
            )}
          </div>
        );
      })}
      {err && <div style={{ gridColumn: '1 / -1', padding: '8px 11px', borderRadius: 6, background: 'var(--neg-soft)', border: '1px solid var(--neg)', color: 'var(--neg-strong, var(--neg))', fontSize: 12 }}>{err}</div>}
    </div>
  );
}

const SLOT: CSSProperties = { padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-paper)' };
const UP: CSSProperties = { display: 'inline-block', padding: '5px 10px', fontSize: 11.5, fontWeight: 600, border: '1px solid var(--line-strong)', borderRadius: 6, background: 'var(--bg-paper)', color: 'var(--fg)' };
const X: CSSProperties = { border: 'none', background: 'transparent', color: 'var(--fg-3)', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px' };
