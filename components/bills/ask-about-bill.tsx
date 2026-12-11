'use client';

import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { useAnswers } from '@/components/answers/answer-provider';
import { Button } from '@/components/ui/button';
import { analytics } from '@/lib/analytics';

/**
 * The bill page's three starter questions, shared by the closing band and the
 * experiment's top block so both arms of `bill-page-ask-top` ask the same
 * questions. `noun` rather than a hardcoded "bill": on an H.Res. page the
 * heading above already reads "resolution", and a starter that asks about
 * "this bill" both contradicts it and puts the wrong word into the question
 * the reader sends.
 */
export function billStarters(noun: string): string[] {
  return [
    `What does this ${noun} actually do?`,
    'Where does it stand right now, and what happens next?',
    'Who wrote it, and what else have they introduced?',
  ];
}

/**
 * The bill page's ask affordance (spec §6.4): the "Ask the record" band's
 * contents — the invitation and one ink button on the left, the starter
 * questions as pills on the right.
 *
 * The page no longer hosts its own thread. It opens the persistent panel
 * instead, so a reader who follows a bill card out of an answer and back again
 * keeps one conversation rather than starting a second one here.
 *
 * `focusBillId` is derived from the URL inside the provider, so "this bill"
 * resolves without this component passing it — and keeps resolving correctly
 * after the reader navigates to a different bill.
 */
export function AskAboutBill({
  title,
  noun,
  headingId,
}: {
  title: string;
  noun: string;
  /** Lets the surrounding band name itself after this heading. */
  headingId?: string;
}) {
  const { ask, setOpen, busy } = useAnswers();

  const starters = billStarters(noun);

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_520px] lg:items-center lg:gap-16">
      <div>
        <p className="label-eyebrow">Ask the record</p>
        <h2 id={headingId} className="mt-3 text-display-sm text-ink sm:text-display-md">
          Have a question about this {noun}?
        </h2>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-ink-2">
          Every answer cites the records it came from, and the conversation follows you as you
          read.
        </p>
        <Button
          type="button"
          size="lg"
          disabled={busy}
          onClick={() => setOpen(true, 'bill_page')}
          className="mt-7"
        >
          <MessageSquare className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          Ask about this {noun}
        </Button>
      </div>

      <ul className="flex flex-col items-start gap-2.5" aria-label="Suggested questions">
        {starters.map((q) => (
          <li key={q} className="max-w-full">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                analytics.answerStarterClicked({ surface: 'bill', starter_text: q });
                void ask(q, { source: 'starter' });
              }}
              // A starter pill (brand.md, "Ask composer"): it wraps, so the
              // button's fixed height and single line are lifted.
              className="h-auto min-h-11 max-w-full justify-start whitespace-normal rounded-full px-5 py-2.5 text-left text-ui font-normal leading-snug text-ink-2 hover:bg-paper hover:text-ink touchable:h-auto"
            >
              {q}
            </Button>
          </li>
        ))}
      </ul>
      <p className="sr-only">Questions about {title} are answered in the ask panel.</p>
    </div>
  );
}

/**
 * The one starter that answers the reader's first question, set beside the
 * summary it is about (brand.md, "Bill page order") rather than only in the
 * closing band. The same question as the band's first starter; its own
 * `surface` ("bill_summary") so the two placements can be compared.
 */
export function AskSummaryChip({ noun, className }: { noun: string; className?: string }) {
  const { ask, busy } = useAnswers();
  const q = billStarters(noun)[0];
  return (
    <div className={className}>
      <p className="label-eyebrow">Still unclear?</p>
      <p className="mt-2 max-w-[36ch] text-sm leading-relaxed text-ink-2">
        Ask in your own words. Every answer cites the records it came from.
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => {
          analytics.answerStarterClicked({ surface: 'bill_summary', starter_text: q });
          void ask(q, { source: 'starter' });
        }}
        // A starter pill (brand.md, "Ask composer"), as in the closing band.
        // items-start and a one-line box round the glyph: on two lines it stays
        // beside the first (brand.md, "Icons beside text").
        className="mt-4 h-auto min-h-11 max-w-full items-start justify-start gap-2.5 whitespace-normal rounded-full px-5 py-2.5 text-left text-ui font-normal leading-snug text-ink-2 hover:bg-paper hover:text-ink touchable:h-auto"
      >
        <span className="flex h-lh shrink-0 items-center" aria-hidden="true">
          <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
        </span>
        <span className="text-balance">{q}</span>
      </Button>
    </div>
  );
}

/**
 * The test arm of the bill-page "ask at the top" experiment (flag
 * `bill-page-ask-top`, see `analytics.billAskTopArm`): the closing band's three
 * starters, set under In short so a reader who lands on a bill sees them
 * without scrolling. Renders nothing in the control arm, before the flag
 * arrives, or when it arrives too late to show without moving what the reader
 * is reading. Its own `surface` ("bill_top") so the placements compare.
 */
export function AskBillTop({ noun }: { noun: string }) {
  const { ask, busy } = useAnswers();
  const [arm, setArm] = useState<'test' | 'control' | null>(null);
  useEffect(() => analytics.billAskTopArm(setArm), []);
  if (arm !== 'test') return null;

  const starters = billStarters(noun);
  return (
    <div className="mt-6 border-t border-line pt-4">
      <h2 className="label-eyebrow">Ask about this {noun}</h2>
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Suggested questions">
        {starters.map((q) => (
          <li key={q} className="max-w-full">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                analytics.answerStarterClicked({ surface: 'bill_top', starter_text: q });
                void ask(q, { source: 'starter' });
              }}
              // A starter pill (brand.md, "Ask composer"), as in the closing band.
              className="h-auto min-h-11 max-w-full items-start justify-start gap-2.5 whitespace-normal rounded-full px-4 py-2.5 text-left text-ui font-normal leading-snug text-ink-2 hover:bg-paper hover:text-ink touchable:h-auto"
            >
              <span className="flex h-lh shrink-0 items-center" aria-hidden="true">
                <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
              </span>
              {q}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
