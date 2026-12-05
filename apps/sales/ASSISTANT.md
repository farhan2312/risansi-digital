# The Sales Portal assistant

A full-page chat at `/risansi/assistant`, backed by an agent that already
exists on HUF. The portal does not host a model, does not write SQL and does
not administer the agent. It authenticates the person, calls two HTTP methods,
stores the transcript and renders markdown.

## What runs where

```
browser  --->  /api/risansi/chat/**  (this app)  --->  huf.cosmoslabs.tech
                        |
                        '--->  Postgres, schema `chat`
```

The agent is **Sales Portal AI**, running on Claude Haiku on HUF. It reads
`Risansi_Market_Intell` through its own read-only role `chatbot_ro`, and
consults the data dictionary (66 tables, 1,020 columns, 1,086 embeddings)
before it writes a query. That dictionary is why it knows `value_cr` is crore
while `offer_value_inr` is rupees, and that archived clients come out.

A simple question is about 15 seconds and four tool calls; a hard one is about
45 seconds and nineteen. Roughly US$0.003 to $0.021 each.

## Five environment variables

Server-side only, in `.env.local` locally and in the Vercel project settings
for production. **None of them may be prefixed `NEXT_PUBLIC_`** - that prefix
ships the value to the browser.

| | |
|---|---|
| `HUF_URL` | `https://huf.cosmoslabs.tech` |
| `HUF_API_KEY` | service account key |
| `HUF_API_SECRET` | service account secret |
| `HUF_AGENT` | `Sales Portal AI` |
| `HUF_TICKET_SECRET` | ours, not HUF's. Signs the polling tickets |

Make a ticket secret with:

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

With any of them missing the page says the assistant is not configured and the
API answers 503. Nothing else in the portal changes.

## Two gates, deliberately different

**Who may ask** is `chatbot_enabled_roles` in `app_settings`, seeded to
`sysadmin` and nothing else. Read on every request, so turning it on for reps
is a click rather than a deploy.

**Who may change that list** is admin or sysadmin, hardcoded in
`lib/risansi-chatbot.ts`. It must never be read from the setting: if both
answers came from one value, an edit that ticked nothing would lock everybody
out of the only screen that could undo it.

The toggle lives at `/risansi/admin/assistant`, not on the sysadmin Settings
page, because admins have to be able to reach it.

The four narrow roles - `staff`, `viewer`, `registry`, `view_360` - are not
offered. Each reaches the portal through an allowlist of paths in
`lib/risansi-role-paths.ts` that does not name `/risansi/assistant`, so
enabling one would switch the gate on for somebody the layout still turns away
at the door. Offering them needs the path added to their surface too.

## Where things are

| | |
|---|---|
| `lib/risansi-huf.ts` | the two HUF calls, ticket signing, artifact stripping |
| `lib/risansi-chatbot.ts` | the access setting and both gates |
| `lib/risansi-chat-db.ts` | the `chat` schema, every read scoped to one user |
| `lib/risansi-chat-service.ts` | the shared guard, and what happens when somebody asks |
| `app/api/risansi/chat/**` | four handlers |
| `app/risansi/assistant/` | the page |
| `app/risansi/admin/assistant/` | the toggle |
| `migrations/0137_chat_assistant.sql` | the schema and the seeded setting |

Under `/api/risansi/` rather than `/api/chat/` so `proxy.ts` covers it:
its matcher names that prefix, and `scripts/proxy-coverage-check.mjs` fails the
build for a route outside it.

## Things that bite

**The rate limit is per IP and the whole portal is one IP.** HUF allows 20
starts a minute per agent per IP; all 51 users share it. Ten people asking at
once reaches it. `startsInLastMinute()` counts rows rather than keeping a
counter in memory, because two requests on Vercel need not land on the same
instance. The budget here is 18, leaving room for a retry. Raising the real
limit is one line on the HUF side, but only if somebody asks.

**Answers are not deterministic.** The same question twice can give slightly
different numbers - the agent may write slightly different SQL, and reps are
updating deals while it runs. Nothing here caches an answer or assumes two
runs match.

**The agent can be wrong.** It shows its working and its caveats are usually
good, but it is a language model writing queries. The composer carries a
standing note saying so.

**Never set `allow_guest` on the agent.** That makes it callable with no
credentials at all, and it reads live client names, deal values and
outstanding balances.

## Testing

Prove the pipe before blaming the UI - start a run, then poll it:

```
curl -s -X POST "$HUF_URL/api/method/huf.ai.chat_api.run_agent_sync_chat" \
  -H "Authorization: token $HUF_API_KEY:$HUF_API_SECRET" \
  -H 'Content-Type: application/json' \
  --data '{"agent_name":"Sales Portal AI","prompt":"How many open opportunities are there?","create_new":true}'

curl -s -X POST "$HUF_URL/api/method/huf.ai.agent.integration.get_agent_run_status" \
  -H "Authorization: token $HUF_API_KEY:$HUF_API_SECRET" \
  -H 'Content-Type: application/json' \
  --data '{"agent_run_id":"<id from above>"}'
```

Then, in the portal:

- a `rep` gets 403 while the setting says `sysadmin`
- a sysadmin adds `rep`; the same user gets through with no redeploy
- one user cannot load another's conversation by changing the id
- a tampered ticket is rejected with 400, not 403
- reload mid-answer and the answer still arrives
- two tabs polling one run both resolve, and the message is stored once
- `chatbot_ro` cannot read `chat.messages` - test it, do not assume it
- a deactivated user is refused

## Not decided yet

- Whether to show the SQL the agent ran in a collapsible of its own. It is in
  the answer text today; separating it needs a HUF-side change.
- Token and cost per answer. The columns exist and are nullable; filling them
  needs an endpoint on the HUF side.
- Retention on `chat.messages`. Nobody has decided how long transcripts of
  questions about live deal values should be kept.
