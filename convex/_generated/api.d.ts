/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as afterDeploy from "../afterDeploy.js";
import type * as aggregateBackfill from "../aggregateBackfill.js";
import type * as aggregates from "../aggregates.js";
import type * as aiTrace from "../aiTrace.js";
import type * as alertDigest from "../alertDigest.js";
import type * as alerts from "../alerts.js";
import type * as answer from "../answer.js";
import type * as answerPrompts from "../answerPrompts.js";
import type * as auth from "../auth.js";
import type * as avatars from "../avatars.js";
import type * as baseRates from "../baseRates.js";
import type * as billCards from "../billCards.js";
import type * as billJourney from "../billJourney.js";
import type * as billStage from "../billStage.js";
import type * as billing from "../billing.js";
import type * as billingEmail from "../billingEmail.js";
import type * as bills from "../bills.js";
import type * as catalog_answerSanitize from "../catalog/answerSanitize.js";
import type * as catalog_billsIndex from "../catalog/billsIndex.js";
import type * as catalog_cite from "../catalog/cite.js";
import type * as catalog_completeness from "../catalog/completeness.js";
import type * as catalog_congressCalendar from "../catalog/congressCalendar.js";
import type * as catalog_context from "../catalog/context.js";
import type * as catalog_datasets from "../catalog/datasets.js";
import type * as catalog_fetch from "../catalog/fetch.js";
import type * as catalog_filters from "../catalog/filters.js";
import type * as catalog_measureType from "../catalog/measureType.js";
import type * as catalog_promptTemplate from "../catalog/promptTemplate.js";
import type * as catalog_sponsorName from "../catalog/sponsorName.js";
import type * as catalog_stageSemantics from "../catalog/stageSemantics.js";
import type * as catalog_tools from "../catalog/tools.js";
import type * as catalog_types from "../catalog/types.js";
import type * as catalog_webResults from "../catalog/webResults.js";
import type * as chamber from "../chamber.js";
import type * as chats from "../chats.js";
import type * as claude from "../claude.js";
import type * as codeEmail from "../codeEmail.js";
import type * as congressApi from "../congressApi.js";
import type * as cosponsors from "../cosponsors.js";
import type * as crons from "../crons.js";
import type * as email from "../email.js";
import type * as emailCodes from "../emailCodes.js";
import type * as emailStyle from "../emailStyle.js";
import type * as feedback from "../feedback.js";
import type * as feedbackPicture from "../feedbackPicture.js";
import type * as functions from "../functions.js";
import type * as http from "../http.js";
import type * as hubOrder from "../hubOrder.js";
import type * as indexNow from "../indexNow.js";
import type * as indexNowStatus from "../indexNowStatus.js";
import type * as memberAccountOverrides from "../memberAccountOverrides.js";
import type * as memberAccounts from "../memberAccounts.js";
import type * as memberAccountsParse from "../memberAccountsParse.js";
import type * as memberAccountsVerify from "../memberAccountsVerify.js";
import type * as memberShownAccounts from "../memberShownAccounts.js";
import type * as members from "../members.js";
import type * as mutations from "../mutations.js";
import type * as plan from "../plan.js";
import type * as policyAreaBackfill from "../policyAreaBackfill.js";
import type * as posthogEmail from "../posthogEmail.js";
import type * as posthogLogs from "../posthogLogs.js";
import type * as rateLimits from "../rateLimits.js";
import type * as reasoning from "../reasoning.js";
import type * as savedBills from "../savedBills.js";
import type * as searchQuery from "../searchQuery.js";
import type * as sponsorIdentity from "../sponsorIdentity.js";
import type * as sponsorLookup from "../sponsorLookup.js";
import type * as sync from "../sync.js";
import type * as syncStatus from "../syncStatus.js";
import type * as teacherSignupFields from "../teacherSignupFields.js";
import type * as teacherSignups from "../teacherSignups.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  afterDeploy: typeof afterDeploy;
  aggregateBackfill: typeof aggregateBackfill;
  aggregates: typeof aggregates;
  aiTrace: typeof aiTrace;
  alertDigest: typeof alertDigest;
  alerts: typeof alerts;
  answer: typeof answer;
  answerPrompts: typeof answerPrompts;
  auth: typeof auth;
  avatars: typeof avatars;
  baseRates: typeof baseRates;
  billCards: typeof billCards;
  billJourney: typeof billJourney;
  billStage: typeof billStage;
  billing: typeof billing;
  billingEmail: typeof billingEmail;
  bills: typeof bills;
  "catalog/answerSanitize": typeof catalog_answerSanitize;
  "catalog/billsIndex": typeof catalog_billsIndex;
  "catalog/cite": typeof catalog_cite;
  "catalog/completeness": typeof catalog_completeness;
  "catalog/congressCalendar": typeof catalog_congressCalendar;
  "catalog/context": typeof catalog_context;
  "catalog/datasets": typeof catalog_datasets;
  "catalog/fetch": typeof catalog_fetch;
  "catalog/filters": typeof catalog_filters;
  "catalog/measureType": typeof catalog_measureType;
  "catalog/promptTemplate": typeof catalog_promptTemplate;
  "catalog/sponsorName": typeof catalog_sponsorName;
  "catalog/stageSemantics": typeof catalog_stageSemantics;
  "catalog/tools": typeof catalog_tools;
  "catalog/types": typeof catalog_types;
  "catalog/webResults": typeof catalog_webResults;
  chamber: typeof chamber;
  chats: typeof chats;
  claude: typeof claude;
  codeEmail: typeof codeEmail;
  congressApi: typeof congressApi;
  cosponsors: typeof cosponsors;
  crons: typeof crons;
  email: typeof email;
  emailCodes: typeof emailCodes;
  emailStyle: typeof emailStyle;
  feedback: typeof feedback;
  feedbackPicture: typeof feedbackPicture;
  functions: typeof functions;
  http: typeof http;
  hubOrder: typeof hubOrder;
  indexNow: typeof indexNow;
  indexNowStatus: typeof indexNowStatus;
  memberAccountOverrides: typeof memberAccountOverrides;
  memberAccounts: typeof memberAccounts;
  memberAccountsParse: typeof memberAccountsParse;
  memberAccountsVerify: typeof memberAccountsVerify;
  memberShownAccounts: typeof memberShownAccounts;
  members: typeof members;
  mutations: typeof mutations;
  plan: typeof plan;
  policyAreaBackfill: typeof policyAreaBackfill;
  posthogEmail: typeof posthogEmail;
  posthogLogs: typeof posthogLogs;
  rateLimits: typeof rateLimits;
  reasoning: typeof reasoning;
  savedBills: typeof savedBills;
  searchQuery: typeof searchQuery;
  sponsorIdentity: typeof sponsorIdentity;
  sponsorLookup: typeof sponsorLookup;
  sync: typeof sync;
  syncStatus: typeof syncStatus;
  teacherSignupFields: typeof teacherSignupFields;
  teacherSignups: typeof teacherSignups;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  billsByChamber: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"billsByChamber">;
  billsByStage: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"billsByStage">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
