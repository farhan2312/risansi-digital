"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useParams, useRouter } from "next/navigation";
import "../requisition-new/NewRequisitionPage.css";
import { normalizeModelOnChange, normalizeMotorRpm, formatNumber } from "@/lib/formUtils";
import { capacityToM3hr, headToKgcm2 } from "@/lib/unitConversion";
import { convertPower, POWER_UNITS, powerFieldsFromInput, powerInputFromRequisition } from "@/lib/requirementCheck";
import AttachmentsField from "@/components/ui/AttachmentsField";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { SkeletonPage } from "@/components/ui/Skeleton";
import PageHeader from "@/components/ui/PageHeader";
import {
  deleteAttachment,
  getRequisition,
  listPumpModels,
  openAttachment,
  updateRequisition,
  uploadAttachment,
} from "@/services/testingService";
import {
  CAPACITY_UNITS,
  ecQuotationFormatHint,
  ecQuotationLabel,
  HEAD_UNITS,
  MOTOR_RPM_OPTIONS,
  CFT_CATEGORY,
  normalizeCategory,
  REQUISITION_CATEGORIES,
  RESPONSIBLE_PERSONS,
  SOURCE_TEAMS,
  TESTING_REASON_GROUPS,
  TESTING_REASONS,
  type RequisitionAttachment,
} from "@/types/testing";

const ADD_NEW_MODEL = "__add_new_model__";

const optionalNumber = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (v === "" || v === undefined || v === null ? undefined : v), inner.optional());

const schema = z.object({
  model: z.string().min(1, "Stator Model is required"),
  model_no: z.string().optional(),
  category: z.string().min(1, "Category is required"),
  testing_reason: z.string().optional(),
  ec_quotation_no: z.string().optional(),
  offer_date: z.string().optional(),
  responsible_person: z.string().min(1, "Responsible person (RES.) is required"),
  source_team: z.string().min(1, "Source team is required"),
  date_of_requisition: z.string().optional(),
  // Required: how many pumps are tested -- each gets its own Pump 1/2/3 tab on the report form.
  test_qty: z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? undefined : Number(v)),
    z
      .number({ error: (iss) => (iss.input === undefined ? "Test Qty is required" : "Enter a number") })
      .int("Test Qty must be a whole number")
      .min(1, "Test Qty must be at least 1")
  ),
  qth: optionalNumber(z.coerce.number()),
  specific_gravity: optionalNumber(z.coerce.number()),
  // Power is typed in HP or KW; it is saved in the unit picked (see powerFieldsFromInput).
  power: optionalNumber(z.coerce.number()),
  power_unit: z.enum(POWER_UNITS),
  head_kgcm2: optionalNumber(z.coerce.number()),
  head_unit: z.string().optional(),
  rpm: optionalNumber(z.coerce.number()),
  motor_rpm: optionalNumber(z.coerce.number()),
  req_capacity: optionalNumber(z.coerce.number()),
  req_capacity_unit: z.string().optional(),
  // Only shown/filled when category is CFT R&D based testing.
  media_type: z.string().optional(),
  target_date: z.string().optional(),
  general_remarks: z.string().optional(),
});

type FormValues = z.input<typeof schema>;

const EditRequisitionPage = () => {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [submitError, setSubmitError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [pumpModels, setPumpModels] = useState<string[]>([]);
  const [isCustomModel, setIsCustomModel] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<RequisitionAttachment[]>([]);
  const [attachmentPendingDelete, setAttachmentPendingDelete] = useState<RequisitionAttachment | null>(null);
  const [isDeletingAttachment, setIsDeletingAttachment] = useState(false);
  // The Reason for Testing as saved, in case its wording is no longer in the list.
  const [savedReason, setSavedReason] = useState("");
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });
  const category = watch("category");
  const modelReg = register("model");
  // An old reason's <option> only appears after this render, so select it again once it exists.
  useEffect(() => {
    if (savedReason) setValue("testing_reason", savedReason);
  }, [savedReason, setValue]);
  const headValue = watch("head_kgcm2");
  const headUnit = watch("head_unit");
  const capacityValue = watch("req_capacity");
  const capacityUnit = watch("req_capacity_unit");
  const specificGravity = watch("specific_gravity");
  const sg = specificGravity !== undefined && specificGravity !== "" ? Number(specificGravity) : undefined;
  const headConverted =
    headValue !== undefined && headValue !== "" ? headToKgcm2(Number(headValue), headUnit, sg) : null;
  const capacityConverted =
    capacityValue !== undefined && capacityValue !== ""
      ? capacityToM3hr(Number(capacityValue), capacityUnit, sg)
      : null;
  // Power is typed in HP or KW; the hint shows it in the other unit (1 HP = 0.746 kW).
  // watch() types this as unknown because the field goes through zod's
  // preprocess wrapper; the helper takes the raw string/number either way.
  const powerValue = watch("power") as number | string | null | undefined;
  const powerUnit = watch("power_unit") ?? "HP";
  const powerConverted = convertPower(powerValue, powerUnit);
  const powerOtherUnit = powerUnit === "HP" ? "KW" : "HP";

  useEffect(() => {
    if (!id) return;
    Promise.all([getRequisition(id), listPumpModels()])
      .then(([r, models]) => {
        setPumpModels(models);
        setExistingAttachments(r.attachments ?? []);
        setSavedReason(r.testing_reason ?? "");
        reset({
          model: r.model,
          model_no: r.model_no ?? "",
          testing_reason: r.testing_reason ?? "",
          category: normalizeCategory(r.category) ?? CFT_CATEGORY,
          ec_quotation_no: r.ec_quotation_no ?? "",
          offer_date: r.offer_date ?? "",
          responsible_person: r.responsible_person ?? RESPONSIBLE_PERSONS[0],
          source_team: r.source_team ?? SOURCE_TEAMS[0],
          date_of_requisition: r.date_of_requisition ?? "",
          test_qty: r.test_qty ?? undefined,
          qth: r.qth ?? undefined,
          specific_gravity: r.specific_gravity ?? undefined,
          power: powerInputFromRequisition(r).value,
          power_unit: powerInputFromRequisition(r).unit,
          head_kgcm2: r.head_kgcm2 ?? undefined,
          head_unit: r.head_unit ?? "",
          rpm: r.rpm ?? undefined,
          motor_rpm: normalizeMotorRpm(r.motor_rpm) || undefined,
          req_capacity: r.req_capacity ?? undefined,
          req_capacity_unit: r.req_capacity_unit ?? "",
          media_type: r.media_type ?? "",
          target_date: r.target_date ?? "",
          general_remarks: r.general_remarks ?? "",
        });
      })
      .catch(() => setSubmitError("Could not load requisition."))
      .finally(() => setIsLoading(false));
  }, [id, reset]);

  const onSubmit = async (values: FormValues) => {
    setSubmitError("");
    try {
      const { power, power_unit, ...rest } = schema.parse(values);
      await updateRequisition(id, { ...rest, ...powerFieldsFromInput(power, power_unit) });
      if (pendingFiles.length) {
        // Best-effort, same as New Requisition: the edit itself already
        // saved, so a flaky upload here shouldn't block navigating away.
        await Promise.allSettled(pendingFiles.map((f) => uploadAttachment(id, f)));
      }
      router.push(`/requisitions/${id}`);
    } catch {
      setSubmitError("Could not update requisition. Please try again.");
    }
  };

  const confirmDeleteAttachment = async () => {
    if (!attachmentPendingDelete) return;
    setIsDeletingAttachment(true);
    try {
      await deleteAttachment(id, attachmentPendingDelete.id);
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attachmentPendingDelete.id));
      setAttachmentPendingDelete(null);
    } catch {
      setSubmitError("Could not remove attachment. Please try again.");
    } finally {
      setIsDeletingAttachment(false);
    }
  };

  if (isLoading) return <SkeletonPage />;

  return (
    <div className="requisition-form-page">
      <PageHeader icon="✏️" title="Edit Requisition" subtitle="Correct the intake details for this requisition." />

      {submitError && <div className="form-error-banner">{submitError}</div>}

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="model">Stator Model *</label>
            {isCustomModel ? (
              <input
                id="model"
                {...modelReg}
                onChange={(e) => {
                  normalizeModelOnChange(e);
                  modelReg.onChange(e);
                }}
                placeholder="Enter new stator model"
                autoFocus
              />
            ) : (
              <select
                id="model"
                {...modelReg}
                onChange={(e) => {
                  if (e.target.value === ADD_NEW_MODEL) {
                    setIsCustomModel(true);
                    setValue("model", "");
                  } else {
                    modelReg.onChange(e);
                  }
                }}
              >
                {pumpModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value={ADD_NEW_MODEL}>+ Add New Stator Model...</option>
              </select>
            )}
            {isCustomModel && (
              <button
                type="button"
                className="model-mode-toggle"
                onClick={() => {
                  setIsCustomModel(false);
                  setValue("model", pumpModels[0] ?? "");
                }}
              >
                Choose from list instead
              </button>
            )}
            {errors.model && <span className="field-error">{errors.model.message}</span>}
          </div>

          <div className="field">
            <label htmlFor="model_no">Model No.</label>
            <input id="model_no" {...register("model_no")} />
          </div>

          <div className="field">
            <label htmlFor="category">Category *</label>
            <select id="category" {...register("category")}>
              {REQUISITION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="field field-full">
            <label htmlFor="testing_reason">Reason for Testing</label>
            <select id="testing_reason" {...register("testing_reason")}>
              <option value="">Select a reason</option>
              {/* A reason saved before a wording changed stays selectable, so editing doesn't lose it. */}
              {savedReason && !TESTING_REASONS.includes(savedReason) && <option value={savedReason}>{savedReason}</option>}
              {TESTING_REASON_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.reasons.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="source_team">Source Team *</label>
            <select id="source_team" {...register("source_team")}>
              {SOURCE_TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="ec_quotation_no">{ecQuotationLabel(category)}</label>
            <input
              id="ec_quotation_no"
              {...register("ec_quotation_no")}
              placeholder={ecQuotationFormatHint(category) ?? "N/A"}
            />
            {ecQuotationFormatHint(category) && (
              <span className="unit-hint">Format: {ecQuotationFormatHint(category)}</span>
            )}
          </div>

          <div className="field">
            <label htmlFor="offer_date">Offer Date</label>
            <input id="offer_date" type="date" {...register("offer_date")} />
          </div>

          <div className="field">
            <label htmlFor="responsible_person">Responsible Person (RES.) *</label>
            <select id="responsible_person" {...register("responsible_person")}>
              {RESPONSIBLE_PERSONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            {errors.responsible_person && (
              <span className="field-error">{errors.responsible_person.message}</span>
            )}
          </div>

          <div className="field">
            <label htmlFor="date_of_requisition">Date of Requisition</label>
            <input id="date_of_requisition" type="date" {...register("date_of_requisition")} />
          </div>

          <div className="field">
            <label htmlFor="test_qty">Test Qty *</label>
            <input id="test_qty" type="number" min={1} step={1} {...register("test_qty")} />
            {errors.test_qty && <span className="field-error">{errors.test_qty.message}</span>}
          </div>

          <div className="field">
            <label htmlFor="qth">QTH</label>
            <input id="qth" type="number" step="any" {...register("qth")} />
          </div>

          <div className="field">
            <label htmlFor="specific_gravity">Specific Gravity</label>
            <input
              id="specific_gravity"
              type="number"
              step="any"
              placeholder="1 (water)"
              {...register("specific_gravity")}
            />
          </div>

          <div className="field">
            <label htmlFor="power">Power</label>
            <input id="power" type="number" step="any" {...register("power")} />
            {powerConverted !== undefined && (
              <span className="unit-hint">
                = {formatNumber(powerConverted)} {powerOtherUnit}
              </span>
            )}
          </div>

          <div className="field">
            <label htmlFor="power_unit">Power Unit</label>
            <select id="power_unit" {...register("power_unit")}>
              {POWER_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="head_kgcm2">Head</label>
            <input id="head_kgcm2" type="number" step="any" {...register("head_kgcm2")} />
            {headConverted !== null && <span className="unit-hint">= {formatNumber(headConverted)} KG/CM2</span>}
          </div>

          <div className="field">
            <label htmlFor="head_unit">Head Unit</label>
            <select id="head_unit" {...register("head_unit")}>
              <option value="">Select</option>
              {HEAD_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="rpm">RPM</label>
            <input id="rpm" type="number" step="any" {...register("rpm")} />
          </div>

          <div className="field">
            <label htmlFor="motor_rpm">Motor RPM</label>
            <select id="motor_rpm" {...register("motor_rpm")}>
              <option value="">Select</option>
              {MOTOR_RPM_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="req_capacity">Req. Capacity</label>
            <input id="req_capacity" type="number" step="any" {...register("req_capacity")} />
            {capacityConverted !== null && <span className="unit-hint">= {formatNumber(capacityConverted)} M3/HR</span>}
          </div>

          <div className="field">
            <label htmlFor="req_capacity_unit">Capacity Unit</label>
            <select id="req_capacity_unit" {...register("req_capacity_unit")}>
              <option value="">Select</option>
              {CAPACITY_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <AttachmentsField
            pendingFiles={pendingFiles}
            onPendingFilesChange={setPendingFiles}
            existingAttachments={existingAttachments}
            onView={(a) => openAttachment(id, a.id)}
            onDeleteExisting={(a) => setAttachmentPendingDelete(a)}
            deletingId={isDeletingAttachment ? (attachmentPendingDelete?.id ?? null) : null}
          />
        </div>

        {category === CFT_CATEGORY && (
          <div className="rd-trial-section form-grid">
            <h2 className="field-full">R&amp;D Trial Details</h2>
            <div className="field">
              <label htmlFor="media_type">Media Type</label>
              <input id="media_type" {...register("media_type")} placeholder="e.g. Water, Oil, Slurry..." />
            </div>
            <div className="field">
              <label htmlFor="target_date">Target Date</label>
              <input id="target_date" type="date" {...register("target_date")} />
            </div>
            <div className="field field-full">
              <label htmlFor="general_remarks">Open Remarks</label>
              <textarea id="general_remarks" rows={3} {...register("general_remarks")} />
            </div>
          </div>
        )}

        <div className="form-actions">
          <button type="button" className="secondary" onClick={() => router.push(`/requisitions/${id}`)}>
            Cancel
          </button>
          <button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </form>

      {attachmentPendingDelete && (
        <ConfirmModal
          title="Remove Attachment"
          message={`Remove "${attachmentPendingDelete.file_name}"? This can't be undone.`}
          confirmLabel="Remove"
          danger
          isConfirming={isDeletingAttachment}
          onConfirm={confirmDeleteAttachment}
          onCancel={() => setAttachmentPendingDelete(null)}
        />
      )}
    </div>
  );
};

export default EditRequisitionPage;
