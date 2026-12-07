/**
 * @file ui/emailFormat.ts
 * @stamp 2026-11-09
 * @architectural-role Pure Function — the email classifier's category constants and display helpers
 * @description
 * The priority rule, bucket order and labels, and the small error/date/confidence formatters
 * EmailView and its presentational children render with. Nothing here fetches, stores, or calls
 * the Gmail API: every export is input in, data out, so the view and the results table share one
 * definition of "what priority means" and "how a date looks" without dragging state or IO along.
 *
 * @api-declaration
 * CategoryFilter — the results filter union: one bucket, 'all', or the cross-bucket 'priority'.
 * isPriority(row) — true only for IMPORTANT mail outside promotions and social.
 * CATEGORY_ORDER / CATEGORY_LABEL — the bucket order and the words shown for each bucket.
 * errorMessage(err, fallback) — the ApiError message, else the caller's fallback.
 * formatDate(value) — a short day/month date, '—' when absent or invalid.
 * confidenceLabel(value) — a percentage string, '' when null.
 * @contract
 *   assertions:
 *     purity:          pure
 *     state_ownership: []
 *     external_io:     []
 */

import { ApiError } from '@bigbrain/frontend/api/client';
import type { EmailCategory, EmailClassification } from './api-types';

export type CategoryFilter = EmailCategory | 'all' | 'priority';

// Gmail's own IMPORTANT flag is noisy on marketing and social mail, so a priority row must be
// IMPORTANT and outside those two buckets. That leaves the visa/ATO/bill/card-warning pile.
export function isPriority(row: EmailClassification): boolean {
  return (row.labels ?? []).includes('IMPORTANT') && row.category !== 'promotions' && row.category !== 'social';
}

export const CATEGORY_ORDER: EmailCategory[] = ['important_direct', 'receipts_shipping', 'notifications', 'cyber_ai', 'promotions', 'social'];

export const CATEGORY_LABEL: Record<EmailCategory, string> = {
  important_direct: 'Important direct',
  receipts_shipping: 'Orders & shipping',
  notifications: 'Notifications',
  cyber_ai: 'Cyber / AI',
  promotions: 'Promotions / junk',
  social: 'Social',
};

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

export function confidenceLabel(value: number | null): string {
  return value === null ? '' : `${Math.round(value * 100)}%`;
}
