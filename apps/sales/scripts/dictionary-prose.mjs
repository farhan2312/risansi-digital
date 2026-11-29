// What the tables and columns of this database MEAN.
//
// Read by scripts/build-dictionary.mjs, which merges this with the live schema
// and writes data_dictionary_tables / data_dictionary_columns for the chatbot
// to read. Structure is generated; everything in this file is written by hand.
//
// It lives in the repo rather than in the database on purpose. Prose typed
// into a table is prose nobody reviews, nobody diffs, and the next refresh
// silently overwrites. Here it goes through a pull request like any other
// change, and a column whose meaning is wrong can be traced to the commit that
// made it wrong.
//
// Writing rules, so the bot gets something it can act on:
//   · Say what the column means to the business, not what its type is. The
//     bot can already read the type.
//   · Where a value can be misread by orders of magnitude, say so in
//     scaleWarning. Crores versus rupees is the one that matters most here.
//   · Where a column is dead, half-filled or superseded, say that. A column
//     at 0% fill is worse than a missing column: SQL against it succeeds and
//     returns nothing.
//   · Name the right column when there is a wrong one. "Use X, not Y" is the
//     single most useful sentence in this file.

// ── Tables the dictionary deliberately does not cover ─────────────────────
//
// Everything here is either a frozen copy of data that lives elsewhere, or the
// application's own plumbing. Documenting them would invite the bot to query
// them, and every answer it got would be stale or meaningless.
export const EXCLUDE = [
  // The complaints module as it stood before the October 2026 redesign. Frozen
  // on 28 Oct 2026; the live tables are complaints / complaint_*.
  'archive_complaints_20261028',
  'archive_complaint_attachments_20261028',
  'archive_complaint_parts_20261028',
  'archive_complaint_photos_20261028',
  'archive_complaint_renumber_20261028',
  'archive_complaint_service_visits_20261028',
  'archive_complaint_stage_log_20261028',
  'archive_complaint_updates_20261028',
  'archive_notifications_20261028',
  // Pre-merge copies of opportunities that were folded into another record.
  'opportunities_merge_archive',
  // Columns dropped by migration 0062, kept only so the drop was reversible.
  'retired_columns_0062',
  // The migration runner's own ledger.
  'schema_migrations',
  // 250,000 rows of which page somebody opened. Useful for us, not an answer
  // to any business question.
  'page_activity',
  // Upload receipts: which spreadsheet a batch of rows came from. The rows
  // themselves are in client_revenue_uploaded / client_pumps / clients.
  'revenue_upload_log',
  'pump_upload_log',
  'outstanding_upload_log',
];

// ── Conventions ──────────────────────────────────────────────────────────
//
// This schema names things consistently, so most of its 1,300 columns can be
// described once. These apply to any column of that name on any table, unless
// the table below says something more specific. {table} is substituted.
export const CONVENTIONS = {
  id: 'Surrogate primary key. Internal only — it is not a reference anybody at Risansi would recognise or quote.',

  created_at: 'When the {table} row was first written.',
  updated_at: 'When the {table} row was last changed. Not a business date: an edit to a typo moves it.',
  entered_at: 'When this was keyed in.',
  added_at: 'When this was added.',
  uploaded_at: 'When the file was uploaded.',
  changed_at: 'When the change recorded on this row happened.',
  synced_at: 'When this row was last refreshed from the upstream system.',
  deleted_at: 'Soft delete. Non-null means the row is archived and must be excluded. Nothing in this database is hard-deleted, so every query over this table needs "deleted_at IS NULL".',

  created_by: 'Email address of whoever created the row, as free text. Not a foreign key — it is a snapshot of the login at the time, and the account may since have been renamed or removed.',
  updated_by: 'Email address of whoever last changed the row, as free text. Not a foreign key.',
  entered_by: 'Email address of whoever keyed this in, as free text. Not a foreign key.',
  added_by: 'Who added the row.',
  changed_by: 'Email address of whoever made the change, as free text. Not a foreign key.',
  actor_email: 'Email address of the person who performed the action, as free text. Not a foreign key.',

  notes: 'Free text typed by a rep. Useful to quote, useless to aggregate or filter on.',
  sort_order: 'Display order within the parent record. Carries no meaning beyond the order somebody chose.',

  client_id: 'The client this belongs to. Join clients on clients.id, and exclude clients.deleted_at IS NOT NULL.',
  opportunity_id: 'The opportunity this belongs to.',
  visit_id: 'The visit this belongs to.',
  complaint_id: 'The complaint this belongs to.',
  exhibition_id: 'The exhibition this belongs to.',
  meeting_id: 'The exhibition meeting this belongs to.',
  task_id: 'The task this belongs to.',
  bug_id: 'The bug report this belongs to.',
  expense_id: 'The expense line this belongs to.',
  report_id: 'The saved report this belongs to.',
  team_id: 'The exhibition team member this belongs to.',
  upload_id: 'Which upload batch wrote the row, so a bad upload can be undone as a unit.',

  user_id: 'The user this row is about → users.id.',
  rep_id: 'The rep this row is about → users.id.',
  entity_type: 'What kind of record this entry refers to, as a plain string. There is no foreign key, so the record may since have gone.',
  entity_id: 'Which record this entry refers to, by its id in the table named by entity_type.',

  // Document and image mechanics. Identical on a dozen attachment tables.
  file_name: 'Name of the uploaded file.',
  mime_type: 'Content type of the uploaded file.',
  mime: 'Content type of the uploaded file.',
  byte_size: 'Size of the uploaded file in bytes.',
  caption: 'A caption somebody typed for the file.',
  uploaded_by: 'Who uploaded the file.',
  uploaded_by_name: 'Name of whoever uploaded it, snapshotted so the entry still reads after a rename.',
  storage_url: 'Where the file is stored, for files kept outside the database.',
  size: 'Size of the uploaded file in bytes.',
  bytes: 'The file itself, held in the database. Never select it: it pulls megabytes per row and answers nothing. file_name and the size column are what you want.',
  image_bytes: 'The image itself, held in the database. Never select it.',
  ip: 'IP address the request came from, captured for audit.',
  user_agent: 'Browser and device the request came from, captured for audit.',
  reopened_by: 'Who reopened it.',
  reopened_at: 'When it was reopened.',

  // Comment threads.
  author_email: 'Email address of whoever wrote the entry, as free text. Not a foreign key.',
  author_name: 'Name of the author, snapshotted so the comment still reads after a rename.',
  body: 'The text of the entry.',

  // Who did what, when. These pair up across many tables.
  resolved_by: 'Who resolved it.',
  resolved_at: 'When it was resolved.',
  closed_by: 'Who closed it.',
  closed_at: 'When it was closed, which is at or after resolution.',
  completed_by: 'Who completed it.',
  completed_at: 'When it was completed.',
  submitted_by: 'Who submitted it for a decision.',
  submitted_at: 'When it was submitted.',
  decided_by: 'Who decided.',
  decided_at: 'When the decision was taken.',
  granted_by: 'Who granted it.',
  granted_at: 'When it was granted.',
  reviewed_by: 'Who reviewed it.',
  reviewed_at: 'When it was reviewed.',
  corrected_by: 'Who made the correction.',
  corrected_at: 'When the correction was made.',
  assigned_by: 'Who assigned it.',
  assigned_at: 'When it was assigned.',
  logged_by: 'Who logged it.',
  checked_by: 'Who filled the form in.',
  recorded_by: 'Who recorded it.',
  recorded_at: 'When it was recorded.',
  created_by_name: 'Name of the creator, snapshotted so the row still reads after a rename.',
  ended_by: 'Who ended it.',
  ended_at: 'When it ended.',
  expires_at: 'When it stops being valid.',

  designation: 'The job title, as whoever entered it wrote it.',
  lat: 'Latitude where this was recorded.',
  lng: 'Longitude where this was recorded.',
};

// ── Column families ─────────────────────────────────────────────────────
//
// Some tables were imported from spreadsheets and carry a column per
// competitor, per duty, per risk. Writing fifty near-identical sentences by
// hand invites fifty chances to paste the wrong name into one of them, and a
// dictionary that says netzsch_pcp counts Gita pumps is worse than one that
// says nothing. A rule per family is written once and cannot drift.
//
// These are as precise as hand-written prose, so they count as documented.
// `match` is tested against the column name; `tables` limits where it applies.

// The makes in competitor_installed_base, as the column prefixes spell them.
const MAKES = {
  ril: 'Risansi', roto: 'Roto', rotomac: 'Rotomac', gita: 'Gita', psp: 'PSP',
  syno: 'Syno', ropman: 'Ropman', myto: 'Myto', vikas: 'Vikas',
  newpumps: 'New Pumps', indopump: 'Indopump', tushaco: 'Tushaco',
  yaswant: 'Yaswant', shivam: 'Shivam', saksham: 'Saksham', alpha: 'Alpha',
  gajanan: 'Gajanan', chandra_helicon: 'Chandra Helicon', netzsch: 'Netzsch',
  akanshi: 'Akanshi', pragati: 'Pragati', ravalgoan: 'Ravalgaon', ropar: 'Ropar',
  rotor_flow: 'Rotor Flow', naishit: 'Naishit', delta: 'Delta', varun: 'Varun',
  npi: 'NPI', hydroprocav: 'Hydroprocav', sre: 'SRE', span_engg: 'Span Engineering',
  pandey: 'Pandey', mahalaxmi: 'Mahalaxmi', sintech: 'Sintech', elite: 'Elite',
  mather: 'Mather', vs_engg: 'VS Engineering', others: 'makes not listed separately',
};
const PUMP_KIND = { pcp: 'progressive cavity pumps', mmp: 'multi-mode pumps' };

// The duties a sugar mill runs pumps on, as the visit form asks about them.
const DUTIES = {
  molasses: 'molasses', magma: 'magma', syrup: 'syrup', massecuite: 'massecuite',
  melt: 'melt', dosing: 'dosing', other: 'duties other than the ones listed',
};

export const PATTERNS = [
  {
    tables: ['competitor_installed_base'],
    match: /^([a-z_]+?)_(pcp|mmp)$/,
    spec: ([, make, kind]) => {
      if (!MAKES[make]) return null;
      return {
        description: make === 'others'
          ? `${PUMP_KIND[kind][0].toUpperCase()}${PUMP_KIND[kind].slice(1)} at this site from ${MAKES.others}.`
          : `${PUMP_KIND[kind][0].toUpperCase()}${PUMP_KIND[kind].slice(1)} of ${MAKES[make]} make installed at this site.`,
        unit: 'count of pumps',
        notes: 'Defaults to 0, so a zero means either none installed or nobody checked. The two cannot be told apart.',
      };
    },
  },
  {
    tables: ['visit_sugar_report'],
    match: /^(ril|other)_(screw|rota)_([a-z]+)$/,
    spec: ([, whose, type, duty]) => {
      if (!DUTIES[duty]) return null;
      const pump = type === 'screw' ? 'Screw pumps' : 'Rotary pumps';
      const owner = whose === 'ril' ? 'Risansi' : 'competitors';
      return {
        description: `${pump} supplied by ${owner} running on ${DUTIES[duty]} at this mill, as counted on the visit.`,
        unit: 'count of pumps',
        notes: `Compare with ${whose === 'ril' ? 'other' : 'ril'}_${type}_${duty} to get share of this duty.`,
      };
    },
  },
  {
    tables: ['visit_sugar_report'],
    match: /^has_([a-z_]+)$/,
    spec: ([, what]) => ({
      description: `Whether the mill reported ${what.replace(/_/g, ' ')} at this visit. The detail, where there is any, is in the matching *_detail column.`,
    }),
  },
  {
    tables: ['complaints'],
    match: /^risk_([a-z_0-9]+)$/,
    spec: ([, risk]) => ({
      description: `Risk flag: whether the failure involved ${risk.replace(/_/g, ' ')}. One of the inputs the severity is derived from.`,
      notes: 'Most of these flags were added with the Oct 2026 redesign and are empty; check fill_pct before relying on one.',
    }),
  },
];

// Columns whose NAME alone marks them, on any table. Applied before the
// per-table prose, which can override.
export const CONVENTION_SENSITIVITY = [
  [/^password_hash$/, 'secret', 'A bcrypt hash. Never read it, never return it, never compare it in SQL.'],
  [/(^|_)(bytes|image_bytes)$/, 'internal', 'Raw file bytes. Selecting this pulls megabytes per row and tells you nothing; read file_name and byte_size instead.'],
  [/(^|_)(phone|mobile|whatsapp)$/, 'pii', "A named individual's phone number."],
  [/(^|_)email$/, 'internal', 'An email address. Use it to identify or join; do not put it in an answer unless the question was about who.'],
  [/^(ip|user_agent)$/, 'internal', 'Captured for audit. Not an answer to a business question.'],
];

// ── Domains ──────────────────────────────────────────────────────────────
export const DOMAINS = {
  'Core spine': [
    'clients', 'users', 'contacts', 'tour_routes', 'client_secondary_reps',
    'manager_reps', 'user_departments', 'industries',
  ],
  'Sales pipeline': [
    'opportunities', 'opportunity_items', 'opportunity_sales_orders',
    'opportunity_purchase_orders', 'opportunity_stage_log', 'opportunity_invoices',
    'opportunity_offer_revisions', 'opportunity_quotation_files',
    'opportunity_remarks', 'opportunity_comments', 'orders', 'order_corrections',
    'so_orders',
  ],
  'Visits and field reports': [
    'visits', 'visit_sugar_report', 'visit_nonsugar_report', 'visit_photos',
    'equipment', 'tasks', 'task_updates',
  ],
  'Revenue and installed base': [
    'client_revenue_uploaded', 'client_pumps', 'client_comments',
    'competitors', 'competitor_installed_base', 'competitor_sightings',
  ],
  'Service and support': [
    'complaints', 'complaint_updates', 'complaint_stage_log', 'complaint_parts',
    'complaint_attachments', 'complaint_photos', 'complaint_service_visits',
    'complaint_lookups', 'complaint_sla_thresholds', 'complaint_action_assignment',
    'complaint_edit_grants', 'bugs', 'bug_screenshots',
  ],
  'Exhibitions': [
    'exhibitions', 'exhibition_team', 'exhibition_team_days', 'exhibition_approvals',
    'exhibition_meetings', 'exhibition_meeting_contacts', 'exhibition_meeting_cards',
    'exhibition_expenses', 'exhibition_expense_files', 'exhibition_reviews',
  ],
  'Targets and reporting': ['rep_targets', 'custom_reports', 'custom_report_shares'],
  'Operations and audit': [
    'audit_log', 'auth_audit', 'assignment_audit', 'notifications',
    'notification_runs', 'app_settings',
  ],
};

// Shorthand used in several places below.
const CR = 'Crore INR (1 = 10,000,000 INR)';
const CRORE_TRAP =
  'In CRORES, not rupees. A row reading 1.5 means ₹1.5 crore = ₹15,000,000. '
  + 'Multiply by 10,000,000 before comparing with any column whose name ends _inr.';
const INR = 'INR (rupees)';

export const TABLES = {
  // ══ Core spine ═══════════════════════════════════════════════════════
  clients: {
    relevance: 'core',
    purpose:
      'Every company Risansi sells to, has sold to, or hopes to sell to. The spine of the '
      + 'database: opportunities, visits, complaints, revenue and installed pumps all hang off it.',
    grain: 'One row per customer account.',
    joinHints:
      'clients.id is the target of almost every client_id in the schema. '
      + 'Who owns the account: clients.primary_rep_id → users.id, plus any number of secondary reps '
      + 'in client_secondary_reps. A rep "covers" a client if they are either.',
    gotchas:
      'ALWAYS add "deleted_at IS NULL". 552 of 3,055 rows are archived — merged duplicates and '
      + 'closed accounts — and they are still joinable, so forgetting it inflates every count by '
      + 'about a fifth. status is a plain text column with no CHECK constraint, so the six values '
      + 'listed are what is there today, not what is enforced. Names are stored UPPERCASE. '
      + 'zone, klpd and weightage_score are completely empty.',
    questions: [
      'How many active clients do we have in Maharashtra?',
      'Which clients has Anil Vankudre got?',
      'List the sugar mills we have never visited',
      'Which accounts owe us money?',
    ],
    columns: {
      code: 'The client code people actually quote, e.g. "AV", "NI". Unique. A lead that has not been converted yet gets an auto-generated code beginning LEAD_.',
      legal_name: 'Registered company name, stored UPPERCASE. This is the name to match on and to show.',
      trade_name: 'Trading name where it differs from the legal one. Filled on 1 row of 3,055 — effectively unused.',
      group_name: 'The parent group, for mills owned in common. Set on about 200 rows.',
      country: "Defaults to 'India'. Export accounts carry their own country.",
      zone: 'EMPTY on every row. The zone that is actually used lives on tour_routes.zone and users.zone.',
      state: 'Indian state, or the nearest equivalent abroad. Blank on about 500 rows.',
      city: 'City. Blank on about 340 rows.',
      google_maps_url: 'A pin a rep dropped for the site. Set on about a sixth of rows.',
      market_type: { description: 'Domestic or Export, as a property of the account.', notes: 'Not to be confused with opportunities.market, which records the same split per deal and in UPPERCASE.' },
      industry: 'Free-ish text naming the industry; the canonical list is in the industries table.',
      is_sugar: 'True for sugar-industry accounts. The sugar/non-sugar split drives which visit report form a rep fills in.',
      client_type: { description: 'What kind of buyer this is: End User, OEM, Trader, Group (Mills), Merchant Exporter, Head Office, Channel Partner, or Unclassified.', notes: 'A different question from status. Asking for OEM accounts that are Active means ANDing the two, not ORing them.' },
      is_tender: 'True where the account buys through tenders.',
      capacity_bracket: 'Crushing capacity band for a mill: 0-5000, 5001-9000, 9001 & above. Set on about 1 row in 6.',
      tcd: 'Tonnes of cane crushed per day — a sugar mill\'s size. Set on about 580 rows.',
      klpd: 'EMPTY on every row. Was intended for distillery capacity in kilolitres per day.',
      status: {
        description:
          'Where the account stands. PROSPECTIVE_LEAD is a name somebody collected and nothing more; '
          + 'PROSPECTIVE_CLIENT has been qualified but has never ordered; ACTIVE has. INACTIVE has gone '
          + 'quiet, CLOSED has shut down, DUPLICATE is a merge leftover and is normally also archived.',
        notes:
          'Only ACTIVE counts as a customer. "How many clients" almost always means '
          + "status = 'ACTIVE' AND deleted_at IS NULL. The column default still reads 'Prospective', "
          + 'a value no live row holds and nothing writes any more.',
      },
      tier: "OEM/Trader or Standard. Drives how often the account is expected to be visited.",
      since_year: 'Customer since. Free text and genuinely messy: mostly a year like "2017", but some rows hold a full date.',
      last_visit_date: { description: 'Date of the most recent visit.', notes: 'A cache, maintained by the app. The authoritative answer is max(visit_date) from visits.' },
      total_outstanding: { description: 'Money the account owes, from the outstanding upload.', unit: INR, sensitivity: 'internal', notes: 'In RUPEES, unlike most money on this table\'s neighbours. Only as fresh as outstanding_as_of.' },
      outstanding_as_of: 'The date the outstanding figure was true. Without it the figure means nothing.',
      weightage_score: 'EMPTY on every row. An account-scoring idea that was never implemented.',
      tour_id: 'The tour route this client sits on → tour_routes.id. Drives the visit frequency expected of it.',
      primary_rep_id: { description: 'The rep who owns the account → users.id.', notes: 'This, not opportunities.rep_id, is who a deal is credited to. See the gotchas on opportunities.' },
      is_end_client: 'True where this account is the final user rather than a channel to one.',
      focus_industries: 'Industries an OEM or trader sells into. An array, set on 35 rows.',
      import_source: 'Tags rows created by a bulk import rather than by a person, which is how an import is rolled back. "visit-history-2026-10" marks the 58 accounts created by the historic-visit load.',
      visit_waiver: 'Why this client is exempt from the visit-frequency rule: not_required, planned, unreachable, declined or sick_unit. Empty on every row so far.',
      avg_annual_pump_req: 'Pumps the account buys in a typical year. Set on 4 rows.',
      pcp_suppliers: 'Who else supplies them progressive cavity pumps. Set on 6 rows.',
      address: { description: 'Street address of the site. Set on about a third of rows.', sensitivity: 'internal' },
      outstanding_owner_id: 'Who is chasing the outstanding amount. Set on 1 row.',
      outstanding_debtor_code: 'The debtor code the outstanding figure was filed under. Set on 2 rows.',
      ongoing_tenders: 'How many tenders the account currently has running. Set on 1 row.',
      upcoming_tenders: 'Whether tenders are expected. Set on 3 rows.',
      upcoming_tenders_details: 'What those tenders are. Set on 2 rows.',
      visit_waiver_note: 'Why the visit requirement was waived, in words. EMPTY on every row.',
      visit_waiver_until: 'When the waiver lapses. EMPTY on every row.',
      visit_waiver_by: 'Who granted the waiver. EMPTY on every row.',
      visit_waiver_at: 'When it was granted. EMPTY on every row.',
    },
  },

  users: {
    relevance: 'core',
    purpose: 'Everyone with a login: reps, managers, admins and back-office staff.',
    grain: 'One row per person.',
    joinHints:
      'users.id is referenced as rep_id, primary_rep_id, user_id, assigned_to_* and credited_rep_id '
      + 'throughout. A manager\'s team is in manager_reps, not on this row.',
    gotchas:
      'Only 48 of the 54 rows are usable people: is_active = false or status <> \'Approved\' means '
      + 'the account cannot sign in and should not appear in a list of reps. role = \'rep\' is the '
      + 'test for "is a sales rep"; there are 12 of them. rep_code is a mess of two generations '
      + '(two-letter codes like "AV" and slugs like "r-anil-vank") — use name or initials instead.',
    questions: [
      'Who are the sales reps?',
      'Which manager does this rep report to?',
      "What is this rep's target for the year?",
    ],
    columns: {
      email: { description: 'Login address and the identity every created_by / updated_by column points at by text.', sensitivity: 'internal' },
      name: 'Full name, Title Case, one canonical spelling per person across the whole database. This is the column to match a person by.',
      role: 'What they may do: rep, manager, admin, sysadmin, staff, viewer or registry. Sales reps are role = \'rep\'.',
      password_hash: { description: 'Bcrypt hash of the password.', sensitivity: 'secret' },
      must_change_password: 'True after an admin reset, until the person sets their own.',
      is_active: 'False means switched off. An inactive account cannot sign in and owns nothing new.',
      status: 'Approved, Pending or Rejected — the sign-up gate, separate from is_active. Three rejected accounts exist.',
      rep_code: { description: 'Short code for the rep.', notes: 'Two incompatible generations of codes live here. Do not rely on it; use name.' },
      initials: 'Two or three letters, used on compact screens and in some imported data.',
      zone: 'North, South, West or Export — the rep\'s territory. Set on 16 rows.',
      route: 'The named route the rep runs, e.g. "Middle East - Russia". Set on 15 rows.',
      target_cr: { description: 'Annual revenue target.', unit: CR, scaleWarning: CRORE_TRAP, sensitivity: 'internal', notes: 'Superseded by rep_targets, which holds a target per financial year. Prefer that table.' },
      identity_user_id: 'The same person in the shared identity database that handles sign-in. Not a foreign key within this database.',
    },
  },

  contacts: {
    relevance: 'core',
    purpose: 'The named people at each client: who to call, and in what role.',
    grain: 'One row per person at a client. A client may have many.',
    joinHints: 'contacts.client_id → clients.id. is_primary marks the main point of contact.',
    gotchas: 'Phone and email are personal data. Count them, filter on them, do not print them in an answer unless the question was specifically who to contact.',
    questions: ['Who is the main contact at this mill?', 'How many clients have no contact on file?'],
    columns: {
      name: { description: 'The person\'s name.', sensitivity: 'pii' },
      designation: 'Their job title, as the rep wrote it.',
      is_primary: 'True for the main contact at that client.',
      phone: { description: 'Phone number.', sensitivity: 'pii' },
      email: { description: 'Email address. Set on about a quarter of rows.', sensitivity: 'pii' },
      whatsapp: { description: 'WhatsApp number where it differs from phone.', sensitivity: 'pii' },
    },
  },

  tour_routes: {
    relevance: 'supporting',
    purpose:
      'The named tours reps travel, and how often the clients on each are supposed to be visited. '
      + 'The visit-coverage reports are built from these frequencies.',
    grain: 'One row per route.',
    joinHints: 'clients.tour_id → tour_routes.id. A route may have a primary rep of its own.',
    gotchas: 'The four frequency columns are in DAYS. "key" accounts are the important ones and are visited more often than "std"; the alert thresholds are deliberately a little longer than the targets, so a visit is overdue before it is flagged.',
    columns: {
      name: 'Route name as reps use it.',
      zone: 'Central, North, South, West or Export.',
      primary_rep_id: 'The rep who runs this route → users.id. Set on 34 of 146 rows.',
      visit_freq_key_days: { description: 'Target days between visits for a key account on this route.', unit: 'days' },
      visit_freq_std_days: { description: 'Target days between visits for a standard account.', unit: 'days' },
      alert_key_days: { description: 'Days after which a key account on this route counts as overdue.', unit: 'days' },
      alert_std_days: { description: 'Days after which a standard account counts as overdue.', unit: 'days' },
    },
  },

  client_secondary_reps: {
    relevance: 'supporting',
    purpose: 'Extra reps who cover a client alongside its primary rep.',
    grain: 'One row per client-and-rep pair.',
    joinHints:
      'The full ownership test for a client is: clients.primary_rep_id = :rep OR clients.id IN '
      + '(SELECT client_id FROM client_secondary_reps WHERE rep_id = :rep). Both halves are needed; '
      + 'this is what the app means by the book a rep answers for.',
  },

  manager_reps: {
    relevance: 'supporting',
    purpose: "Which reps each manager oversees. This is how a manager's team is defined.",
    grain: 'One row per manager-and-rep pair.',
    gotchas: 'Only 5 rows. A manager sees their reps\' work, but a filter naming the manager means the manager\'s own accounts, not the team\'s — the app deliberately keeps those separate.',
    columns: {
      manager_id: 'The manager → users.id.',
      rep_id: 'A rep they oversee → users.id. Constrained to differ from the manager.',
    },
  },

  user_departments: {
    relevance: 'supporting',
    purpose: 'Back-office departments a user belongs to: Billing Team, Complaint Team, Purchase, QC. Drives who a complaint can be handed to.',
    grain: 'One row per user-and-department pair.',
    columns: {
      department: 'The department: Billing Team, Complaint Team, Purchase or QC.',
    },
  },

  industries: {
    relevance: 'supporting',
    purpose: 'The canonical list of industries, and which of them count as sugar.',
    grain: 'One row per industry.',
    gotchas: 'clients.industry is free text that mostly, but not always, matches a name here.',
    columns: {
      name: 'The industry name.',
      is_sugar: 'True for the sugar industries. This is what puts a client on the sugar visit form.',
    },
  },

  // ══ Sales pipeline ═══════════════════════════════════════════════════
  opportunities: {
    relevance: 'core',
    purpose:
      'Every enquiry, quotation and deal. The pipeline: a row enters as a prospect or an enquiry, '
      + 'is quoted, is negotiated, and ends up won, lost or dropped.',
    grain: 'One row per opportunity. Its line items, sales orders, purchase orders and quotation PDFs are in the opportunity_* child tables.',
    joinHints:
      'opportunities.client_id → clients.id (always join it, and exclude archived clients). '
      + 'The rep a deal is CREDITED to is COALESCE(credited_rep_id, clients.primary_rep_id) — the '
      + "client's owner, not opportunities.rep_id. This is the attribution rule the whole app "
      + 'follows, and rep_id disagrees with it on historic rows.',
    gotchas:
      'Three traps, in order of how much damage they do.\n'
      + '(1) MONEY. value_cr is in crores; offer_value_inr is in rupees. The value of an '
      + 'opportunity, as every screen computes it, is COALESCE(offer_value_inr, value_cr * 10000000, 0) '
      + '— the quoted offer where there is one, the estimate otherwise. Never add the two.\n'
      + '(2) ODDS. Weight a forecast on probability_code (1 = 90%, 2 = 40%, 3 = 20%, 4 = 0%), '
      + 'never on the probability column, which carries stage defaults nobody entered. 1,898 of '
      + '2,489 rows have no code at all and are unrated, which counts as zero, not as a coin toss.\n'
      + '(3) OPEN. Open pipeline means stage NOT IN (\'Won\',\'Lost\',\'Dropped\'). Prospect and '
      + 'Budgetary Quotation are open but are excluded from the forecast, because neither has a '
      + 'firm quotation behind it.\n'
      + 'stage has no CHECK constraint and its default still reads \'Suspect\', a stage renamed to '
      + 'Prospect in Nov 2026; no live row holds it.',
    questions: [
      'What is the open pipeline worth?',
      'Which quotes are we expecting to close this quarter?',
      'What did we lose to Netzsch last year, and why?',
      'Which opportunities have no probability against them?',
      'Show the won deals still waiting on a sales order',
    ],
    columns: {
      client_id: 'The client being quoted → clients.id.',
      rep_id: { description: 'The rep stored against the opportunity when it was raised.', notes: 'NOT the credited rep. Use COALESCE(credited_rep_id, clients.primary_rep_id) for anything that counts as performance; this column disagrees with it on historic rows, where most Won deals sit against a house account.' },
      credited_rep_id: { description: 'An explicit override of who gets credit → users.id. Set on 71 rows.', notes: 'Where it is null, credit follows the client\'s current owner.' },
      visit_id: 'The visit this came out of, where it came out of one. Set on 26 rows.',
      product: 'What is being quoted, as free text.',
      product_type: 'PCP, MMP, RBL, OLB, SPARE or OTHER. The pump family. PCP is a progressive cavity pump, MMP a multi-mode pump, OLB an oil lubrication block.',
      stage: {
        description:
          'Where the deal stands. Prospect (an idea, no quote), Budgetary Quotation (an indicative '
          + 'price only), Quoted (a firm offer is out), Negotiating, On Hold, then one of three '
          + 'endings: Won, Lost (we were beaten) or Dropped (the customer cancelled the requirement).',
        notes: 'No CHECK constraint, so this list is observed rather than enforced.',
      },
      value_cr: { description: 'Estimated value of the opportunity, used before a firm offer exists.', unit: CR, scaleWarning: CRORE_TRAP },
      offer_value_inr: { description: 'The value actually quoted to the customer.', unit: INR, notes: 'Where this is set it is the truth and value_cr is a leftover estimate. Prefer COALESCE(offer_value_inr, value_cr * 10000000).' },
      final_value_cr: { description: 'Value at close, once won.', unit: CR, scaleWarning: CRORE_TRAP },
      revised_offer_value_inr: { description: 'A re-quoted price.', unit: INR, notes: 'Set on 42 rows; the revision history proper is in opportunity_offer_revisions.' },
      invoice_value_inr: { description: 'Invoiced value recorded against the opportunity.', unit: INR, notes: 'Set on 2 rows. The invoice records live in opportunity_invoices.' },
      probability: { description: 'Legacy numeric percentage.', notes: 'DO NOT USE for weighting. It was written by stage defaults rather than by a rep. probability_code is the column a human actually set.' },
      probability_code: {
        description: 'The rated odds of winning, as a controlled code: 1 = 90% (very likely), 2 = 40% (possible), 3 = 20% (long shot), 4 = 0% (no chance of the order).',
        notes: 'Null on 1,898 rows, meaning nobody has rated it. Unrated weighs nothing in a forecast — that is deliberate, so an un-rated quote drags the weighted figure down until a rep rates it.',
      },
      quote_ref: 'The quotation number as issued, e.g. a RIL/QT reference. The number a customer or rep would quote at you.',
      quote_date: 'Date the quotation was issued.',
      enquiry_no: 'The customer\'s own enquiry reference.',
      enquiry_date: 'When the enquiry came in. This is the date a Prospect has, since it has no quote date.',
      eta_text: { description: 'The month the rep expects to close, as free text like "Sep 2026".', notes: 'Free-form varchar, not a date. Only about a third of the open pipeline carries one, so any forecast by month covers a minority of the value and must state that. Nothing infers a date from the quote date.' },
      qtr: 'Q1 to Q4 of the Indian financial year (April to March), where somebody recorded it.',
      market: { description: 'DOMESTIC or EXPORT for this deal.', notes: 'UPPERCASE here; clients.market_type holds the same split as "Domestic"/"Export". Null on 334 rows raised before the field existed, which the Opportunities filter offers as "Unrecorded".' },
      po_number: 'The customer\'s purchase order number, once received.',
      po_date: 'Date on the customer\'s purchase order.',
      po_received_date: 'Date Risansi received the purchase order.',
      lost_to_competitor: 'Who beat us, where the deal was lost. A controlled list of competitors plus reasons that are not competitors at all, like "Budget Cancelled" and "Price — No specific competitor".',
      lost_to_competitor_other: 'The name typed in when the competitor was not on the list.',
      lost_reason: 'Why it was lost, in the rep\'s words.',
      drop_reason: 'Why the customer cancelled the requirement, for a Dropped deal.',
      drop_reason_other: 'The reason typed in when none of the listed drop reasons fitted.',
      hold_reason: 'Why the deal is parked, for an On Hold deal.',
      negotiation_notes: 'Where the negotiation stands, in the rep\'s words.',
      notes: 'Free text about the opportunity. Filled on most rows and often the only record of what actually happened.',
      quotation_type: { description: "Budgetary (an indicative price) or Non-budgetary (a firm offer).", notes: 'Set on 195 rows. A budgetary quotation now has a stage of its own, Budgetary Quotation, which is the reliable test.' },
      suspect_reason: {
        description: 'Why a Prospect is only a prospect: an expansion expected within a year, or more than a year out.',
        notes: "'Budgetary' is a retired third value. It stopped being an expansion horizon in Nov 2026 when Budgetary Quotation became a stage, and 22 closed rows still carry the word as a historical record. No open Prospect does.",
      },
      quotation_link: {
        description: 'Where the quotation document lives.',
        notes:
          'Holds FOUR different shapes depending on when the row was written: an https URL, a '
          + 'Windows network path, a bare file name, and a marker meaning the PDF is stored in '
          + 'opportunity_quotation_files. Never treat it as a URL without checking which.',
      },
      pump_model: 'Model quoted, where the quote is for a single model. Line-by-line detail is in opportunity_items.',
      pump_qty: { description: 'Pumps quoted.', unit: 'count of pumps' },
      ril_rep: 'The rep code carried in from the quotation import. Historic and inconsistent; use the credited rep instead.',
      qtn_prepared_by: 'Who prepared the quotation, as free text.',
      client_status_at_quote: 'Whether the customer was NEW or EXISTING at the time of quoting — frozen at that moment, unlike clients.status which moves.',
      unit_project: 'The customer\'s plant or project the pumps are for.',
      location: 'Where the pumps are going, where that differs from the client\'s own address.',
      opportunity_type: 'Pump, Spare or OLB — what is being sold, as against product_type which says which pump family.',
      opportunity_source: 'How the enquiry arrived: Email, WhatsApp, Verbal, Tender Portal, By Post or India MART.',
      opportunity_category: 'New Enquiry, Repeat Order, or Against Rate Contract.',
      client_reference: 'A reference the customer gave for the enquiry.',
      auto_created: 'True where the row was created by an import or a rule rather than typed by a rep.',
      auto_source: 'Which import created it: expansion_plan, order-in-hand-jun26 or quote-import-2627. The handle an import is rolled back by.',
      revisit_on: 'A date a rep set to come back to this opportunity. Added Nov 2026; set on 3 rows.',
      tsm_user_id: 'The technical sales manager pulled in on the deal → users.id.',
      tsm_notified_at: 'When that technical sales manager was told.',
      tsm_external: 'A technical sales manager from outside the app, by name. EMPTY on every row.',
      tsm_external_email: { description: 'Their email. EMPTY on every row.', sensitivity: 'pii' },
      revised_offer_date: 'Date of the revised offer.',
      invoice_no: 'Invoice number recorded against the opportunity. Set on 2 rows; see opportunity_invoices.',
      invoice_date: 'Invoice date recorded against the opportunity. Set on 2 rows.',
    },
  },

  opportunity_items: {
    relevance: 'supporting',
    purpose: 'The line items of a quotation: model, quantity, speed and price, one row per line.',
    grain: 'One row per quoted line. 3,866 lines across 2,489 opportunities.',
    joinHints: 'opportunity_items.opportunity_id → opportunities.id, ordered by sort_order.',
    gotchas: 'Summing offer_value_inr here will NOT always equal opportunities.offer_value_inr: not every opportunity has lines, and the header value can be set directly. For money, read the parent.',
    columns: {
      pump_model: 'Model on this line.',
      pump_qty: { description: 'Quantity on this line.', unit: 'count of pumps' },
      pump_speed: 'Operating speed quoted for this line.',
      geared_motor_detail: 'The geared motor offered with the pump.',
      motor_price: { description: 'Price of the motor on this line.', unit: INR },
      gearbox_vbelt_price: { description: 'Price of the gearbox or V-belt drive on this line.', unit: INR },
      offer_value_inr: { description: 'Quoted value of this line.', unit: INR },
      detailed_specifications: 'The full specification text for the line. Long; quote it, do not aggregate it.',
    },
  },

  opportunity_sales_orders: {
    relevance: 'supporting',
    purpose: 'Sales orders raised against a won opportunity. One deal can be covered by several.',
    grain: 'One row per sales order against an opportunity.',
    joinHints: 'opportunity_sales_orders.opportunity_id → opportunities.id.',
    gotchas:
      'This is how "won but awaiting a sales order" is answered: a Won opportunity whose '
      + 'COALESCE(final_value_cr, value_cr) exceeds the sum of its so_value_cr here is not yet '
      + 'fully covered. Note both sides are in crores.',
    columns: {
      so_number: 'The sales order number.',
      so_date: 'Date of the sales order. Missing on about a third of rows.',
      so_value_cr: { description: 'Value of this sales order.', unit: CR, scaleWarning: CRORE_TRAP },
    },
  },

  opportunity_purchase_orders: {
    relevance: 'supporting',
    purpose: "Customer purchase orders received against an opportunity.",
    grain: 'One row per purchase order against an opportunity.',
    columns: {
      po_number: "The customer's purchase order number.",
      po_date: 'Date on the purchase order.',
      po_value_cr: { description: 'Value of this purchase order.', unit: CR, scaleWarning: CRORE_TRAP },
    },
  },

  opportunity_stage_log: {
    relevance: 'supporting',
    purpose:
      'Every stage change an opportunity has been through, with who moved it and why. '
      + 'The audit trail behind the pipeline, and the only way to answer how long something took.',
    grain: 'One row per stage change.',
    joinHints: 'opportunity_stage_log.opportunity_id → opportunities.id, ordered by changed_at.',
    gotchas: 'from_stage is null on the first entry for a deal — there was no previous stage. The log does not go back before it was introduced, so an old opportunity may have fewer entries than it had moves.',
    questions: ['How long do we take to turn a quote into an order?', 'Who moved this deal to Lost, and when?'],
    columns: {
      from_stage: 'Stage it left. Null where this is the first recorded entry.',
      to_stage: 'Stage it moved to.',
      notes: 'Why it moved, in the words of whoever moved it.',
    },
  },

  opportunity_invoices: {
    relevance: 'supporting',
    purpose: 'Invoices raised against an opportunity.',
    grain: 'One row per invoice.',
    gotchas: 'Only 2 rows so far: new in Nov 2026 and barely used. Monthly revenue actuals live in client_revenue_uploaded, which is the table to use for revenue questions.',
    columns: {
      invoice_no: 'Invoice number in the billing system\'s format, e.g. "26-27/10001/22919".',
      invoice_value_inr: { description: 'Invoiced value. Constrained to be positive.', unit: INR },
      invoice_date: 'Date of the invoice.',
    },
  },

  opportunity_offer_revisions: {
    relevance: 'supporting',
    purpose: 'The history of re-quoted prices on an opportunity.',
    grain: 'One row per revision.',
    columns: {
      value_inr: { description: 'The revised price.', unit: INR },
      revised_on: 'Date of the revision.',
      note: 'Why the price was revised.',
    },
  },

  opportunity_quotation_files: {
    relevance: 'supporting',
    purpose: 'Quotation PDFs stored in the database against an opportunity.',
    grain: 'One row per uploaded file.',
    gotchas: 'The bytes column is the file itself — never select it. file_name and size answer anything worth asking.',
    columns: {
      file_name: 'Name of the uploaded file.',
      size: { description: 'File size.', unit: 'bytes' },
      mime: 'Always application/pdf so far.',
    },
  },

  opportunity_remarks: {
    relevance: 'supporting',
    purpose: 'Remarks reps left on an opportunity at a given stage.',
    grain: 'One row per remark.',
    gotchas: 'Two tables look alike: this one records the stage the remark was made at and is the one with data in it (146 rows); opportunity_comments is the newer plain thread and is still empty.',
    columns: {
      stage: 'The stage the opportunity was at when the remark was made.',
      remark: 'What was said.',
      created_by_name: 'Name of the author, snapshotted so it survives the account being renamed.',
    },
  },

  opportunity_comments: {
    relevance: 'supporting',
    purpose: 'A plain comment thread on an opportunity.',
    grain: 'One row per comment.',
    gotchas: 'EMPTY. Added Nov 2026 and not yet in use; the remarks people have actually left are in opportunity_remarks.',
  },

  orders: {
    relevance: 'core',
    purpose:
      'Orders in hand: confirmed business, by financial year. Loaded from the order-in-hand '
      + 'workbook and linked back to the opportunity it came from.',
    grain: 'One row per order line (a purchase order split by product category).',
    joinHints: 'orders.client_id → clients.id and orders.opportunity_id → opportunities.id. Every one of the 530 rows has both.',
    gotchas:
      'financial_year is a STRING in Indian FY form: "26-27" means April 2026 to March 2027. '
      + 'Sort it as text and it still sorts correctly, but do not compare it with a year number. '
      + 'order_value_cr is in crores and order_value_inr is in rupees; they are meant to agree, '
      + 'and order_value_usd is set on only 14 rows. invoice_date, confirmed_by and confirmed_at '
      + 'are empty on every row.',
    questions: ['What is our order in hand for 26-27?', 'How much of this year\'s order book is spares?'],
    columns: {
      po_number: "The customer's purchase order number.",
      order_date: 'Date of the order.',
      financial_year: 'Indian financial year as a string: "23-24" through "26-27". April to March.',
      product_category: 'PUMP or SPARE.',
      product_desc: 'What was ordered. Set on 6 rows.',
      order_value_cr: { description: 'Order value.', unit: CR, scaleWarning: CRORE_TRAP },
      order_value_inr: { description: 'The same order value in rupees.', unit: INR },
      order_value_usd: { description: 'Order value in dollars, for export orders. Set on 14 rows.', unit: 'USD' },
      is_confirmed: 'Whether the order is confirmed. False on every row — the confirmation workflow was never used.',
      invoice_date: 'EMPTY on every row.',
      confirmed_by: 'Who confirmed the order. EMPTY on every row — the confirmation step was never used.',
      confirmed_at: 'When it was confirmed. EMPTY on every row.',
    },
  },

  order_corrections: {
    relevance: 'supporting',
    purpose: 'Corrections applied to an order after the fact.',
    grain: 'One row per correction.',
    gotchas: 'EMPTY. No correction has ever been recorded, so an order\'s value has never been adjusted after the fact.',
    columns: {
      original_id: 'The order being corrected → orders.id.',
      correction_type: 'What kind of correction it is.',
      reason: 'Why the order had to be corrected.',
      delta_value_cr: { description: 'The change in value, which may be negative.', unit: 'Crore INR (1 = 10,000,000 INR)', scaleWarning: 'In CRORES. A delta of 0.5 is ₹5,000,000.' },
    },
  },

  so_orders: {
    relevance: 'core',
    purpose:
      'A mirror of the dispatch system\'s sales orders: what has been ordered, what has been '
      + 'dispatched, and what is still open. Refreshed from upstream rather than typed here.',
    grain: 'One row per sales order number.',
    joinHints:
      'Keyed on so_no, not an id. so_orders.client_id → clients.id, but 4 rows failed to match a '
      + 'client and carry only client_code. The columns rep_name, client_type, market_type and zone '
      + 'are snapshots carried over from the source system, not joins — they can disagree with '
      + 'clients and users, and where they do, this table is the stale one.',
    gotchas:
      'This table is a copy. Never write to it; check synced_at to see how fresh it is. '
      + 'is_open is the dispatch system\'s own flag for a live order and is the column to filter on, '
      + 'not a derivation from dispatch_status. so_date is missing on 10 rows and po_date on 53.',
    questions: ['Which sales orders are still open?', 'How much have we invoiced against open orders?'],
    columns: {
      so_no: 'The sales order number. The primary key of this table and the reference people quote.',
      client_code: 'The client code from the source system, which is how a row is matched to a client.',
      so_date: 'Date of the sales order.',
      po_date: "Date of the customer's purchase order behind it.",
      order_value_inr: { description: 'Order value.', unit: INR },
      order_currency: 'INR or USD. Where it is USD, order_value_inr is the converted figure.',
      dispatch_status: 'Pending, LOT dispatch (partly sent), Fully dispatch, Hold, Diverted, or Cancelled by client.',
      is_open: 'The source system\'s flag for a live order. Use this rather than inferring from dispatch_status.',
      invoiced_inr: { description: 'Invoiced so far against this order. Zero where nothing has been invoiced.', unit: INR },
      last_invoice: 'Date of the most recent invoice against the order.',
      pump_qty: { description: 'Pumps on the order.', unit: 'count of pumps' },
      spare_qty: { description: 'Spare items on the order.', unit: 'count of items' },
      item_lines: 'How many lines the order has.',
      product_mix: 'Pump or Spare — what the order is mostly made of.',
      order_type: 'Pump or Spare.',
      rep_name: 'Rep name as the source system holds it. Free text, not a join to users.',
      market_type: 'Domestic, Export or MERCHANT EXPORT, as the source system holds it. Note the inconsistent casing.',
      client_type: 'Client type as the source system holds it — Title Case here, where clients.client_type is mixed.',
      zone: 'Zone as the source system holds it.',
      synced_at: 'When this row was last refreshed from the dispatch system. How current the whole table is.',
    },
  },

  // ══ Visits and field reports ══════════════════════════════════════════
  visits: {
    relevance: 'core',
    purpose:
      'Every client visit: planned, checked into on site, and written up afterwards. '
      + 'The record of field activity and the basis of every coverage report.',
    grain: 'One row per visit to one client on one day.',
    joinHints:
      'visits.client_id → clients.id, visits.rep_id → users.id. The write-up is in a separate '
      + 'table by industry: visit_sugar_report or visit_nonsugar_report, both one-to-one on visit_id. '
      + 'Photos are in visit_photos, follow-up actions in tasks, equipment seen in equipment.',
    gotchas:
      'status holds BOTH \'planned\' and \'Planned\' — real rows with inconsistent casing, so '
      + 'compare case-insensitively or you will miss some. 971 of 1,737 rows came from historic '
      + 'Excel imports (see import_source) and carry far less detail than app-entered visits: no '
      + 'check-in, no GPS, often no summary. Many columns are completely empty '
      + '(action_points, complaint_notes, competitors_observed, reviewed_by, gps_within_radius).',
    questions: [
      'How many visits did each rep make last month?',
      'Which key accounts are overdue a visit?',
      'What came out of the visits to this mill?',
    ],
    columns: {
      visit_date: 'The day of the visit. The date to report on.',
      rep_id: 'The rep who made the visit → users.id. Null on about 200 historic imported rows.',
      is_planned: 'True where the visit was on the plan.',
      is_unplanned: 'True where it was not. Both flags exist and are not strict opposites on old rows.',
      unplanned_reason: 'Why an unplanned visit was made. Set on 3 rows.',
      check_in_time: 'When the rep checked in on site from their phone. Set on 552 rows — only app-entered visits have one.',
      check_in_lat: { description: 'Latitude of the check-in.', sensitivity: 'internal' },
      check_in_lng: { description: 'Longitude of the check-in.', sensitivity: 'internal' },
      check_in_accuracy_m: { description: 'How accurate the phone said that fix was.', unit: 'metres' },
      gps_within_radius: 'EMPTY on every row. Was meant to flag a check-in too far from the client\'s pin.',
      manual_checkin: 'True where the rep recorded the visit without a GPS check-in.',
      check_out_time: 'When the rep checked out.',
      purpose: 'Why the visit was made: Routine, Follow-up visit, Quote Follow-up, New Opportunity, Complaint Resolution, Equipment Assessment or Management Relationship Visit.',
      outcome: 'How it went: Very Positive, Positive, Neutral, Needs Attention or Escalation Required. Recorded on 382 rows.',
      summary: 'The rep\'s write-up of the visit.',
      industry_format: { description: 'Which report form was used, which decides whether the detail is in visit_sugar_report or visit_nonsugar_report.', notes: 'Casing is inconsistent: "sugar", "Sugar", "non-sugar", "Non-Sugar" and "Image_PDF" all occur.' },
      status: { description: 'planned, checked-in or completed.', notes: "Both 'planned' and 'Planned' exist. Compare lower(status)." },
      submitted_at: 'When the write-up was submitted.',
      follow_up_required: 'True where the visit left something to do. The actions themselves are in tasks.',
      next_visit_recommendation: 'When the rep thinks the next visit should be.',
      competitor_activity_observed: 'True where the rep saw a competitor at the site. What they saw is in the industry report.',
      sample_or_gift_given: 'True where a sample or gift was left.',
      sample_gift_value: { description: 'Value of what was left.', unit: INR, notes: 'EMPTY on every row.' },
      performance_feedback: 'What the customer said about how Risansi pumps are performing.',
      mgmt_intervention: 'Where management needed to step in. Recorded on 88 rows.',
      major_remarks: 'The things from this visit that matter. Set on about 100 rows.',
      open_remarks: 'Other remarks. Set on 42 rows.',
      import_source: 'Tags the two historic Excel loads, "visit-history-2026-07" and "visit-history-2026-10", which account for 971 rows. Those rows are thin by nature; do not read a missing check-in as a rep failing to check in.',
      prefilled_from_visit_id: 'The earlier visit this one was prefilled from, so a rep did not retype everything.',
      planned_from_visit_id: 'The visit at which this one was planned → visits.id.',
      manual_checkin_note: 'Why the rep recorded the visit without a GPS check-in. Set on 50 rows.',
      sample_gift_detail: 'What sample or gift was left. Set on 3 rows.',
      follow_up_text: 'What has to be followed up. Set on 19 rows; the actions people actually track are in tasks.',
      follow_up_due_date: 'When that follow-up is due. Set on 17 rows.',
      reviewed_by: 'EMPTY on every row. Visit write-ups are not reviewed in the app.',
      reviewed_at: 'EMPTY on every row.',
      pcp_competitor: 'EMPTY on every row.',
      action_points: 'EMPTY on every row. Actions are in tasks.',
      complaint_notes: 'EMPTY on every row. Complaints are in the complaints table.',
      competitors_observed: 'EMPTY on every row. What a rep saw is in the sugar report and in equipment.',
      ice_dispersal_by: 'EMPTY on every row.',
      negotiation_by: 'EMPTY on every row.',
    },
  },

  visit_sugar_report: {
    relevance: 'supporting',
    purpose:
      'The sugar-mill visit form: pump-by-pump counts of Risansi and competitor equipment by '
      + 'duty, plus expansion plans, pending offers, complaints and outstanding issues.',
    grain: 'One row per visit, for visits on the sugar form.',
    joinHints: 'One-to-one with visits on visit_id. A visit has either this or visit_nonsugar_report, not both.',
    gotchas:
      'The ril_screw_* / other_screw_* / ril_rota_* / other_rota_* columns are COUNTS OF PUMPS by '
      + 'duty — molasses, magma, syrup, massecuite, melt, dosing. "ril_" is ours, "other_" is '
      + 'everybody else\'s; comparing the two pairs is how share of a mill is worked out. '
      + 'The has_* booleans each have a matching *_detail text column.',
    questions: ['What share of this mill\'s pumps are ours?', 'Which mills are planning an expansion?'],
    columns: {
      client_type_new_existing: 'Whether the mill was new or an existing customer at the time of the visit.',
      industry_sub: 'The sub-industry within sugar, e.g. the distillery side.',
      ril_spares_feedback: 'What the mill said about Risansi spares.',
      ril_spares_notes: 'More on that feedback, in the rep\'s words.',
      other_spares_feedback: "What the mill said about competitors' spares.",
      purchasing_route: 'How the mill buys: direct, through a channel, on tender.',
      purchasing_route_detail: 'More on how they buy.',
      expansion_detail: 'What the expansion is, where one was reported.',
      pending_offers_detail: 'Which offers are outstanding with them.',
      complaints_detail: 'What they complained about on the visit. Complaints that were formally logged are in the complaints table.',
      returnable_detail: 'What material is waiting to come back.',
      outstanding_detail: 'What the outstanding issues are.',
      perf_cert_required: 'Whether a performance certificate is needed.',
      perf_cert_detail: 'What certificate, and for what.',
      last_pump_order: 'When they last ordered pumps, as recorded on the visit.',
      last_spares_order: 'When they last ordered spares.',
      competitor_prices_captured: "Whether the rep got competitors' prices.",
      competitor_pics_count: { description: 'How many photographs of competitor equipment were taken.', unit: 'count of photos' },
    },
  },

  visit_nonsugar_report: {
    relevance: 'supporting',
    purpose: 'The non-sugar visit form. Much shorter than the sugar one.',
    grain: 'One row per visit, for visits on the non-sugar form.',
    joinHints: 'One-to-one with visits on visit_id.',
    columns: {
      deal_in: 'What the customer deals in — their own line of business.',
      valves_observed_notes: 'Valves seen on site, which are an adjacent selling opportunity.',
      summary: 'The rep\'s write-up of the non-sugar visit.',
    },
  },

  visit_photos: {
    relevance: 'supporting',
    purpose: 'Photographs taken on a visit, stored in the database.',
    grain: 'One row per photo.',
    gotchas: 'image_bytes is the photo itself — never select it.',
  },

  equipment: {
    relevance: 'core',
    purpose:
      'The installed base as recorded on visits: which pumps are running at a client, whose they '
      + 'are, on what duty, and in what condition. How a replacement opportunity is spotted.',
    grain: 'One row per assessed pump or group of identical pumps at a client.',
    joinHints: 'equipment.client_id → clients.id and equipment.visit_id → visits.id (the visit it was assessed on).',
    gotchas:
      'is_ril is the whole point of the table: true for our pumps, false for a competitor\'s. '
      + 'Assessments are meant to be versioned — a later visit would supersede an earlier row via '
      + 'superseded_by — but that has never happened: superseded_by is empty on all 446 rows, '
      + 'assessment_version is 1 on every row, and no client-and-serial pair appears twice. So '
      + 'nothing is being double-counted today. Filtering superseded_by IS NULL is still the '
      + 'right habit, because it costs nothing now and is correct the day somebody reassesses a '
      + 'site; just do not read the empty column as evidence of anything.',
    questions: ['How many competitor pumps are installed at our clients?', 'Which installed pumps are due for replacement?'],
    columns: {
      is_ril: 'True for a Risansi pump, false for a competitor\'s.',
      supplier: 'Who supplied it. For a competitor pump, this is the competitor.',
      pump_type: 'The kind of pump.',
      model: 'Model as read off the nameplate.',
      qty: { description: 'How many identical pumps this row covers.', unit: 'count of pumps' },
      application: 'What duty it is on.',
      serial_no: 'Serial number from the nameplate.',
      capacity_m3h: { description: 'Rated flow.', unit: 'm³/hour' },
      head_m: { description: 'Rated head.', unit: 'metres' },
      pressure_bar: { description: 'Rated pressure.', unit: 'bar' },
      kw: { description: 'Motor rating.', unit: 'kW' },
      moc: 'Material of construction.',
      condition: 'What state the pump is in. The lead-in to a replacement sale.',
      condition_remark: 'More on the condition, in the rep\'s words.',
      reason_for_competitor: 'Why the customer bought somebody else\'s pump. Worth reading.',
      is_opportunity: 'True where the rep judged this pump a sales opportunity.',
      superseded_by: {
        description: 'The later equipment row that replaces this one. Null means this is the current assessment.',
        notes: 'Empty on every row — no site has been reassessed yet, so every row is current. The mechanism works; it has simply never fired.',
      },
      assessment_version: {
        description: 'Which round of assessment this row belongs to.',
        notes: '1 on every row. Nothing has reached a second round.',
      },
      drive_system: 'How the pump is driven.',
      supplied_through: 'The channel the pump came through, where it was not sold direct.',
      other_spec: 'Anything else off the nameplate or worth recording.',
      performance_feedback: 'What the customer says about how this pump performs.',
      competitor_activity_type: 'What the competitor is doing at this site, where the pump is theirs.',
      nameplate_photo_url: 'A photograph of the nameplate, which is where the specification was read from.',
    },
  },

  tasks: {
    relevance: 'supporting',
    purpose: 'Follow-up actions, usually arising from a visit: what has to be done, by whom, by when.',
    grain: 'One row per task.',
    joinHints: 'tasks.visit_id → visits.id and tasks.client_id → clients.id. Progress on a task is in task_updates.',
    gotchas: 'A task can be assigned to a rep (assigned_to_rep) or to somebody outside the app (assigned_to_external), so "who owns this" needs both columns.',
    columns: {
      title: 'What has to be done.',
      description: 'The task in more detail.',
      assigned_to_external_email: { description: 'Email of the external person responsible, so they can be reminded.', sensitivity: 'pii' },
      due_date: 'When it is due.',
      status: 'Where the task stands.',
      priority: 'How urgent it is.',
      assigned_to_rep: 'The rep responsible.',
      assigned_to_external: 'A person outside the app who is responsible, by name.',
      resolution_note: 'How it was resolved.',
      last_reminded_at: 'When a reminder was last sent about it.',
    },
  },

  task_updates: {
    relevance: 'supporting',
    purpose: 'The history of a task: comments, and changes to its due date.',
    grain: 'One row per update.',
    columns: {
      kind: 'What sort of update this is: a comment, or a change of due date.',
      comment: 'What was said.',
      old_due_date: 'The due date before the change.',
      new_due_date: 'The due date after it.',
    },
  },

  // ══ Revenue and installed base ════════════════════════════════════════
  client_revenue_uploaded: {
    relevance: 'core',
    purpose:
      'Actual revenue, client by client and month by month, split into pumps and spares. '
      + 'The invoiced reality against which the pipeline is a forecast.',
    grain: 'One row per client per month. 9,354 rows.',
    joinHints: 'client_revenue_uploaded.client_id → clients.id. Group by date_trunc on month, or by Indian FY (April to March).',
    gotchas:
      'All three value columns are in RUPEES, not crores — unlike almost everything on '
      + 'opportunities and orders. month is a DATE pinned to the first of the month; never read '
      + 'it as the day anything happened. total_value is stored, not computed, and is meant to '
      + 'equal pump_value + spare_value. The table is still named after its origin as an upload; '
      + 'it is the revenue table. A VIEW called client_revenue_monthly also selects from it, kept '
      + 'from before the rename — querying either gives the same rows, and only this one can be '
      + 'written to.',
    questions: [
      'What did we invoice last financial year?',
      'Which clients grew their spares business?',
      'Revenue by rep for this quarter',
    ],
    columns: {
      month: { description: 'The month this revenue belongs to, as the first day of that month.', notes: 'A month key, not an event date.' },
      pump_value: { description: 'Pump revenue in that month.', unit: INR },
      spare_value: { description: 'Spares revenue in that month.', unit: INR },
      total_value: { description: 'Pump plus spares for that month.', unit: INR, notes: 'Stored rather than derived.' },
      half: 'Which half of the year a half-yearly upload covered: 1 or 2. Set on 76 rows only.',
      upload_id: 'Which upload batch wrote the row. The handle a bad upload is rolled back by.',
    },
  },

  client_pumps: {
    relevance: 'supporting',
    purpose:
      'Risansi pumps known to be installed at a client, by serial number — assembled from '
      + 'dispatch records, uploads and what reps find on site. 6,371 rows.',
    grain: 'One row per pump (or per dispatched quantity of a model).',
    joinHints: 'client_pumps.client_id → clients.id, but 559 rows never matched a client and carry only client_code or customer_name.',
    gotchas:
      'Overlaps equipment, and the two answer different questions: this is OUR pumps from our own '
      + 'records, equipment is what a rep assessed on site including competitors\'. so_date and '
      + 'ec_date are empty on every row despite existing. source says where a row came from.',
    columns: {
      client_code: 'Client code from the source record, which is how a row is matched to a client.',
      customer_code: 'Customer code as the dispatch system holds it.',
      customer_name: 'Customer name as the source record holds it. Free text, not a join.',
      so_number: 'The sales order the pump went out on.',
      quantity: { description: 'How many pumps this row covers.', unit: 'count of pumps' },
      ec_number: 'Engineering clearance number for the build.',
      pump_sl_no: 'Serial number of the pump.',
      pump_model_plate: 'Model as it appears on the nameplate.',
      liquid: 'What the pump handles.',
      capacity: 'Rated capacity, as free text with the unit inside it.',
      head: 'Rated head, as free text with the unit inside it.',
      source: 'Where the row came from: import, upload or visit.',
      so_date: 'EMPTY on every row.',
      ec_date: 'EMPTY on every row.',
      batch_id: 'Groups rows written by one upload, so a batch can be undone.',
    },
  },

  client_comments: {
    relevance: 'supporting',
    purpose: 'A comment thread on a client account.',
    grain: 'One row per comment. 56 rows, so it is used but lightly.',
  },

  competitors: {
    relevance: 'supporting',
    purpose: 'The named competitors, as a controlled list for every dropdown that asks who we are up against.',
    grain: 'One row per competitor.',
    gotchas: 'opportunities.lost_to_competitor is free text that mostly matches a name here, but also holds non-competitor reasons like "Budget Cancelled".',
    columns: {
      name: 'The competitor\'s name, as every dropdown offers it.',
      is_active: 'False retires a competitor from the dropdowns without touching the deals already lost to them.',
    },
  },

  competitor_installed_base: {
    relevance: 'core',
    purpose:
      'Competitor share, site by site: a wide census of how many pumps of each make are installed '
      + 'at each client, and what share of them are ours.',
    grain: 'One row per client site. 991 rows, 73 columns.',
    joinHints: 'competitor_installed_base.client_id → clients.id; 219 rows never matched one and carry only client_name and client_code.',
    gotchas:
      'This table is a spreadsheet that was imported as-is: one column per competitor per pump '
      + 'type, about 50 of them, named <competitor>_pcp and <competitor>_mmp, each a COUNT OF '
      + 'PUMPS defaulting to 0. Zero therefore means both "none" and "nobody checked" — the '
      + 'distinction is lost. Totals are pre-computed in total_pcp, total_mmp, total_pumps, '
      + 'total_others_pcp and total_others_mmp; use those rather than adding 50 columns. '
      + 'assessed_at is empty on every row, so the census has no date.',
    questions: ['Where does Netzsch have the most pumps installed?', 'What is our share of installed pumps at this client?'],
    columns: {
      ril_pcp: { description: 'Risansi progressive cavity pumps installed at this site.', unit: 'count of pumps' },
      ril_mmp: { description: 'Risansi multi-mode pumps installed at this site.', unit: 'count of pumps' },
      ril_supplied_pcp: { description: 'Progressive cavity pumps Risansi supplied, as against those installed.', unit: 'count of pumps' },
      ril_supplied_mmp: { description: 'Multi-mode pumps Risansi supplied.', unit: 'count of pumps' },
      total_pcp: { description: 'All progressive cavity pumps at the site, ours and theirs.', unit: 'count of pumps' },
      total_mmp: { description: 'All multi-mode pumps at the site.', unit: 'count of pumps' },
      total_pumps: { description: 'All pumps at the site.', unit: 'count of pumps' },
      total_others_pcp: { description: 'Competitor progressive cavity pumps, summed.', unit: 'count of pumps' },
      total_others_mmp: { description: 'Competitor multi-mode pumps, summed.', unit: 'count of pumps' },
      ril_pcp_pct: { description: 'Our share of progressive cavity pumps at the site.', unit: 'percent' },
      ril_mmp_pct: { description: 'Our share of multi-mode pumps at the site.', unit: 'percent' },
      assessed_at: 'EMPTY on every row. The census carries no date, so it cannot be trended.',
      assessed_by_rep: 'Rep code of whoever assessed the site. Includes junk values like "-" and "0".',
      client_type_raw: 'Client type exactly as the source spreadsheet had it.',
      source: 'Which import the row came from.',
      client_code: 'Client code from the source spreadsheet, which is how a row is matched to a client.',
      client_name: 'Client name from the source spreadsheet. Free text, set on every row, and the only identification on the 219 rows that never matched a client.',
      location: 'The site, where a client has more than one. A client can appear on several rows, one per site.',
    },
  },

  competitor_sightings: {
    relevance: 'supporting',
    purpose: 'Individual sightings of competitor activity on a visit.',
    grain: 'One row per sighting.',
    gotchas: 'EMPTY. Competitor activity actually gets recorded on visits.competitor_activity_observed and in the sugar report, not here.',
    columns: {
      competitor_name: 'Which competitor was seen.',
      activity_type: 'What they were doing.',
      product_type: 'Which product it concerned.',
      details: 'What the rep saw.',
      photo_url: 'A photograph of it.',
    },
  },

  // ══ Service and support ═══════════════════════════════════════════════
  complaints: {
    relevance: 'core',
    purpose:
      'Customer complaints about pumps and spares: what failed, who is holding it, what the root '
      + 'cause was, and how it was resolved.',
    grain: 'One row per complaint. 424 rows.',
    joinHints:
      'complaints.client_id → clients.id. The history is in complaint_stage_log, parts in '
      + 'complaint_parts, files in complaint_attachments. The pre-October-2026 complaints are in '
      + 'the excluded archive_complaints_20261028 and are NOT in this table.',
    gotchas:
      'The module was redesigned in October 2026 and the table carries both generations: '
      + 'schema_version tells you which. Roughly half the 139 columns belong to the newer design '
      + 'and are EMPTY on every row — including due_date, resolution, defect_category, '
      + 'defect_reason, contact_person, basic_value and most of the risk_* flags. Check fill_pct '
      + 'before using any column here. status has a CHECK listing more values than are in use, '
      + 'and priority is \'Medium\' on every single row, so it carries no information.',
    questions: [
      'How many complaints are still open?',
      'What is the commonest root cause?',
      'Which department is holding the most complaints?',
    ],
    columns: {
      complaint_no: 'The complaint reference people quote. Unique.',
      legacy_ref: 'The reference the complaint had before the October 2026 renumbering.',
      client_code: 'Client code as recorded on the complaint.',
      channel: 'How it reached us: Email, WhatsApp or Verbal.',
      complaint_date: 'When the customer complained.',
      details: 'What the customer said. Set on about a quarter of rows.',
      pump_model: 'The pump complained about.',
      part_name: 'The part complained about, where it is a part.',
      invoice_no: 'Invoice the goods went out on.',
      status: { description: 'Where the complaint stands: Action Pending, Under Investigation, Replacement Pending, Customer Confirmation Pending, Feedback, Resolved or Closed.', notes: "The CHECK also permits 'Open', 'In Progress' and 'Awaiting Client', which no live row uses." },
      priority: { description: "High, Medium or Low.", notes: "'Medium' on all 424 rows. Carries no information; use severity." },
      severity: 'High or Low, derived from the risk flags. Set on 415 rows and the column that actually discriminates.',
      responsible_department: 'Which department caused or must fix it: QC & Production, Billing Team, Drawing Team, Packing & Dispatch, Quotation Team or Rubber Dept.',
      root_cause: 'What actually went wrong. Set on 130 rows.',
      resolution: 'EMPTY on every row, despite the name. What was done is in complaint_updates and the stage log.',
      source: 'app or import — whether somebody logged it here or it came in with the data load.',
      resolved_at: 'When it was resolved. Set on 79 rows.',
      closed_at: 'When it was closed, which is after resolved. Set on 59 rows.',
      schema_version: 'Which generation of the complaint form this row was captured on. Decides which columns mean anything.',
      so_no: 'The sales order the goods went out on.',
      ec_no: 'EMPTY on every row.',
      rep_user_id: 'The rep for the account → users.id. Set on 55 rows.',
      reported_by_user: 'Who logged it → users.id. Set on 56 rows.',
      risk_safety: 'True where the failure put safety at risk. One of the inputs to severity.',
      risk_shutdown: 'True where it shut the customer\'s plant down.',
      risk_penalty: 'True where it exposed us to a penalty.',
      warning_letter: 'Whether a warning letter was issued. Set on 1 row.',
      model_version: 'Internal model version code, e.g. "V4OF". Casing is inconsistent ("VoGF" and "VOGF" both occur).',
      due_date: 'EMPTY on every row. SLA targets come from complaint_sla_thresholds instead.',

      // The Oct 2026 columns that carry real data. These are the ones to use.
      complaint_category: 'What kind of complaint it is: Performance, Damage, Supply Related, Client Related or BOI Issue. Set on every row and the first cut anybody wants.',
      complaint_subcategory: 'The specific fault within the category: Leakage, Capacity, Noise, Not Rotating (Jammed), Transit Damage, Rubber Part, Drawing Mismatch, Heat, Joint, Short, Excess, External or Other.',
      root_cause_category: 'Where the fault came from: Design, Process or Human Error. Set on 102 rows, and the honest version of why something failed.',
      root_cause_sub: 'The specific cause within that category, e.g. Wrong Billing, Wrong EC, Wrong Packing, Transit Damage Wooden Box. Set on 23 rows.',
      client_type: 'Direct or OEM — whether the complaint comes from the end user or through an OEM. Set on every row.',
      oem_client_id: 'The OEM the complaint came through, where client_type is OEM → clients.id. Set on 16 rows.',
      action_category: 'The single action being taken: Free Replacement, Service Visit, Dispatch Material, Client Confirmation, Under Discussion with Client, Hold by TSM or Close on Discussion.',
      action_categories: 'The actions being taken, as an array. Set on 423 of 424 rows, so this is the populated version; action_category holds only one and is set on 110.',
      action_against: 'Who or what the action is being taken against. Set on 105 rows.',
      action_assigned_to: 'Who has to do it → users.id. Set on 59 rows.',
      target_completion_date: 'When the action is due. Set on 411 rows, so this is the date to judge lateness by, not due_date.',
      actual_completion_date: 'When it was actually done. Set on 5 rows — the column exists but is not being filled, so completion is tracked through status instead.',
      cost_impact: 'Whether the failure cost money. Set on 410 rows.',
      repeat_complaint: 'Whether this is the same fault happening again. Set on 361 rows and the most telling single flag on the table.',
      linked_complaint_id: 'The earlier complaint this one repeats → complaints.id. EMPTY on every row, so a repeat is flagged but not linked.',
      capa_needed: 'Whether corrective and preventive action is required. Set on 415 rows.',
      capa_required: 'An earlier version of the same question. Set on 15 rows; prefer capa_needed.',
      capa_departments: 'Which departments must act on the CAPA, as an array. Set on 42 rows.',
      capa_received_date: 'When the CAPA came back. Set on 1 row.',
      corrective_action_required: 'Whether a corrective action was called for. Set on 39 rows.',
      corrective_action_remarks: 'What the corrective action was. Set on 4 rows.',
      preventive_action: 'EMPTY on every row.',
      preventive_action_remarks: 'What is being done to stop it recurring. Set on 2 rows.',
      internal_remarks: 'Notes not shown to the customer. Set on 83 rows.',
      status_remarks: 'A note alongside the current status. Set on 7 rows.',
      closure_summary: 'How the complaint was finally settled. Set on 65 rows.',
      customer_satisfied: 'Whether the customer accepted the outcome. Set on 65 rows.',
      customer_confirmed: 'EMPTY on every row.',
      reopen_count: 'How many times the complaint has been reopened. Zero on almost every row.',
      reopen_reason: 'Why it was reopened. Set on 2 rows.',
      action_effectiveness: 'Whether the action worked. Set on 1 row.',
      boi_involved: 'Whether a bought-out item was involved rather than something Risansi made. Set on 56 rows and the start of any vendor-recovery question.',
      vendor_name: 'The vendor of the bought-out item. Set on 2 rows.',
      vendor_recovery: 'Whether the cost is being recovered from that vendor. Set on 4 rows.',

      // Free replacement and the material that moves because of it.
      fr_ec_no: 'Engineering clearance number for the free replacement. Set on 62 rows.',
      fr_ec_date: 'Date of that clearance.',
      fr_material_applicable: 'Whether replacement material is being sent free.',
      fr_material_value: { description: 'Value of the material sent free.', unit: 'INR (rupees)', sensitivity: 'internal' },
      fr_transport_applicable: 'Whether Risansi is paying the freight on the replacement.',
      fr_transport_value: { description: 'Freight Risansi is paying.', unit: 'INR (rupees)', sensitivity: 'internal' },
      fr_freight: 'EMPTY on every row. Superseded by fr_transport_value.',
      challan_no: 'Delivery challan the replacement went out on. Set on 55 rows.',
      challan_date: 'Date of that challan.',
      challan_value: 'EMPTY on every row.',
      target_dispatch_date: 'When the replacement is meant to leave. Set on 21 rows.',

      // Material coming back from the customer.
      material_returnable: 'Whether the failed part has to come back. Set on 87 rows.',
      returnable_owner: 'Who is chasing the return → users.id. Set on 42 rows.',
      returnable_status: 'Where the return has got to. Set on 1 row.',
      returnable_action: 'What is being done about the returned material. Set on 1 row.',
      returnable_slip_no: 'Returnable slip number. Set on 1 row.',
      returnable_slip_date: 'Date of that slip.',
      returnable_amount: { description: 'Value on the returnable slip.', unit: 'INR (rupees)', sensitivity: 'internal' },
      returnable_item_value: { description: 'Value of the returned item itself.', unit: 'INR (rupees)', sensitivity: 'internal' },
      gr_no: 'Goods receipt number for the return. Set on 1 row.',
      paid_to_pay: 'Whether the freight on the return is Paid or To Pay. Set on 2 rows.',

      // Identification of the failed pump.
      pump_serial_no: 'Serial number of the pump that failed. Set on 180 rows.',
      internal_model_no: 'The internal model code, as against the one on the nameplate. Set on 106 rows.',
      model_series: 'Which series the pump belongs to. Set on 395 rows.',
      ec_no: 'EMPTY on every row.',
      ec_date: 'Date of the engineering clearance for the original build. Set on 241 rows.',
      ec_made_by: 'Who prepared that clearance. Set on 356 rows.',
      quantity: 'How many units the complaint covers. Set on 26 rows.',
      invoice_date: 'Date of the invoice the goods went out on. Set on 246 rows.',
      client_po_no: "The customer's purchase order number. Set on 101 rows.",
      client_po_date: 'Date of that purchase order.',
      drive_link: 'A link to supporting files held outside the app. Set on 1 row.',

      // The columns the redesign added and nobody fills. Listed so the bot
      // does not quietly return nothing from one of them.
      complaint_type: 'Technical or Non-technical. EMPTY on every row.',
      defect_category: 'EMPTY on every row. The populated equivalent is complaint_category.',
      defect_reason: 'EMPTY on every row. The populated equivalent is complaint_subcategory.',
      contact_person: { description: 'EMPTY on every row.', sensitivity: 'pii' },
      contact_detail: { description: 'EMPTY on every row.', sensitivity: 'pii' },
      basic_value: 'EMPTY on every row.',
      liquid: 'EMPTY on every row.',
      rubber_moc: 'EMPTY on every row.',
      head_pressure: 'EMPTY on every row.',
      part_type: 'EMPTY on every row.',
      stator_code: 'EMPTY on every row.',
      mfg_date: 'EMPTY on every row.',
      analysis_required: 'EMPTY on every row.',
      investigation_assigned_to: 'EMPTY on every row.',
      investigation_start: 'EMPTY on every row.',
      investigation_end: 'EMPTY on every row.',
      assigned_to_user: 'EMPTY on every row. Who is holding a complaint is answered by complaint_stage_log.holder_user_id.',
      assigned_to_external: 'EMPTY on every row.',
      assigned_to_external_email: 'EMPTY on every row.',
      reported_by_raw: 'EMPTY on every row.',
      first_email_date: 'EMPTY on every row.',
      last_reminder_date: 'EMPTY on every row.',
      last_reminded_at: 'EMPTY on every row.',
      next_followup_date: 'EMPTY on every row.',
      followup_remarks: 'EMPTY on every row.',
      accounts_action: 'EMPTY on every row.',
      mgmt_intervention: 'EMPTY on every row.',
      management_remarks: 'EMPTY on every row.',
      lessons_learned: 'EMPTY on every row.',
      tsm_responsible_department: 'EMPTY on every row. The populated column is responsible_department.',
    },
  },

  complaint_stage_log: {
    relevance: 'supporting',
    purpose: 'Every status change on a complaint, and which department or person was holding it at the time.',
    grain: 'One row per status change.',
    joinHints: 'complaint_stage_log.complaint_id → complaints.id, ordered by created_at.',
    gotchas: 'This is where a complaint\'s real history lives, and the only way to answer how long a department sat on something.',
    columns: {
      from_status: 'Status it left.',
      to_status: 'Status it moved to.',
      holder_department: 'The department holding the complaint after the change.',
      holder_user_id: 'The person holding it after the change → users.id.',
      note: 'Why it moved.',
    },
  },

  complaint_updates: {
    relevance: 'supporting',
    purpose: 'Progress notes on a complaint.',
    grain: 'One row per note.',
    columns: {
      entry_date: 'The date the note is about, which may be earlier than when it was typed.',
    },
    gotchas: 'Only 1 row. The old module\'s 844 notes are in the excluded archive table; since the redesign people record progress through the stage log instead.',
  },

  complaint_parts: {
    relevance: 'supporting',
    purpose: 'The parts a complaint is about: what, how many, in what material, from which vendor.',
    grain: 'One row per part on a complaint.',
    columns: {
      part_type: 'What kind of part it is.',
      part_name: 'The part, by name.',
      part_code: 'The part number.',
      quantity: { description: 'How many of this part the complaint covers.', unit: 'count of parts' },
      moc: 'Material of construction.',
      vendor_name: 'Who supplied the part, where it was bought out.',
      mfg_date: 'When the part was made.',
      ec_no: 'Engineering clearance the part was built against.',
      ec_date: 'Date of that clearance.',
      liquid: 'What the pump handles.',
      head: 'Rated head.',
      capacity: 'Rated capacity.',
    },
  },

  complaint_attachments: {
    relevance: 'supporting',
    purpose: 'Files attached to a complaint, stored in the database.',
    grain: 'One row per file.',
    gotchas: 'bytes is the file — never select it.',
    columns: {
      category: 'What the attachment is: a photo, a document from the customer, a complaint letter, or other.',
    },
  },

  complaint_photos: {
    relevance: 'supporting',
    purpose: 'Photographs on a complaint.',
    grain: 'One row per photo.',
    gotchas: 'EMPTY. Photographs go into complaint_attachments with category = \'photo\'.',
  },

  complaint_service_visits: {
    relevance: 'supporting',
    purpose: 'Service visits raised to deal with a complaint.',
    grain: 'One row per service visit.',
    gotchas: 'EMPTY. Added Oct 2026 and not yet used, so a question about service visits has no data behind it.',
    columns: {
      assigned_to: 'The engineer the visit is assigned to → users.id.',
      target_date: 'When the visit should happen by.',
      planned_date: 'When it is actually planned for.',
      status: 'Where the service visit stands.',
      report_attachment_id: 'The service report, in complaint_attachments.',
    },
  },

  complaint_lookups: {
    relevance: 'supporting',
    purpose:
      'The controlled vocabularies the complaint form uses, all in one table: defect categories, '
      + 'reasons, departments, materials and so on, keyed by kind.',
    grain: 'One row per allowed value of one kind.',
    joinHints: 'Filter on kind to get one list. parent_value nests a list under another, e.g. a reason under a category.',
    columns: {
      kind: 'Which list this value belongs to.',
      value: 'The value itself, as stored on complaints.',
      is_active: 'False retires a value without deleting the complaints that used it.',
      parent_value: 'The value in the parent list this one sits under, for dependent dropdowns.',
      is_user_added: 'True where somebody added the value from the form rather than it being seeded.',
    },
  },

  complaint_sla_thresholds: {
    relevance: 'supporting',
    purpose: 'How many days a complaint of each severity is allowed to take. The basis of any "overdue" answer about complaints.',
    grain: 'One row per severity.',
    columns: { severity: 'High or Low.', days: { description: 'Days allowed before the complaint is overdue.', unit: 'days' } },
  },

  complaint_action_assignment: {
    relevance: 'supporting',
    purpose: 'Which user or department a given complaint action is routed to.',
    grain: 'One row per action.',
  },

  complaint_edit_grants: {
    relevance: 'supporting',
    purpose: 'Temporary permission to edit a complaint that is otherwise locked, with a reason and an expiry.',
    grain: 'One row per grant.',
    gotchas: 'EMPTY so far. Nobody has needed to unlock a closed complaint.',
    columns: {
      reason: 'Why the complaint needs editing.',
      status_then: 'The status the complaint was in when the grant was given.',
    },
  },

  bugs: {
    relevance: 'operational',
    purpose: 'Problems with this application, reported by the people using it. Nothing to do with pumps.',
    grain: 'One row per report.',
    gotchas: 'Not customer complaints. A question about complaints means the complaints table.',
    columns: {
      title: 'What the reporter called the problem.',
      description: 'What went wrong, in the reporter\'s words.',
      page_url: 'The screen it happened on.',
      severity: 'How bad it is.',
      status: 'Where the report stands.',
      type: 'Whether this is a fault or a request.',
      reporter_id: 'Who reported it → users.id.',
      reporter_name: 'Their name, snapshotted.',
      reporter_email: { description: 'Their email, snapshotted.', sensitivity: 'internal' },
      resolution_notes: 'What was done about it.',
      testing_at: 'When it went out for the reporter to check.',
    },
  },

  bug_screenshots: {
    relevance: 'operational',
    purpose: 'Screenshots attached to a bug report.',
    grain: 'One row per screenshot.',
    gotchas: 'bytes is the image — never select it.',
  },

  // ══ Exhibitions ═══════════════════════════════════════════════════════
  exhibitions: {
    relevance: 'core',
    purpose:
      'Trade exhibitions: the ones suggested, the ones approved, the ones attended, and what they '
      + 'cost. Carries the whole approval trail from proposal to decision to close-out.',
    grain: 'One row per exhibition.',
    joinHints: 'The team is in exhibition_team (and their days in exhibition_team_days), leads met in exhibition_meetings, money in exhibition_expenses, the post-mortem in exhibition_reviews.',
    columns: {
      name: 'Name of the exhibition.',
      organizer: 'Who runs it.',
      venue: 'Where it is held.',
      status: 'Where the proposal stands in the approval flow.',
      participation: 'How Risansi takes part.',
      suggested: 'True where this was a suggestion rather than a commitment.',
      estimated_cost_inr: { description: 'Budgeted cost.', unit: INR, sensitivity: 'internal' },
      recommendation: 'The case for attending, as submitted.',
      approver_id: 'Who must decide → users.id.',
      decision_notes: 'Why it was approved or refused. Reaches the person who proposed it, so it is written to be read.',
      attend_from: 'First day Risansi attends, which can be narrower than the exhibition\'s own dates.',
      attend_to: 'Last day Risansi attends.',
      closed_at: 'When the exhibition was closed out after the event.',
      reopened_at: 'When a closed exhibition was reopened.',
      website: 'The exhibition\'s own website.',
      city: 'City it is held in.',
      state: 'State it is held in.',
      country: 'Country it is held in. The domestic/overseas split for exhibitions.',
      industry: 'Which industry the exhibition serves, which is what makes it relevant or not.',
      source: 'How Risansi heard about it.',
      start_date: 'First day of the exhibition itself.',
      end_date: 'Last day of the exhibition itself.',
      expenses_reviewed_at: 'When the expenses were signed off after the event.',
      expenses_reviewed_by: 'Who signed them off.',
    },
  },

  exhibition_meetings: {
    relevance: 'core',
    purpose:
      'Everybody met at an exhibition: the company, the person, what was discussed, and what '
      + 'became of it. The lead pipeline an exhibition exists to produce.',
    grain: 'One row per meeting at a stand.',
    joinHints:
      'exhibition_meetings.exhibition_id → exhibitions.id. A meeting may be linked to an existing '
      + 'client (client_id), or turned into a new one (lead_client_id), and onward into a visit, '
      + 'task or opportunity through linked_visit_id, linked_task_id and linked_opportunity_id.',
    gotchas:
      'client_id and lead_client_id are different questions: the first says we already knew them, '
      + 'the second says this meeting created the account. lead_skipped_reason records a '
      + 'deliberate decision NOT to create one, which is not the same as nobody having looked.',
    questions: ['How many leads did this exhibition produce?', 'Which exhibition leads turned into orders?'],
    columns: {
      company_name: 'The company met, as written on the day. May not match any client.',
      contact_person: { description: 'Who was met.', sensitivity: 'pii' },
      discussion: 'What was discussed.',
      requirement: 'What they said they need.',
      outcome: 'How the meeting ended.',
      next_action: 'What was promised.',
      interest: 'How interested they seemed.',
      potential_value_inr: { description: 'What the opportunity might be worth.', unit: INR, notes: 'A guess made at a stand, not a quotation.' },
      high_potential: 'True where the rep flagged this as a lead worth chasing hard.',
      met_by: 'Who from Risansi met them → users.id.',
      met_by_name: 'That person\'s name, snapshotted.',
      met_on: 'The day of the meeting.',
      lead_client_id: 'The client account created from this meeting → clients.id.',
      lead_skipped_reason: 'Why no account was created — a decision, not an omission.',
      linked_opportunity_id: 'The opportunity this meeting produced → opportunities.id.',
      phone: { description: 'Phone number taken at the stand.', sensitivity: 'pii' },
      email: { description: 'Email taken at the stand.', sensitivity: 'pii' },
      city: 'Where the company is based.',
      follow_up_type: 'What kind of follow-up was agreed.',
      follow_up_date: 'When the follow-up is due.',
      follow_up_owner_id: 'Who owes the follow-up → users.id.',
      follow_up_note: 'What the follow-up is.',
      follow_up_set_at: 'When the follow-up was set.',
      follow_up_set_by: 'Who set it.',
      linked_visit_id: 'The visit this meeting led to → visits.id.',
      linked_task_id: 'The task raised off this meeting → tasks.id.',
      lead_created_at: 'When the client account was created from this meeting.',
      lead_created_by: 'Who created it.',
      lead_opportunity_id: 'The opportunity raised at the same time as the account → opportunities.id.',
      lead_decided_at: 'When somebody decided whether to turn this meeting into an account.',
      lead_decided_by: 'Who decided.',
    },
  },

  exhibition_meeting_contacts: {
    relevance: 'supporting',
    purpose: 'Additional people present at one exhibition meeting.',
    grain: 'One row per person. A meeting can have several.',
    columns: {
      name: { description: 'The person met.', sensitivity: 'pii' },
      phone: { description: 'Their phone number.', sensitivity: 'pii' },
      email: { description: 'Their email.', sensitivity: 'pii' },
    },
  },

  exhibition_meeting_cards: {
    relevance: 'supporting',
    purpose: 'Photographs of business cards collected at a meeting.',
    grain: 'One row per card.',
    gotchas: 'bytes is the image — never select it. The card is personal data.',
  },

  exhibition_team: {
    relevance: 'supporting',
    purpose: 'Who attended an exhibition, and in what role.',
    grain: 'One row per person per exhibition.',
    columns: {
      team_role: 'What they are there to do.',
    },
  },

  exhibition_team_days: {
    relevance: 'supporting',
    purpose: 'Which days each team member was on the stand.',
    grain: 'One row per person per day.',
    columns: {
      day: 'The day that team member is on the stand.',
    },
  },

  exhibition_approvals: {
    relevance: 'supporting',
    purpose: 'The decisions taken on an exhibition proposal, in order.',
    grain: 'One row per decision.',
    columns: {
      decision: 'What was decided.',
      actor_id: 'Who decided → users.id.',
      actor_name: 'Their name, snapshotted.',
      comments: 'Why they decided that.',
    },
  },

  exhibition_expenses: {
    relevance: 'supporting',
    purpose: 'What an exhibition cost: estimated, actual and paid, by category.',
    grain: 'One row per expense line.',
    gotchas: 'Three money columns that are not the same thing. estimated_inr is the budget, actual_inr the invoice, paid_inr what has gone out of the door. All in rupees.',
    columns: {
      category: 'What kind of cost it is.',
      estimated_inr: { description: 'Budgeted amount.', unit: INR, sensitivity: 'internal' },
      actual_inr: { description: 'Amount actually incurred.', unit: INR, sensitivity: 'internal' },
      paid_inr: { description: 'Amount paid so far.', unit: INR, sensitivity: 'internal' },
      paid_on: 'When it was paid.',
      description: 'What the cost was for.',
      vendor: 'Who was paid.',
    },
  },

  exhibition_expense_files: {
    relevance: 'supporting',
    purpose: 'Bills and receipts attached to an exhibition expense.',
    grain: 'One row per file.',
  },

  exhibition_reviews: {
    relevance: 'supporting',
    purpose: 'The post-mortem on an exhibition: leads, business won, what worked, whether to go again.',
    grain: 'One row per exhibition.',
    gotchas: 'EMPTY. No exhibition has been reviewed yet, so none of these columns will return anything.',
    columns: {
      new_leads: { description: 'How many new leads the exhibition produced, as judged afterwards.', unit: 'count of leads' },
      opportunities: { description: 'How many opportunities came out of it.', unit: 'count of opportunities' },
      potential_value_inr: { description: 'What those opportunities might be worth.', unit: 'INR (rupees)' },
      business_won_inr: { description: 'Business actually won off the back of it.', unit: 'INR (rupees)' },
      footfall: { description: 'How many people came to the stand.', unit: 'count of visitors' },
      what_worked: 'What went well.',
      what_did_not: 'What did not.',
      key_learnings: 'What to do differently.',
      competitor_notes: 'What competitors were doing at the show.',
      attend_next_year: 'Whether to go again.',
      next_year_notes: 'What to change if we do.',
      reviewed_by_name: 'Name of the reviewer, snapshotted.',
    },
  },

  // ══ Targets and reporting ═════════════════════════════════════════════
  rep_targets: {
    relevance: 'core',
    purpose: 'What each rep is expected to bring in, by financial year.',
    grain: 'One row per rep per financial year per metric.',
    joinHints: 'rep_targets.user_id → users.id. Match fy against the Indian financial year, e.g. "26-27".',
    gotchas: 'This supersedes users.target_cr, which held a single undated figure. The value is in crores.',
    questions: ['How is each rep tracking against target this year?'],
    columns: {
      fy: 'Indian financial year as a string, e.g. "26-27" for April 2026 to March 2027.',
      metric: "What is being targeted. Only 'revenue_cr' is in use.",
      value: { description: 'The target.', unit: CR, scaleWarning: CRORE_TRAP, sensitivity: 'internal' },
    },
  },

  custom_reports: {
    relevance: 'supporting',
    purpose: 'Report definitions people have built and saved for themselves.',
    grain: 'One row per saved report.',
    gotchas: 'doc is the report definition as JSON — the shape of a report, not data. Nothing to aggregate here.',
    columns: {
      owner_id: 'Who built it → users.id.',
      title: 'What they called it.',
      description: 'What the report is for.',
      doc: 'The report definition as JSON: which columns, filters and grouping. Not report output.',
    },
  },

  custom_report_shares: {
    relevance: 'supporting',
    purpose: 'Who a saved report has been shared with.',
    grain: 'One row per report-and-user pair.',
    gotchas: 'EMPTY. No saved report has been shared.',
    columns: {
      shared_by_name: 'Name of whoever shared it, snapshotted.',
    },
  },

  // ══ Operations and audit ══════════════════════════════════════════════
  audit_log: {
    relevance: 'operational',
    purpose:
      'Who changed what, across the whole application. The record that answers "who did this" '
      + 'about any record in the database.',
    grain: 'One row per recorded action. 19,289 rows.',
    joinHints:
      'entity_type and entity_id together point at a row in another table, but as plain values, '
      + 'not a foreign key — so there is no join the database will enforce, and the row pointed at '
      + 'may since have been deleted.',
    gotchas:
      'metadata is JSONB holding the before-state of a change, which is what makes a correction '
      + 'reversible. Its shape differs by action; do not assume a key exists.',
    questions: ['Who changed this client\'s status?', 'What was done to this opportunity last week?'],
    columns: {
      actor_email: { description: 'Who did it.', sensitivity: 'internal' },
      actor_role: 'The role they held at the time.',
      action: 'What they did.',
      entity_type: 'What kind of record it was done to.',
      entity_id: 'Which record, by its id in that table.',
      entity_label: 'A human-readable name for the record, snapshotted so the entry still reads sensibly after a rename.',
      summary: 'What happened, in a sentence.',
      metadata: 'JSONB detail, typically the values as they were before the change.',
      ip: { description: 'IP address the action came from.', sensitivity: 'internal' },
      user_agent: { description: 'Browser the action came from.', sensitivity: 'internal' },
    },
  },

  auth_audit: {
    relevance: 'operational',
    purpose: 'Sign-in attempts, successful and failed, with the reason for each failure.',
    grain: 'One row per authentication event.',
    gotchas: 'There is no lockout in this application. A wrong password followed immediately by the right one succeeds, and the log shows that happening often.',
    questions: ['Is somebody failing to sign in?', 'When did this person last sign in?'],
    columns: {
      event: 'What happened: a sign-in, a failure, a reset.',
      email: { description: 'The address the attempt was made with. The address TYPED, which on a failure may be a misspelling of a real one.', sensitivity: 'internal' },
      reason: 'Why it failed. The column that distinguishes a wrong password from an address with no account.',
      user_id: 'The matched account, where the address matched one → users.id. Null on a failure against an unknown address.',
      role: 'The role that account held at the time.',
    },
  },

  assignment_audit: {
    relevance: 'operational',
    purpose: 'Changes of ownership: who an account or a record was moved from and to.',
    grain: 'One row per reassignment.',
    columns: {
      action: 'What kind of reassignment it was.',
      old_value: 'Who or what it was before.',
      new_value: 'Who or what it is now.',
    },
  },

  notifications: {
    relevance: 'operational',
    purpose: 'In-app notifications sent to users, and whether they have been read.',
    grain: 'One row per notification to one user. 7,241 rows.',
    joinHints: 'notifications.user_id → users.id. entity_type and entity_id point at the record it is about, as plain values.',
    gotchas: 'read_at IS NULL means unread. There is no read boolean.',
    columns: {
      kind: 'What kind of notification it is, which is how the app groups and routes them.',
      section: 'Which part of the app it belongs to.',
      title: 'The headline shown to the user.',
      body: 'The text of the notification.',
      link: 'Where it takes the user.',
      actor: 'Who caused it.',
      read_at: 'When the user read it. Null means they have not.',
    },
  },

  notification_runs: {
    relevance: 'operational',
    purpose:
      'A ledger of the scheduled notification sweeps, so a daily or weekly digest is sent once '
      + 'and not again if the job runs twice.',
    grain: 'One row per sweep per period.',
    columns: {
      kind: 'Which sweep: the daily digest, the weekly one, the escalation.',
      run_key: 'The period it covered, which is what makes it idempotent.',
      sent_at: 'When it went out.',
    },
  },

  app_settings: {
    relevance: 'operational',
    purpose: 'Application-wide settings, as key and value. Holds things like the USD rate used to show dollar equivalents.',
    grain: 'One row per setting.',
    gotchas: 'Only 4 rows. value is text whatever the setting actually is, so a number here needs casting.',
    columns: {
      key: 'The setting name. The primary key.',
      value: 'The setting, always as text — cast it before doing arithmetic.',
    },
  },
};
