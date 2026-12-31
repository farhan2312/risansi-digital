"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ClipboardList, FlaskConical, Gauge, Loader2, Paperclip, Send, TriangleAlert } from "lucide-react";
import { normalizeModelOnChange, formatNumber } from "@/lib/formUtils";
import { capacityToM3hr, headToKgcm2 } from "@/lib/unitConversion";
import { convertPower, POWER_UNITS, powerFieldsFromInput } from "@/lib/requirementCheck";
import { autoResponsiblePerson } from "@/lib/requisitionAssignment";
import { createRequisition, listPumpModels, uploadAttachment } from "@/services/testingService";
import NativeSelect from "@/components/ui/NativeSelect";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Skeleton } from "@/components/shadcn/skeleton";
import { MAX_ATTACHMENT_LABEL } from "@/lib/attachmentLimits";
import { AttachmentDropzone, ConversionChip, Field, FormSection } from "./parts";
import {
  CAPACITY_UNITS,
  ecQuotationFormatHint,
  ecQuotationLabel,
  HEAD_UNITS,
  MOTOR_RPM_OPTIONS,
  CFT_CATEGORY,
  REQUISITION_CATEGORIES,
  RESPONSIBLE_PERSONS,
  SOURCE_TEAMS,
  TESTING_REASON_GROUPS,
  type TestRequisition,
} from "@/types/testing";

/** A number with its unit picked beside it: the input and the select read as one control. */
const GROUP_INPUT = "rounded-r-none focus-visible:z-[1]";
const GROUP_SELECT = "-ml-px rounded-l-none bg-muted/50 focus-visible:z-[1]";

const TEXTAREA =
  "min-h-[84px] w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

const FormSkeleton = () => (
  <div className="flex w-full flex-col gap-5" aria-hidden="true">
    {[0, 1].map((i) => (
      <Card key={i} className="gap-4 p-5">
        <Skeleton className="h-5 w-48" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }).map((_, j) => (
            <Skeleton key={j} className="h-14" />
          ))}
        </div>
      </Card>
    ))}
  </div>
);

const ADD_NEW_MODEL = "__add_new_model__";

const optionalNumber = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (v === "" || v === undefined ? undefined : v), inner.optional());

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

/**
 * The New Requisition form. Shown in a wide pop-up (NewRequisitionDialog) opened from the Dashboard,
 * All Requisitions and anywhere else that offers "New Requisition" -- there is no separate page.
 */
const NewRequisitionForm = ({
  onCreated,
  onCancel,
}: {
  /** The requisition was created (attachments, if any, already uploaded). */
  onCreated: (requisition: TestRequisition) => void;
  onCancel: () => void;
}) => {
  const [submitError, setSubmitError] = useState("");
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pumpModels, setPumpModels] = useState<string[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(true);
  const [isCustomModel, setIsCustomModel] = useState(false);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      category: CFT_CATEGORY,
      source_team: SOURCE_TEAMS[0],
      responsible_person: autoResponsiblePerson(CFT_CATEGORY),
      power_unit: "HP",
    },
  });
  const category = watch("category");
  const responsiblePerson = watch("responsible_person");
  const autoPerson = autoResponsiblePerson(category);
  // Filled in from the category until somebody picks a person by hand; after that a category change
  // leaves their choice alone (they can switch back with "Use automatic").
  const [personPickedByHand, setPersonPickedByHand] = useState(false);
  useEffect(() => {
    if (!personPickedByHand) setValue("responsible_person", autoResponsiblePerson(category));
  }, [category, personPickedByHand, setValue]);
  const responsiblePersonReg = register("responsible_person");
  const modelReg = register("model");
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
    listPumpModels()
      .then((models) => {
        setPumpModels(models);
        setValue("model", models[0] ?? "");
      })
      .finally(() => setIsLoadingModels(false));
  }, [setValue]);

  const onSubmit = async (values: FormValues) => {
    setSubmitError("");
    try {
      const { power, power_unit, ...rest } = schema.parse(values);
      const powerFields = powerFieldsFromInput(power, power_unit);
      const requisition = await createRequisition({
        ...rest,
        power_hp: powerFields.power_hp ?? undefined,
        power_kw: powerFields.power_kw ?? undefined,
      });
      if (pendingFiles.length) {
        // Best-effort: the requisition itself is already created at this
        // point, so a flaky upload shouldn't block navigating to it -- any
        // attachment that fails here can be re-added from Edit.
        await Promise.allSettled(pendingFiles.map((f) => uploadAttachment(requisition.id, f)));
      }
      onCreated(requisition);
    } catch {
      setSubmitError("Could not create requisition. Please try again.");
    }
  };


  if (isLoadingModels) return <FormSkeleton />;

  const ecHint = ecQuotationFormatHint(category);

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">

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
              {TESTING_REASON_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.reasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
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

          <Field
            label="Responsible Person (RES.)"
            htmlFor="responsible_person"
            required
            error={errors.responsible_person?.message}
            hint={
              responsiblePerson === autoPerson ? (
                "Filled in from the category. You can change it."
              ) : (
                <span>
                  Changed by hand.{" "}
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-accent hover:underline"
                    onClick={() => {
                      setPersonPickedByHand(false);
                      setValue("responsible_person", autoPerson);
                    }}
                  >
                    Use automatic ({autoPerson})
                  </button>
                </span>
              )
            }
            className="sm:col-span-2 lg:col-span-1"
          >
            {/* Defaults from the category (EC-based -> Vikash, else Sachin); the server keeps the person
             * picked here, and falls back to the same rule when none is sent. */}
            <NativeSelect
              id="responsible_person"
              {...responsiblePersonReg}
              onChange={(e) => {
                setPersonPickedByHand(true);
                void responsiblePersonReg.onChange(e);
              }}
            >
              {RESPONSIBLE_PERSONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                  {p === autoPerson ? " (auto)" : ""}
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
          <AttachmentDropzone files={pendingFiles} onChange={setPendingFiles} />
        </FormSection>

        {/* Stays in view at the bottom of the pop-up while the form scrolls. */}
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/90 px-4 py-3 shadow-[0_-8px_24px_-16px_rgba(10,22,40,0.35)] backdrop-blur">
          <span className="text-xs text-muted-foreground">
            Fields marked <span className="font-semibold text-neg">*</span> are required.
            {pendingFiles.length > 0 && ` ${pendingFiles.length} file${pendingFiles.length === 1 ? "" : "s"} will upload after submitting.`}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" className="bg-card" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="animate-spin" /> : <Send />}
              {isSubmitting ? "Submitting..." : "Submit Requisition"}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default NewRequisitionForm;
