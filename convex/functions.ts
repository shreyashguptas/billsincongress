import { Triggers, type Trigger } from "convex-helpers/server/triggers";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import type { GenericMutationCtx } from "convex/server";
import { DataModel, Doc } from "./_generated/dataModel";
import {
  internalMutation as rawInternalMutation,
  mutation as rawMutation,
} from "./_generated/server";
import { billsByChamber, billsByStage, DEFAULT_STAGE } from "./aggregates";
import { billCardOf, sameCard, writeCard } from "./billCards";
import { writeShownAccounts } from "./memberShownAccounts";

/**
 * Triggers that keep derived data in step with its source: the bill aggregates
 * and `billCards` with `bills`, and `memberShownAccounts` with
 * `memberAccounts`. For the aggregates: any
 * mutation importing `internalMutation` / `mutation` from this module (rather
 * than from `_generated/server`) fires them transactionally on every bills
 * insert / patch / replace / delete. `idempotentTrigger()` is used so writes
 * survive temporarily out-of-sync aggregates (e.g. a sync between deploy and
 * the one-time `aggregateBackfill:run`).
 */
const triggers = new Triggers<DataModel>();

type BillsCtx = GenericMutationCtx<DataModel>;
type BillsTrigger = Trigger<BillsCtx, DataModel, "bills">;

/**
 * These MUST mirror the `namespace` / `sortKey` functions in aggregates.ts
 * exactly — if they drift, a genuine key change gets skipped below and the
 * aggregate silently goes wrong. That's why DEFAULT_STAGE is imported, not
 * repeated.
 */
const chamberKey = (doc: Doc<"bills">) => `${doc.congress}:${doc.billType}`;
const stageKey = (doc: Doc<"bills">) =>
  `${doc.congress}:${doc.progressStage ?? DEFAULT_STAGE}`;

/**
 * Fire `inner` only when the aggregate's key actually changed. The component's
 * `replaceOrInsert` is an unconditional delete-then-insert on the btree, so a
 * patch touching only fields the aggregates don't key on still rewrites btree
 * paths — the source of "retried due to write conflicts in table btreeNode".
 *
 * Skipping is exactly equivalent, not an approximation: neither aggregate
 * defines a `sumValue`, so an unchanged namespace + sortKey means the deleted
 * and re-inserted entries are identical. Inserts and deletes always fire.
 */
function onKeyChange(
  inner: BillsTrigger,
  keyOf: (doc: Doc<"bills">) => string,
): BillsTrigger {
  return async (ctx, change) => {
    if (
      change.operation === "update" &&
      keyOf(change.oldDoc) === keyOf(change.newDoc)
    ) {
      return;
    }
    await inner(ctx, change);
  };
}

triggers.register(
  "bills",
  onKeyChange(billsByChamber.idempotentTrigger<BillsCtx>(), chamberKey),
);
triggers.register(
  "bills",
  onKeyChange(billsByStage.idempotentTrigger<BillsCtx>(), stageKey),
);

// The slim copy a bill page's short lists read (convex/billCards.ts). Most bill
// writes are sync bookkeeping (lastSyncAttempt, syncedEndpoints) that no card
// holds, so the card is read and written only when one of its fields changed.
triggers.register("bills", async (ctx, change) => {
  if (
    change.operation === "update" &&
    sameCard(billCardOf(change.oldDoc), billCardOf(change.newDoc))
  ) {
    return;
  }
  const billId = (change.newDoc ?? change.oldDoc).billId;
  await writeCard(ctx, billId, change.newDoc);
});

// What a page shows of a member's accounts (`memberShownAccounts`), rewritten
// with the row it is read from.
triggers.register("memberAccounts", async (ctx, change) => {
  await writeShownAccounts(ctx, (change.newDoc ?? change.oldDoc).bioguideId, change.newDoc);
});

export const internalMutation = customMutation(
  rawInternalMutation,
  customCtx(triggers.wrapDB),
);

export const mutation = customMutation(
  rawMutation,
  customCtx(triggers.wrapDB),
);
