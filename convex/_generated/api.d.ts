/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountDeletion from "../accountDeletion.js";
import type * as agentAccess from "../agentAccess.js";
import type * as agentClients from "../agentClients.js";
import type * as agentHttp from "../agentHttp.js";
import type * as auth from "../auth.js";
import type * as authEmail from "../authEmail.js";
import type * as creditScores from "../creditScores.js";
import type * as crons from "../crons.js";
import type * as files from "../files.js";
import type * as forecasting from "../forecasting.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as investmentInternal from "../investmentInternal.js";
import type * as investments from "../investments.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accountMerge from "../lib/accountMerge.js";
import type * as lib_accountSync from "../lib/accountSync.js";
import type * as lib_agentActor from "../lib/agentActor.js";
import type * as lib_agentAudit from "../lib/agentAudit.js";
import type * as lib_agentAuth from "../lib/agentAuth.js";
import type * as lib_agentCall from "../lib/agentCall.js";
import type * as lib_agentConfig from "../lib/agentConfig.js";
import type * as lib_agentExecution from "../lib/agentExecution.js";
import type * as lib_agentLimits from "../lib/agentLimits.js";
import type * as lib_agentSnapshots from "../lib/agentSnapshots.js";
import type * as lib_agentTools from "../lib/agentTools.js";
import type * as lib_bankProviders from "../lib/bankProviders.js";
import type * as lib_categoryDefaults from "../lib/categoryDefaults.js";
import type * as lib_chartDefaults from "../lib/chartDefaults.js";
import type * as lib_credentialCrypto from "../lib/credentialCrypto.js";
import type * as lib_creditScores from "../lib/creditScores.js";
import type * as lib_dashboardWidgets from "../lib/dashboardWidgets.js";
import type * as lib_fileHttp from "../lib/fileHttp.js";
import type * as lib_finance from "../lib/finance.js";
import type * as lib_forecast from "../lib/forecast.js";
import type * as lib_forecastValidators from "../lib/forecastValidators.js";
import type * as lib_importedAccounts from "../lib/importedAccounts.js";
import type * as lib_investmentData from "../lib/investmentData.js";
import type * as lib_investmentSample from "../lib/investmentSample.js";
import type * as lib_investmentSync from "../lib/investmentSync.js";
import type * as lib_limits from "../lib/limits.js";
import type * as lib_lunchflowApi from "../lib/lunchflowApi.js";
import type * as lib_merchantAliases from "../lib/merchantAliases.js";
import type * as lib_merchantImageFetch from "../lib/merchantImageFetch.js";
import type * as lib_merchantImageValidation from "../lib/merchantImageValidation.js";
import type * as lib_merchantNames from "../lib/merchantNames.js";
import type * as lib_navigation from "../lib/navigation.js";
import type * as lib_passwordHash from "../lib/passwordHash.js";
import type * as lib_passwordReset from "../lib/passwordReset.js";
import type * as lib_plaidApi from "../lib/plaidApi.js";
import type * as lib_providerLimits from "../lib/providerLimits.js";
import type * as lib_recurring from "../lib/recurring.js";
import type * as lib_recurringDetection from "../lib/recurringDetection.js";
import type * as lib_recurringPayments from "../lib/recurringPayments.js";
import type * as lib_reminderEmail from "../lib/reminderEmail.js";
import type * as lib_reminders from "../lib/reminders.js";
import type * as lib_resetLimits from "../lib/resetLimits.js";
import type * as lib_safeWebsiteRequest from "../lib/safeWebsiteRequest.js";
import type * as lib_simplefinApi from "../lib/simplefinApi.js";
import type * as lib_transactionFilters from "../lib/transactionFilters.js";
import type * as lib_transactions from "../lib/transactions.js";
import type * as merchantLogoFetch from "../merchantLogoFetch.js";
import type * as merchantLogos from "../merchantLogos.js";
import type * as plaid from "../plaid.js";
import type * as plaidInternal from "../plaidInternal.js";
import type * as providerSecurity from "../providerSecurity.js";
import type * as recurring from "../recurring.js";
import type * as reminderDelivery from "../reminderDelivery.js";
import type * as reminders from "../reminders.js";
import type * as sample from "../sample.js";
import type * as securityMaintenance from "../securityMaintenance.js";
import type * as sessions from "../sessions.js";
import type * as settings from "../settings.js";
import type * as simplefin from "../simplefin.js";
import type * as simplefinInternal from "../simplefinInternal.js";
import type * as transactions from "../transactions.js";
import type * as validators from "../validators.js";
import type * as workspace from "../workspace.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountDeletion: typeof accountDeletion;
  agentAccess: typeof agentAccess;
  agentClients: typeof agentClients;
  agentHttp: typeof agentHttp;
  auth: typeof auth;
  authEmail: typeof authEmail;
  creditScores: typeof creditScores;
  crons: typeof crons;
  files: typeof files;
  forecasting: typeof forecasting;
  http: typeof http;
  imports: typeof imports;
  investmentInternal: typeof investmentInternal;
  investments: typeof investments;
  "lib/access": typeof lib_access;
  "lib/accountMerge": typeof lib_accountMerge;
  "lib/accountSync": typeof lib_accountSync;
  "lib/agentActor": typeof lib_agentActor;
  "lib/agentAudit": typeof lib_agentAudit;
  "lib/agentAuth": typeof lib_agentAuth;
  "lib/agentCall": typeof lib_agentCall;
  "lib/agentConfig": typeof lib_agentConfig;
  "lib/agentExecution": typeof lib_agentExecution;
  "lib/agentLimits": typeof lib_agentLimits;
  "lib/agentSnapshots": typeof lib_agentSnapshots;
  "lib/agentTools": typeof lib_agentTools;
  "lib/bankProviders": typeof lib_bankProviders;
  "lib/categoryDefaults": typeof lib_categoryDefaults;
  "lib/chartDefaults": typeof lib_chartDefaults;
  "lib/credentialCrypto": typeof lib_credentialCrypto;
  "lib/creditScores": typeof lib_creditScores;
  "lib/dashboardWidgets": typeof lib_dashboardWidgets;
  "lib/fileHttp": typeof lib_fileHttp;
  "lib/finance": typeof lib_finance;
  "lib/forecast": typeof lib_forecast;
  "lib/forecastValidators": typeof lib_forecastValidators;
  "lib/importedAccounts": typeof lib_importedAccounts;
  "lib/investmentData": typeof lib_investmentData;
  "lib/investmentSample": typeof lib_investmentSample;
  "lib/investmentSync": typeof lib_investmentSync;
  "lib/limits": typeof lib_limits;
  "lib/lunchflowApi": typeof lib_lunchflowApi;
  "lib/merchantAliases": typeof lib_merchantAliases;
  "lib/merchantImageFetch": typeof lib_merchantImageFetch;
  "lib/merchantImageValidation": typeof lib_merchantImageValidation;
  "lib/merchantNames": typeof lib_merchantNames;
  "lib/navigation": typeof lib_navigation;
  "lib/passwordHash": typeof lib_passwordHash;
  "lib/passwordReset": typeof lib_passwordReset;
  "lib/plaidApi": typeof lib_plaidApi;
  "lib/providerLimits": typeof lib_providerLimits;
  "lib/recurring": typeof lib_recurring;
  "lib/recurringDetection": typeof lib_recurringDetection;
  "lib/recurringPayments": typeof lib_recurringPayments;
  "lib/reminderEmail": typeof lib_reminderEmail;
  "lib/reminders": typeof lib_reminders;
  "lib/resetLimits": typeof lib_resetLimits;
  "lib/safeWebsiteRequest": typeof lib_safeWebsiteRequest;
  "lib/simplefinApi": typeof lib_simplefinApi;
  "lib/transactionFilters": typeof lib_transactionFilters;
  "lib/transactions": typeof lib_transactions;
  merchantLogoFetch: typeof merchantLogoFetch;
  merchantLogos: typeof merchantLogos;
  plaid: typeof plaid;
  plaidInternal: typeof plaidInternal;
  providerSecurity: typeof providerSecurity;
  recurring: typeof recurring;
  reminderDelivery: typeof reminderDelivery;
  reminders: typeof reminders;
  sample: typeof sample;
  securityMaintenance: typeof securityMaintenance;
  sessions: typeof sessions;
  settings: typeof settings;
  simplefin: typeof simplefin;
  simplefinInternal: typeof simplefinInternal;
  transactions: typeof transactions;
  validators: typeof validators;
  workspace: typeof workspace;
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
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
