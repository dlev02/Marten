import { RateLimiter, HOUR, MINUTE } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";

/**
 * Per-user and global rate limits for external bank syncs, webhooks, demo
 * signups, logo lookups, file uploads, and spreadsheet imports.
 */
export const providerRateLimiter = new RateLimiter(components.rateLimiter, {
  plaidLink: { kind: "token bucket", rate: 12, period: HOUR, capacity: 4 },
  plaidExchange: { kind: "token bucket", rate: 12, period: HOUR, capacity: 4 },
  bankSync: { kind: "token bucket", rate: 12, period: HOUR, capacity: 10 },
  bankPreview: { kind: "token bucket", rate: 30, period: HOUR, capacity: 5 },
  webhookAddress: {
    kind: "token bucket",
    rate: 120,
    period: MINUTE,
    capacity: 30,
  },
  webhookGlobal: {
    kind: "token bucket",
    rate: 600,
    period: MINUTE,
    capacity: 120,
  },
  demoSignup: { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
  simplefinConnect: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  websiteLogoLookup: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  receiptUpload: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  merchantLogoUpload: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  dataImport: { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  profilePhotoUpload: {
    kind: "token bucket",
    rate: 20,
    period: HOUR,
    capacity: 5,
  },
});
