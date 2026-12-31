"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ClipboardList, FlaskConical, Gauge, Loader2, Paperclip, Pencil, Save, TriangleAlert } from "lucide-react";
import { normalizeModelOnChange, normalizeMotorRpm, formatNumber } from "@/lib/formUtils";
import { capacityToM3hr, headToKgcm2 } from "@/lib/unitConversion";
import { convertPower, POWER_UNITS, powerFieldsFromInput, powerInputFromRequisition } from "@/lib/requirementCheck";
import ConfirmModal from "@/components/ui/ConfirmModal";
import NativeSelect from "@/components/ui/NativeSelect";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { MAX_ATTACHMENT_LABEL } from "@/lib/attachmentLimits";
import {
  AttachmentDropzone,
  ConversionChip,
  ExistingAttachmentList,
  Field,
  FormSection,
  FormSkeleton,
  GROUP_INPUT,
  GROUP_SELECT,
  TEXTAREA,
} from "../requisition-new/parts";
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
  // Shown in the title ("Edit Requisition TR-0123"); null for a requisition without a number.
  const [requisitionNo, setRequisitionNo] = useState<string | null>(null);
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
        setRequisitionNo(r.requisition_no ?? null);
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

  if (isLoading) {
    return (
      <div className="tw-reset flex w-full flex-col gap-5">
        <ScreenHeader eyebrow="All Requisitions" eyebrowIcon={Pencil} title="Edit Requisition" />
        <FormSkeleton cards={3} />
      </div>
    );
  }

  const ecHint = ecQuotationFormatHint(category);
  const backHref = `/requisitions/${requisitionNo ?? id}`;

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="All Requisitions"
        eyebrowIcon={Pencil}
        title={requisitionNo ? `Edit Requisition ${requisitionNo}` : "Edit Requisition"}
        subtitle="Correct the intake details for this requisition."
        actions={
          <Button type="button" variant="outline" className="bg-card" onClick={() => router.push(backHref)}>
            <ArrowLeft />
            Back to requisition
          </Button>
        }
      />

      {submitError && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {submitError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        <FormSection icon={ClipboardList} title="Request details" description="What is being tested, for whom, and who picks it up.">
          <Field label="Stator Model" htmlFor="model" required error={errors.model?.message}>
            {isCustomModel ? (
              <Input
                id="model"
                {...modelReg}
                onChange={(e) => {
                  normalizeModelOnChange(e);
                  modelReg.onChange(e);
                }}
                placeholder="Enter new stator model"
                aria-invalid={!!errors.model}
                className="bg-card"
                autoFocus
              />
            ) : (
              <NativeSelect
                id="model"
                {...modelReg}
                aria-invalid={!!errors.model}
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
              </NativeSelect>
            )}
            {isCustomModel && (
              <button
                type="button"
                className="w-fit cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-accent hover:underline"
                onClick={() => {
                  setIsCustomModel(false);
                  setValue("model", pumpModels[0] ?? "");
                }}
              >
                Choose from list instead
              </button>
            )}
          </Field>

          <Field label="Model No." htmlFor="model_no">
            <Input id="model_no" {...register("model_no")} className="bg-card" />
          </Field>

          <Field label="Category" htmlFor="category" required>
            <NativeSelect id="category" {...register("category")}>
              {REQUISITION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </Field>

          <Field label="Reason for Testing" htmlFor="testing_reason" className="sm:col-span-2">
            <NativeSelect id="testing_reason" {...register("testing_reason")}>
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
            </NativeSelect>
          </Field>

          <Field label="Source Team" htmlFor="source_team" required>
            <NativeSelect id="source_team" {...register("source_team")}>
              {SOURCE_TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </Field>

          <Field label={ecQuotationLabel(category)} htmlFor="ec_quotation_no" hint={ecHint ? `Format: ${ecHint}` : undefined}>
            <Input id="ec_quotation_no" {...register("ec_quotation_no")} placeholder={ecHint ?? "N/A"} className="bg-card" />
          </Field>

          <Field label="Offer Date" htmlFor="offer_date">
            <Input id="offer_date" type="date" {...register("offer_date")} className="bg-card" />
          </Field>

          <Field label="Date of Requisition" htmlFor="date_of_requisition">
            <Input id="date_of_requisition" type="date" {...register("date_of_requisition")} className="bg-card" />
          </Field>

          <Field label="Responsible Person (RES.)" htmlFor="responsible_person" required error={errors.responsible_person?.message}>
            <NativeSelect id="responsible_person" {...register("responsible_person")}>
              {RESPONSIBLE_PERSONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </FormSection>

        <FormSection
          icon={Gauge}
          title="Pump specification"
          description="Rated duty to test against. Values in other units are converted for you."
          tint="var(--info)"
        >
          <Field label="Test Qty" htmlFor="test_qty" required error={errors.test_qty?.message} hint="Number of pumps to test">
            <Input id="test_qty" type="number" min={1} step={1} {...register("test_qty")} aria-invalid={!!errors.test_qty} className="bg-card" />
          </Field>

          <Field label="QTH" htmlFor="qth">
            <Input id="qth" type="number" step="any" {...register("qth")} className="bg-card" />
          </Field>

          <Field label="Specific Gravity" htmlFor="specific_gravity">
            <Input id="specific_gravity" type="number" step="any" placeholder="1 (water)" {...register("specific_gravity")} className="bg-card" />
          </Field>

          <Field
            label="Power"
            htmlFor="power"
            hint={
              powerConverted !== undefined ? (
                <ConversionChip>
                  = {formatNumber(powerConverted)} {powerOtherUnit}
                </ConversionChip>
              ) : undefined
            }
          >
            <div className="flex">
              <Input id="power" type="number" step="any" {...register("power")} className={`bg-card ${GROUP_INPUT}`} />
              <NativeSelect id="power_unit" aria-label="Power unit" {...register("power_unit")} wrapperClassName="w-[132px] shrink-0" className={GROUP_SELECT}>
                {POWER_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </Field>

          <Field
            label="Head"
            htmlFor="head_kgcm2"
            hint={headConverted !== null ? <ConversionChip>= {formatNumber(headConverted)} KG/CM2</ConversionChip> : undefined}
          >
            <div className="flex">
              <Input id="head_kgcm2" type="number" step="any" {...register("head_kgcm2")} className={`bg-card ${GROUP_INPUT}`} />
              <NativeSelect id="head_unit" aria-label="Head unit" {...register("head_unit")} wrapperClassName="w-[132px] shrink-0" className={GROUP_SELECT}>
                <option value="">Unit</option>
                {HEAD_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </Field>

          <Field
            label="Req. Capacity"
            htmlFor="req_capacity"
            hint={capacityConverted !== null ? <ConversionChip>= {formatNumber(capacityConverted)} M3/HR</ConversionChip> : undefined}
          >
            <div className="flex">
              <Input id="req_capacity" type="number" step="any" {...register("req_capacity")} className={`bg-card ${GROUP_INPUT}`} />
              <NativeSelect
                id="req_capacity_unit"
                aria-label="Capacity unit"
                {...register("req_capacity_unit")}
                wrapperClassName="w-[132px] shrink-0"
                className={GROUP_SELECT}
              >
                <option value="">Unit</option>
                {CAPACITY_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </Field>

          <Field label="RPM" htmlFor="rpm">
            <Input id="rpm" type="number" step="any" {...register("rpm")} className="bg-card" />
          </Field>

          <Field label="Motor RPM" htmlFor="motor_rpm">
            <NativeSelect id="motor_rpm" {...register("motor_rpm")}>
              <option value="">Select</option>
              {MOTOR_RPM_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </FormSection>

        {category === CFT_CATEGORY && (
          <FormSection icon={FlaskConical} title="R&D trial details" description="Only for CFT R&D based testing." tint="var(--pos)">
            <Field label="Media Type" htmlFor="media_type">
              <Input id="media_type" {...register("media_type")} placeholder="e.g. Water, Oil, Slurry..." className="bg-card" />
            </Field>
            <Field label="Target Date" htmlFor="target_date">
              <Input id="target_date" type="date" {...register("target_date")} className="bg-card" />
            </Field>
            <Field label="Open Remarks" htmlFor="general_remarks" className="col-span-full">
              <textarea id="general_remarks" rows={3} {...register("general_remarks")} className={TEXTAREA} />
            </Field>
          </FormSection>
        )}

        <FormSection icon={Paperclip} title="Attachments" description={`Offer, datasheet or drawing: PDF or image, max ${MAX_ATTACHMENT_LABEL} each.`} tint="var(--warn)">
          {existingAttachments.length > 0 && (
            <ExistingAttachmentList
              attachments={existingAttachments}
              onView={(a) => openAttachment(id, a.id)}
              onRemove={(a) => setAttachmentPendingDelete(a)}
              removingId={isDeletingAttachment ? (attachmentPendingDelete?.id ?? null) : null}
            />
          )}
          <AttachmentDropzone files={pendingFiles} onChange={setPendingFiles} pendingNote="uploads when you save" />
        </FormSection>

        {/* Stays in view at the bottom of the screen while the form scrolls. */}
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/90 px-4 py-3 shadow-[0_-8px_24px_-16px_rgba(10,22,40,0.35)] backdrop-blur">
          <span className="text-xs text-muted-foreground">
            Fields marked <span className="font-semibold text-neg">*</span> are required.
            {pendingFiles.length > 0 && ` ${pendingFiles.length} file${pendingFiles.length === 1 ? "" : "s"} will upload after saving.`}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" className="bg-card" onClick={() => router.push(backHref)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="animate-spin" /> : <Save />}
              {isSubmitting ? "Saving..." : "Save Changes"}
            </Button>
          </div>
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
