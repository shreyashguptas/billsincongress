'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { analytics } from '@/lib/analytics';
import { stageFill } from '@/components/brand/status';
import { measureStageLabel } from '@/lib/utils/bill-stages';
import type { BillPageExtras } from '@/lib/services/bills-service';
import { Arrow } from '@/components/brand/arrow';

type ShortBill = BillPageExtras['related'][number];

/** How many bills each of the two lists shows. */
const WHAT_NEXT_BILLS = 3;

/**
 * The arm of the bill-page "What next" experiment (flag `bill-page-what-next`,
 * see `analytics.billWhatNextArm`). null before the flag arrives, when it
 * arrives too late, or with PostHog off: the page then renders as the control.
 */
export function useWhatNextArm(): 'test' | 'control' | null {
  const [arm, setArm] = useState<'test' | 'control' | null>(null);
  useEffect(() => analytics.billWhatNextArm(setArm), []);
  return arm;
}

/**
 * "What next": the test arm of `bill-page-what-next`, right after the summary,
 * where most readers still are (they leave at about a third of the page). Two
 * short lists, "More from <sponsor>" (their newest other bills in this
 * Congress) and "More on <topic>" (the topic's most recently acted on), each
 * with a link to the whole set. Lists only, never a count (AGENTS.md: a count
 * from a capped read is not shown). Renders nothing in the control arm, so the
 * control page is the page as it was; "Keep reading" at the foot stays for
 * everyone, which keeps the crawlable links where they were.
 */
export function BillWhatNext({
  billId,
  sponsorName,
  sponsorAllHref,
  sponsorBills,
  policyArea,
  topicHref,
  topicBills,
}: {
  billId: string;
  sponsorName: string;
  /**
   * The bills list filtered to this sponsor and this Congress: the whole set
   * the three come from (the member page shows only the newest ten).
   */
  sponsorAllHref: string | null;
  sponsorBills: ShortBill[];
  policyArea: string | null;
  /** The topic's hub page, when the bill has a topic with a hub. */
  topicHref: string | null;
  topicBills: ShortBill[];
}) {
  const fromSponsor = sponsorBills.slice(0, WHAT_NEXT_BILLS);
  const onTopic = topicBills.filter((b) => !fromSponsor.some((s) => s.billId === b.billId)).slice(0, WHAT_NEXT_BILLS);
  if (fromSponsor.length === 0 && onTopic.length === 0) return null;

  return (
    <section aria-labelledby="bill-what-next-title" className="container-editorial pb-16 sm:pb-20">
      <div className="border-t border-line pt-12 sm:pt-16">
        <h2 id="bill-what-next-title" className="label-eyebrow">
          What next
        </h2>
        <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
          {fromSponsor.length > 0 && sponsorName && (
            <ShortList
              heading={`More from ${sponsorName}`}
              bills={fromSponsor}
              fromBillId={billId}
              target="sponsor_bill"
              all={sponsorAllHref ? { href: sponsorAllHref, label: `All bills by ${sponsorName} in this Congress`, target: 'sponsor_all' } : null}
            />
          )}
          {onTopic.length > 0 && policyArea && (
            <ShortList
              heading={`More on ${policyArea}`}
              bills={onTopic}
              fromBillId={billId}
              target="topic_bill"
              all={topicHref ? { href: topicHref, label: `All ${policyArea} bills`, target: 'topic_all' } : null}
            />
          )}
        </div>
      </div>
    </section>
  );
}

function ShortList({
  heading,
  bills,
  fromBillId,
  target,
  all,
}: {
  heading: string;
  bills: ShortBill[];
  fromBillId: string;
  target: 'sponsor_bill' | 'topic_bill';
  all: { href: string; label: string; target: 'sponsor_all' | 'topic_all' } | null;
}) {
  return (
    <div className="min-w-0">
      <h3 className="font-serif text-[1.375rem] leading-8 text-ink">{heading}</h3>
      <ul className="mt-4 border-t border-line">
        {bills.map((b, i) => (
          <li key={b.billId} className="border-b border-line">
            <Link
              href={`/bills/${b.billId}`}
              onClick={() =>
                analytics.billWhatNextClicked({
                  from_bill_id: fromBillId,
                  target,
                  to_path: `/bills/${b.billId}`,
                  position: i + 1,
                })
              }
              className="focus-ring group flex gap-4 rounded-sm py-4 sm:items-baseline"
            >
              <span className="w-24 shrink-0 font-mono text-xs text-ink-2 tabular">
                {b.billTypeLabel} {b.billNumber}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ink group-hover:underline">{b.title}</span>
                {b.progressStage !== null && (
                  <span className="mt-1 flex items-center gap-2 text-sm text-ink-3">
                    <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${stageFill(b.progressStage)}`} />
                    {measureStageLabel(b.progressStage, b.billType)}
                  </span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {all && (
        <Link
          href={all.href}
          onClick={() => analytics.billWhatNextClicked({ from_bill_id: fromBillId, target: all.target, to_path: all.href })}
          className="touch-hit focus-ring mt-4 inline-block rounded-sm text-sm text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink touchable:py-3"
        >
          {all.label} <Arrow />
        </Link>
      )}
    </div>
  );
}
