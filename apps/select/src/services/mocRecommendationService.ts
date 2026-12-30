import apiClient from "./apiClient";

// Master option lists for the per-component MOC panel's manual dropdowns —
// mirrors src/lib/moc-ai-suggestion.ts (server-side, can't be imported into
// a client component since that file has no "use client"/DB dependency
// concerns but keeping the lists independently defined avoids ever needing
// to import a server-only module from client code).
export const MOC_AI_MATERIALS = [
  "CI IS210 FG 260",
  "Mild Steel",
  "SS304",
  "SS316",
  "SS316L",
  "SDSS 2507",
  "DSS 2505",
  "Hastelloy",
  "Ni-Hard CI",
  "SS410",
  "Others"
] as const;

// Per-component lists (house rules, 2026-10-13). "Others" lets the user type
// any material; the AI's answers follow the same lists (lib/moc-ai-suggestion.ts
// MOC_COMPONENT_OPTIONS - keep the two in step).
const SS_GRADES = ["SS304", "SS316", "SS316L"] as const;

/** Bearing Housing (or close-coupled drive end): CI as standard. */
export const BEARING_HOUSING_MATERIALS = ["CI IS210 FG 260", "Others"] as const;
/** Base Plate / Mounting Plate. */
export const PLATE_MATERIALS = ["Mild Steel", ...SS_GRADES, "Others"] as const;
/** Tie Rod and Nut & Bolt. */
export const FASTENER_MATERIALS = ["Mild Steel", ...SS_GRADES, "Others"] as const;
/** Stator Sleeve. */
export const STATOR_SLEEVE_MATERIALS = ["Mild Steel", ...SS_GRADES, "Others"] as const;
/** Cast iron and mild steel are never a shaft or rotor material. */
const NOT_FOR_SHAFT_OR_ROTOR: readonly string[] = ["Others", "CI IS210 FG 260", "Mild Steel"];
/** Shaft: the standard list with SS410 as "SS410 HT" (heat treated), plus Tool Steel. */
export const SHAFT_MATERIALS = [
  ...MOC_AI_MATERIALS.filter((m) => !NOT_FOR_SHAFT_OR_ROTOR.includes(m)).map((m) => (m === "SS410" ? "SS410 HT" : m)),
  "Tool Steel",
  "Others",
] as const;
/** Rotor: the standard list with SS410 as "SS410 HT HCP" (heat treated, hard-chrome plated), plus Tool Steel. */
export const ROTOR_MATERIALS = [
  ...MOC_AI_MATERIALS.filter((m) => !NOT_FOR_SHAFT_OR_ROTOR.includes(m)).map((m) => (m === "SS410" ? "SS410 HT HCP" : m)),
  "Tool Steel",
  "Others",
] as const;

// The Pump & Qty rubber list (pump_code_option, user 2026-12-31); a saved value no
// longer listed (FG Nitrile, Natural...) shows under "Others" with its text.
export const MOC_AI_ELASTOMERS = [
  "Nitrile",
  "EPDM",
  "Viton",
  "HNBR",
  "Food Grade Nitrile",
  "Food Grade EPDM",
  "Others"
] as const;

// Mirrors src/lib/moc-ai-suggestion.ts's MOC_AI_PROVIDERS — kept as an
// independent client-side literal for the same reason MOC_AI_MATERIALS is
// (that file has server-only concerns and can't be imported into a client
// component). Gemini was removed; Anthropic is the only provider now.
export const MOC_AI_PROVIDERS = [
  { value: "anthropic", label: "Claude Haiku 5.5" },
] as const;
export type MocAiProvider = (typeof MOC_AI_PROVIDERS)[number]["value"];

export interface MocComponentSuggestions {
  bearingHousing: string;
  /** Horizontal pump types. */
  basePlate: string;
  /** Vertical pump types - a different component, not a renamed base plate. */
  mountingPlate: string;
  tieRod: string;
  nutBolt: string;
  pumpHousing: string;
  rotor: string;
  shaft: string;
  statorRubber: string;
  /** Stator sleeve - wetted on Vertical pumps, structural on Horizontal. */
  statorSleeve: string;
  sealRecommendation: string;
  /** MOC of the recommended seal - mechanical seal body/face/O-ring, or the
   * gland packing material. */
  sealMoc: string;
  /** Short (1-2 sentence) reason for the seal pick specifically. */
  sealRationale: string;
  /** Detailed multi-paragraph engineering report — rendered in the Summary
   * panel and exported to PDF. */
  summary: string;
  /** 1-3 alternative material/elastomer combinations with trade-off notes. */
  alternatives: string;
  /** Per component (keyed like the fields above): why the material was picked
   *  and up to 2 alternatives with reasons - chips in the MOC table. */
  componentChoices?: Partial<Record<string, { reason: string; alternatives: { material: string; reason: string }[] }>>;
  /** Tokens this generation used (all attempts together; output includes
   *  thinking). Shown on the MOC step after Generate; not saved. */
  usage?: { inputTokens: number; outputTokens: number; attempts: number };
}

/** Why the AI path produced no suggestion: "not_configured" = no usable API
 * key; "failed" = key present but the upstream call errored or was blocked.
 * The UI maps these to different messages. */
export type MocAiUnavailable = { unavailable: "not_configured" | "failed" };

/** Advisory AI-generated per-component MOC/elastomer/sealing suggestion (not
 * a verified spec) — scoped to whatever process data the wizard has
 * collected so far. Resolves to the suggestion on success, or a
 * `{ unavailable }` reason otherwise (distinguish with `"unavailable" in x`).
 * Only throws on a genuine transport/HTTP error (axios), which the caller
 * treats as a failed request. Uses Anthropic (Claude Haiku) server-side. */
export const getMocAiSuggestion = async (input: {
  media: string;
  /** Operating-Conditions pump type - decides the stator sleeve wetted status. */
  pumpType?: string;
  /** Pump Support and Drive Arrangement from the Specifications step. */
  pumpSupport?: string;
  head?: string;
  headUnit?: string;
  ph?: string;
  temperatureC?: string;
  viscosityCp?: string;
  sg?: string;
  capacity?: string;
  capacityUnit?: string;
  solidPct?: string;
  solidSize?: string;
  solidType?: string;
  /** Legacy free-text client requirements (kept for old drafts saved before
   * the field became a file upload). */
  clientRequirements?: string;
  /** Project id, used by the server to fetch any uploaded client-
   * requirements file (image or PDF) and attach it to the model call. */
  projectId?: string;
  /** Tag id. Preferred over projectId; server falls back to the project's
   * Default tag when only projectId is supplied. */
  tagId?: string;
  /** Which LLM to use — defaults server-side to "anthropic" if omitted. */
  provider?: MocAiProvider;
}): Promise<MocComponentSuggestions | MocAiUnavailable> => {
  const { data } = await apiClient.post<MocComponentSuggestions | MocAiUnavailable>(
    "/moc-recommendation/ai-suggest",
    input
  );
  return data;
};
