import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ViewTicket } from '@blex/contracts/visits';
import { siteDayLabel } from './site-day.js';
import { referrerSource, siteSource } from './visits.js';

/** What a ticket counts: a public post by its address, or a shared work log by its link. */
export type ViewTarget = { kind: 'post'; username: string; slug: string } | { kind: 'share'; token: string };

/** A view the reader stayed for, ready to count on the day and under the source its ticket carries. */
export interface ReadView {
  target: ViewTarget;
  source: string;
  day: string;
}

interface TicketPayload extends ReadView {
  issuedAt: number;
  nonce: string;
}

/** The browser sends a ticket back once the page has been on screen this long, and the server checks it. */
export const readingMs = 10_000;
/** A page left open in a background tab can still count when the reader comes back to it within this time. */
const ticketLifetimeMs = 12 * 3_600_000;
/** The most spent tickets kept at once, so a flood of them cannot grow memory without end. */
const spentLimit = 200_000;
const ticketLimit = 1_024;

function targetKey(target: ViewTarget): string {
  return target.kind === 'post' ? `post:${target.username}/${target.slug}` : `share:${target.token}`;
}

function isTarget(value: unknown): value is ViewTarget {
  if (!value || typeof value !== 'object') return false;
  const target = value as Record<string, unknown>;
  if (target.kind === 'share') return typeof target.token === 'string' && /^[0-9a-f]{32}$/.test(target.token);
  return (
    target.kind === 'post' &&
    typeof target.username === 'string' &&
    typeof target.slug === 'string' &&
    target.username.length > 0 &&
    target.slug.length > 0
  );
}

function isPayload(value: unknown): value is TicketPayload {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Record<string, unknown>;
  return (
    isTarget(payload.target) &&
    typeof payload.source === 'string' &&
    (payload.source === siteSource || /^[a-z0-9.-]{0,100}$/.test(payload.source)) &&
    typeof payload.day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(payload.day) &&
    typeof payload.issuedAt === 'number' &&
    typeof payload.nonce === 'string'
  );
}

export type ViewTickets = ReturnType<typeof createViewTickets>;

/**
 * Signed tickets that let a page count one view without the server writing anything until the reader stays.
 * A ticket names its page, where the reader came from, and when it was issued, so none of it can be changed,
 * sent before the reader could have stayed, or sent twice. Spent tickets are remembered only in memory.
 */
export function createViewTickets(secretKey: string, siteUrl: URL) {
  let spent = new Set<string>();
  let previouslySpent = new Set<string>();
  let rotatedAt = Date.now();
  const sign = (payload: string) =>
    createHmac('sha256', secretKey).update('blex.view-ticket\0').update(payload).digest();

  return {
    issue(target: ViewTarget, referer: string | undefined): ViewTicket {
      const day = siteDayLabel();
      const payload: TicketPayload = {
        target,
        source: referrerSource(referer, siteUrl),
        day,
        issuedAt: Date.now(),
        nonce: randomBytes(12).toString('base64url'),
      };
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return { ticket: `${encoded}.${sign(encoded).toString('base64url')}`, key: targetKey(target), day };
    },

    /** The view a ticket counts, `'spent'` when it was already counted, or null when it cannot count. */
    redeem(ticket: unknown): ReadView | 'spent' | null {
      if (typeof ticket !== 'string' || ticket.length > ticketLimit) return null;
      const [encoded, signature, extra] = ticket.split('.');
      if (!encoded || !signature || extra !== undefined) return null;
      const expected = sign(encoded);
      const provided = Buffer.from(signature, 'base64url');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
      let payload: unknown;
      try {
        payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      if (!isPayload(payload)) return null;
      const now = Date.now();
      const age = now - payload.issuedAt;
      if (age < readingMs || age > ticketLifetimeMs) return null;
      // Each set of spent tickets spans one lifetime and is kept for one more, which outlasts any ticket in it.
      if (now - rotatedAt >= ticketLifetimeMs) {
        previouslySpent = spent;
        spent = new Set();
        rotatedAt = now;
      }
      if (spent.has(payload.nonce) || previouslySpent.has(payload.nonce)) return 'spent';
      // A flood of tickets stops counting rather than growing memory, until the oldest are forgotten.
      if (spent.size >= spentLimit) return 'spent';
      spent.add(payload.nonce);
      return { target: payload.target, source: payload.source, day: payload.day };
    },
  };
}
