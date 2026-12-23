// The pump parts lists a spare quotation picks from. The same lists as SO to
// Dispatch's part drawings (apps/so2dispatch/lib/part-drawings.ts, from
// Parts_List_1.xlsx); keep the two in step. Client-safe.

export type PartListItem = { section: string; part_no: string; part_name: string };

/** The parts list for a Rota pump (MMP), from Parts_List_1.xlsx and (2026-12-23) the MMP
 *  spare parts sheets - SO to Dispatch's part drawings keep the Parts_List_1.xlsx ones. */
export const ROTA_PUMP_PARTS: PartListItem[] = [
  { section: "Main Parts", part_no: "2011", part_name: "Body" },
  { section: "Main Parts", part_no: "2013", part_name: "Stud For Body Both Side" },
  { section: "Main Parts", part_no: "2014", part_name: "Nut & Spring Washer For Item No. 2013" },
  { section: "Main Parts", part_no: "2016", part_name: "Gasket For Side Cover Drive End" },
  { section: "Main Parts", part_no: "2021", part_name: "Rotor" },
  { section: "Main Parts", part_no: "2022", part_name: "Key For Rotor" },
  { section: "Main Parts", part_no: "2023", part_name: "Wedge" },
  { section: "Main Parts", part_no: "2024", part_name: "Allen Bolts For Wedge Fitting" },
  { section: "Main Parts", part_no: "2032", part_name: "Bush For Flap" },
  { section: "Main Parts", part_no: "2033", part_name: "End-plate For Flap" },
  { section: "Main Parts", part_no: "2034", part_name: "Gasket For End Plate Flap" },
  { section: "Main Parts", part_no: "2035", part_name: "Stud For Flap End Plate" },
  { section: "Main Parts", part_no: "2036", part_name: "Nut & Washer For Stud" },
  { section: "Main Parts", part_no: "2225", part_name: "Drive Shaft" },
  { section: "Main Parts", part_no: "2215", part_name: "Side Cover Drive End" },
  { section: "Main Parts", part_no: "2231", part_name: "Flap" },
  { section: "Main Parts", part_no: "2232", part_name: "Tapered Bolt" },
  { section: "Drive End Parts", part_no: "4041", part_name: "Plummer Block" },
  { section: "Drive End Parts", part_no: "4042", part_name: "Roller Bearing Drive End" },
  { section: "Drive End Parts", part_no: "4043", part_name: "Plummer Block Cover Pump Side" },
  { section: "Drive End Parts", part_no: "4044", part_name: "Plummer Block Cover Coupling Side" },
  { section: "Drive End Parts", part_no: "4045", part_name: "Bolt For Part No. 4043 & 4044" },
  { section: "Drive End Parts", part_no: "4046", part_name: "Felt Ring For Part No. 4033" },
  { section: "Drive End Parts", part_no: "4047", part_name: "Felt Ring For Part No. 4044" },
  { section: "Drive End Parts", part_no: "4054", part_name: "Bush For End DE Side Cover" },
  { section: "Non-Drive End Parts", part_no: "4021", part_name: "Side Cover Non-drive End" },
  { section: "Non-Drive End Parts", part_no: "4022", part_name: "Gasket For Side Cover Non- Drive End" },
  { section: "Non-Drive End Parts", part_no: "4023", part_name: "Bush Housing" },
  { section: "Non-Drive End Parts", part_no: "4024", part_name: "Gasket For Bush Housing" },
  { section: "Non-Drive End Parts", part_no: "4025", part_name: "Stud For Bush Housing" },
  { section: "Non-Drive End Parts", part_no: "4026", part_name: "Nut & Washer For Bush Housing Stud" },
  { section: "Non-Drive End Parts", part_no: "4027", part_name: "Bearing Housing Non-drive End" },
  { section: "Non-Drive End Parts", part_no: "4028", part_name: "Bush Bearing Non-drive End" },
  { section: "Non-Drive End Parts", part_no: "4029", part_name: "Plate For Part No. 4027" },
  { section: "Non-Drive End Parts", part_no: "4030", part_name: "Bush Gunmetal Non-drive End" },
  { section: "Non-Drive End Parts", part_no: "4031", part_name: "Bolt For Part No. 4023" },
  // From the MMP spare parts sheets (user, 2026-12-23): gland packed and mechanical seal
  // builds in one list; 4048 has a name for each; the seal's lettered sub-parts have no no.
  { section: "Gland Packed System Parts", part_no: "4051", part_name: "Stuffing Box" },
  { section: "Gland Packed System Parts", part_no: "4052", part_name: "Gasket For Stuffing Box" },
  { section: "Gland Packed System Parts", part_no: "4053", part_name: "Bush For Side Cover" },
  { section: "Gland Packed System Parts", part_no: "4054", part_name: "Bush For Stuffing Box" },
  { section: "Gland Packed System Parts", part_no: "4056", part_name: "Gland Packing Set" },
  { section: "Gland Packed System Parts", part_no: "4057", part_name: "'O' Ring For Stuffing Box" },
  { section: "Gland Packed System Parts", part_no: "4058", part_name: "Water Coolant" },
  { section: "Gland Packed System Parts", part_no: "4059", part_name: "Nipple For Water Coolant" },
  { section: "Gland Packed System Parts", part_no: "4062", part_name: "'O' Ring For Water Coolant" },
  { section: "Gland Packed System Parts", part_no: "4063", part_name: "Oil Seal For Gland" },
  { section: "Gland Packed System Parts", part_no: "4064", part_name: "Oil Seal Cover" },
  { section: "Gland Packed System Parts", part_no: "4065", part_name: "Bolt For Part No. 4064" },
  { section: "Gland Packed System Parts", part_no: "4068", part_name: "Gland" },
  { section: "Gland Packed System Parts", part_no: "4069", part_name: "Tie Rod For Gland Plate With Nut Washer" },
  { section: "Gland Packed System Parts", part_no: "4070", part_name: "Gasket For Gland" },
  { section: "Gland Packed System Parts", part_no: "4071", part_name: "Gland Plate" },
  { section: "Gland Packed System Parts", part_no: "4072", part_name: "Bolt For 4071" },
  { section: "Mechanical Seal Parts", part_no: "9001", part_name: "Gland" },
  { section: "Mechanical Seal Parts", part_no: "9002", part_name: "Cooling Jacket" },
  { section: "Mechanical Seal Parts", part_no: "9003", part_name: "Cooling Jacket Bolt" },
  { section: "Mechanical Seal Parts", part_no: "9004", part_name: "Water Seal" },
  { section: "Mechanical Seal Parts", part_no: "9005", part_name: "'O' Ring For The Gland" },
  { section: "Mechanical Seal Parts", part_no: "9006", part_name: "Inlet Cooling Water Plug" },
  { section: "Mechanical Seal Parts", part_no: "9007", part_name: "Outlet Cooling Water Plug" },
  { section: "Mechanical Seal Parts", part_no: "9008", part_name: "Gasket For Gland" },
  { section: "Mechanical Seal Parts", part_no: "9009", part_name: "Key For Stationary (9010)" },
  { section: "Mechanical Seal Parts", part_no: "9010", part_name: "Stationary" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Stationary: Stationary Seal" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Stationary: Stationary Seal 'O' Ring" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Stationary: Mating Face" },
  { section: "Mechanical Seal Parts", part_no: "9011", part_name: "Rotary" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Rotary Seal" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Rotary 'O' Ring" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Rotary Seal Grub Screw" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Pusher Collar" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Pusher Collar Grub Screw" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Pusher Collar Allen Bolt" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Spring" },
  { section: "Mechanical Seal Parts", part_no: "-", part_name: "Rotary: Mating Face" },
  { section: "Tightening Plate", part_no: "4048", part_name: "Plate For Part No. 4051" },
  { section: "Tightening Plate", part_no: "4048", part_name: "Tightening Plate For Part No. 9001" },
  { section: "Tightening Plate", part_no: "4049", part_name: "Stud For Part No. 4048" },
  { section: "Tightening Plate", part_no: "4050", part_name: "Nut & Washer For Stud (Part No. 4049)" },
  { section: "Miscellaneous Parts", part_no: "2061", part_name: "Name Plate" },
  { section: "Miscellaneous Parts", part_no: "2062", part_name: "Rivet For Name Plate" },
  { section: "Miscellaneous Parts", part_no: "2071", part_name: "Shaft Key For Coupling" },
];

/** The parts list for a Screw pump (PCP), from Parts_List_1.xlsx and (2026-12-23) the PCP
 *  latest spare parts sheet only (older names dropped); Miscellaneous Items have no part no. */
export const SCREW_PUMP_PARTS: PartListItem[] = [
  { section: "Parts", part_no: "210", part_name: "Bearing Housing" },
  { section: "Parts", part_no: "211", part_name: "Suction Housing" },
  { section: "Parts", part_no: "2114", part_name: "Leg (Optional)" },
  { section: "Parts", part_no: "213", part_name: "End Plate" },
  { section: "Parts", part_no: "2135", part_name: "End Plate Support" },
  { section: "Parts", part_no: "214", part_name: "Bearing Cover" },
  { section: "Parts", part_no: "215", part_name: "Grease Seal Housing" },
  { section: "Parts", part_no: "216", part_name: "Gland" },
  { section: "Parts", part_no: "217", part_name: "Stuffing Box" },
  { section: "Parts", part_no: "2173", part_name: "Stuffing Box Gasket" },
  { section: "Parts", part_no: "218", part_name: "Grease Seal" },
  { section: "Parts", part_no: "219", part_name: "Shaft Key" },
  { section: "Parts", part_no: "220", part_name: "Shaft" },
  { section: "Parts", part_no: "221", part_name: "Bearing Support Ring" },
  { section: "Parts", part_no: "222", part_name: "Bearing Spacer" },
  { section: "Parts", part_no: "2241", part_name: "Adjustment Bolt for P. No. 2242" },
  { section: "Parts", part_no: "2242", part_name: "Taper Roller Bearing" },
  { section: "Parts", part_no: "225", part_name: "Circlip Lock" },
  { section: "Parts", part_no: "226", part_name: "Shaft Head" },
  { section: "Parts", part_no: "2261", part_name: "Grub Screw" },
  { section: "Parts", part_no: "227", part_name: "Coupling Rod" },
  { section: "Parts", part_no: "2274", part_name: "Holder" },
  { section: "Parts", part_no: "2294", part_name: "Threaded Pin" },
  { section: "Parts", part_no: "2295", part_name: "Washer" },
  { section: "Parts", part_no: "2296", part_name: "Nut" },
  { section: "Parts", part_no: "230", part_name: "Sleeve" },
  { section: "Parts", part_no: "231", part_name: "Pin" },
  { section: "Parts", part_no: "2325", part_name: "Oil Retainer" },
  { section: "Parts", part_no: "233", part_name: "Sleeve Ring" },
  { section: "Parts", part_no: "234", part_name: "Rotor" },
  { section: "Parts", part_no: "2341", part_name: "Rotor Head" },
  { section: "Parts", part_no: "236", part_name: "Stator" },
  { section: "Parts", part_no: "237", part_name: "Deflector" },
  { section: "Parts", part_no: "239", part_name: "Grease Nipple" },
  { section: "Parts", part_no: "240", part_name: "Felt Ring for P. No. 214" },
  { section: "Parts", part_no: "241", part_name: "Gland Packing" },
  { section: "Parts", part_no: "244", part_name: "Gland Bolt" },
  { section: "Parts", part_no: "245", part_name: "Nut (for P.No. 244)" },
  { section: "Parts", part_no: "246", part_name: "Plug 3/4\" BSW (for Drain)" },
  { section: "Parts", part_no: "250", part_name: "Bolt (for P.No. 214)" },
  { section: "Parts", part_no: "255", part_name: "Tie Rod Standard" },
  { section: "Parts", part_no: "2551", part_name: "Tie Rod for Leg (Optional)" },
  { section: "Parts", part_no: "256", part_name: "Nut (for P.No. 255)" },
  { section: "Parts", part_no: "257", part_name: "Spring Washer (For P.No.255)" },
  { section: "Parts", part_no: "258", part_name: "Stud" },
  { section: "Parts", part_no: "259", part_name: "Nut (For P.No.258)" },
  { section: "Parts", part_no: "262", part_name: "Stator Gasket" },
  { section: "Miscellaneous Items", part_no: "-", part_name: "Anchor Bolt" },
  { section: "Miscellaneous Items", part_no: "-", part_name: "Foundation Bolt" },
  { section: "Miscellaneous Items", part_no: "-", part_name: "Base Plate" },
  { section: "Miscellaneous Items", part_no: "-", part_name: "Hook for Lifting" },
];

/** Which parts list a spare model picks from; OTHER has none - every part is typed
 *  with its part no. and name (user, 2026-11-11). */
export type SparePumpKind = "PCP" | "MMP" | "OTHER";

export const partListFor = (pumpKind: SparePumpKind): PartListItem[] =>
  pumpKind === "MMP" ? ROTA_PUMP_PARTS : pumpKind === "OTHER" ? [] : SCREW_PUMP_PARTS;

/** Parts named by hand rather than picked from a list. */
export const OTHER_PART_SECTION = "Others";

// --- Kept in the database (user, 2026-11-17) -----------------------------------
// The lists above seed spare_part_list_items; the part picker reads and edits that
// table (app/api/spare-parts), so parts added under Others are there next time.

/** A part of a spare parts list as stored. */
export type SparePart = PartListItem & { id: string };

/** "PCP" | "MMP" | "OTHER", or null. */
export function sparePartListFrom(v: unknown): SparePumpKind | null {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "PCP" || s === "MMP" || s === "OTHER" ? s : null;
}

/** A part's no. and name as typed, or what's wrong. */
export function sparePartInput(body: Record<string, unknown>): { partNo: string; partName: string } | string {
  const partName = typeof body.partName === "string" ? body.partName.trim().slice(0, 200) : "";
  const partNo = typeof body.partNo === "string" ? body.partNo.trim().slice(0, 40) : "";
  return partName ? { partNo, partName } : "Give the part a name.";
}
