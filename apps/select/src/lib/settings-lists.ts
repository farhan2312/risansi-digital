/**
 * Admin > Settings (user, 2026-12-31): the dropdown lists users can add options to,
 * for a system admin to check, add to, edit, and hide (or restore). Hiding takes an
 * option out of the dropdowns only; saved enquiries keep the value they have, and a
 * user adding the same option again brings it back.
 *
 * Client-safe: the page and the API share these definitions.
 */
import { MAX_DRIVE_OPTION_LENGTH } from "./drive-options";

export type SettingsField = {
  key: string;
  label: string;
  max: number;
  /** Upper-case, no spaces (codes). */
  upper?: boolean;
  /** A fixed choice instead of free text. */
  choices?: string[];
};

export type SettingsListDef = {
  key: string;
  group: string;
  label: string;
  /** Where users add to it, shown under the title. */
  where: string;
  fields: SettingsField[];
  /** A read-only column (pump type, section). */
  extra?: string;
  /** "Added by" heading (spare parts only keep the last change). */
  byLabel?: string;
};

const PUMP_CODE_SEGMENTS: [string, string][] = [
  ["series", "Series"],
  ["sub_category", "Sub-category"],
  ["size", "Size"],
  ["model", "Model"],
  ["moc", "MOC"],
  ["rubber", "Rubber"],
];

export const SETTINGS_LISTS: SettingsListDef[] = [
  ...PUMP_CODE_SEGMENTS.map(
    ([seg, label]): SettingsListDef => ({
      key: `pc_${seg}`,
      group: "Pump code parts",
      label,
      where: seg === "rubber" ? "here only; shown in Pump & Qty (Build code) and the MOC step's stator rubber" : "Pump & Qty (Build code)",
      fields: [
        { key: "code", label: "Code", max: 30, upper: true },
        { key: "label", label: "Shown as", max: 100 },
      ],
    }),
  ),
  {
    key: "pc_rubber_other",
    group: "Pump code parts",
    label: "Other rubbers",
    where: "MOC step, + Add other rubber (X in the pump code)",
    fields: [{ key: "label", label: "Rubber", max: 100 }],
  },
  {
    key: "product_pump",
    group: "Product codes",
    label: "Product codes",
    where: "Pump & Qty (Pick existing code), spare quotation models",
    fields: [{ key: "code", label: "Product code", max: 100, upper: true }],
    extra: "Pump type",
  },
  {
    key: "media",
    group: "Specifications",
    label: "Media / liquid",
    where: "Specifications step, Media",
    fields: [
      { key: "label", label: "Media", max: 255 },
      { key: "industry", label: "Industry", max: 20, choices: ["Non-Sugar", "Sugar"] },
    ],
  },
  ...(
    [
      ["frequency", "Frequency (Hz)"],
      ["voltage", "Voltage (V)"],
      ["efficiency", "Efficiency"],
      ["protection", "Protection"],
    ] as const
  ).map(
    ([kind, label]): SettingsListDef => ({
      key: `drive_${kind}`,
      group: "Drive step",
      label,
      where: "Drive step, motor rating plate",
      fields: [{ key: "label", label: "Value", max: MAX_DRIVE_OPTION_LENGTH }],
    }),
  ),
  {
    key: "flange",
    group: "Connections",
    label: "Flange standards",
    where: "Suction / Discharge Flange Std",
    fields: [{ key: "label", label: "Standard", max: 120 }],
  },
  {
    key: "clearance",
    group: "Enquiries",
    label: "Hold reasons (Other)",
    where: "Enquiry clearance, Hold, Other reason",
    fields: [{ key: "label", label: "Reason", max: 120 }],
  },
  ...(
    [
      ["PCP", "PCP (Screw) parts"],
      ["MMP", "MMP (Rota) parts"],
      ["OTHER", "Other parts"],
    ] as const
  ).map(
    ([list, label]): SettingsListDef => ({
      key: `spare_${list}`,
      group: "Spare parts",
      label,
      where: "Spare quotation parts list",
      fields: [
        { key: "partNo", label: "Part No.", max: 40 },
        { key: "partName", label: "Part name", max: 200 },
      ],
      extra: "Section",
      byLabel: "Last changed by",
    }),
  ),
];

export const settingsListDef = (key: unknown): SettingsListDef | null => SETTINGS_LISTS.find((l) => l.key === key) ?? null;

export interface SettingsRow {
  id: string;
  values: Record<string, string>;
  extra?: string;
  addedBy: string | null;
  addedAt: string | null;
  active: boolean;
  /** Why it can't be edited or hidden (the rubber "Others" = X). */
  locked?: string;
}
