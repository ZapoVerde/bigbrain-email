/**
 * @file src/apply/model.ts
 * @stamp 2026-11-10
 * @architectural-role Pure Function — the Gmail label/bucket mapping rules
 * @description
 * The one place that says which Gmail labels a bucket means, in both directions: which labels to
 * add for a model category, which tab a category belongs to, and which category a set of Gmail
 * labels currently represents. Deliberately free of Gmail and Postgres, so the two IO wrappers
 * can call it and stay bodies-of-the-call.
 *
 * The custom labels are passed in rather than looked up here: resolving a label name to an id is
 * a Gmail read, so it belongs to the caller. This module only compares ids.
 *
 * @api-declaration
 * targetLabels(category, ordersLabelId, cyberLabelId) — the exact label ids a category requires
 * gmailBucketFor(category) — which Gmail tab a category lives in
 * bucketFromGmailLabels(labels, ordersLabelId, cyberLabelId) — the tab implied by current labels
 * categoryForBucket(bucket, labels, ordersLabelId, cyberLabelId) — the category a tab+labels imply
 *
 * @contract
 *   assertions:
 *     purity:          pure (input in, derived output out; no IO)
 *     state_ownership: []
 *     external_io:     []
 */

import type { EmailCategory } from '../classifier/types.js';
import type { GmailBucket } from './types.js';

export function targetLabels(category: EmailCategory, ordersLabelId: string, cyberLabelId: string): string[] {
  switch (category) {
    case 'important_direct':
      return ['CATEGORY_PERSONAL'];
    case 'receipts_shipping':
      return ['CATEGORY_UPDATES', ordersLabelId];
    case 'notifications':
      return ['CATEGORY_UPDATES'];
    case 'promotions':
      return ['CATEGORY_PROMOTIONS'];
    case 'social':
      return ['CATEGORY_SOCIAL'];
    case 'cyber_ai':
      return ['CATEGORY_UPDATES', cyberLabelId];
  }
}

export function gmailBucketFor(category: EmailCategory): GmailBucket {
  switch (category) {
    case 'important_direct':
      return 'primary';
    case 'receipts_shipping':
    case 'notifications':
    case 'cyber_ai':
      return 'updates';
    case 'promotions':
      return 'promotions';
    case 'social':
      return 'social';
  }
}

export function bucketFromGmailLabels(
  labels: string[],
  ordersLabelId: string | undefined,
  cyberLabelId: string | undefined,
): GmailBucket | null {
  if (labels.includes('CATEGORY_SOCIAL')) return 'social';
  if (labels.includes('CATEGORY_PROMOTIONS')) return 'promotions';
  if (
    (ordersLabelId && labels.includes(ordersLabelId)) ||
    (cyberLabelId && labels.includes(cyberLabelId)) ||
    labels.includes('CATEGORY_UPDATES') ||
    labels.includes('CATEGORY_FORUMS')
  ) {
    return 'updates';
  }
  if (labels.includes('CATEGORY_PERSONAL')) return 'primary';
  return null;
}

export function categoryForBucket(
  bucket: GmailBucket,
  labels: string[],
  ordersLabelId: string | undefined,
  cyberLabelId: string | undefined,
): EmailCategory {
  if (bucket === 'primary') return 'important_direct';
  if (bucket === 'social') return 'social';
  if (bucket === 'promotions') return 'promotions';
  if (ordersLabelId && labels.includes(ordersLabelId)) return 'receipts_shipping';
  if (cyberLabelId && labels.includes(cyberLabelId)) return 'cyber_ai';
  return 'notifications';
}
