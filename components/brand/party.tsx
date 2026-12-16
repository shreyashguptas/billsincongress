import { cn } from '@/lib/utils';

/**
 * Party marks (documentation/brand.md, "PartyTag"). The dot is the only place
 * party colour appears outside a chart — never tint a name, card or row.
 */
const PARTY_FILL: Record<string, string> = {
  D: 'bg-party-d',
  R: 'bg-party-r',
  I: 'bg-party-i',
};

export function PartyDot({ party, className }: { party?: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block h-2 w-2 shrink-0 rounded-full', PARTY_FILL[party ?? ''] ?? 'bg-party-u', className)}
    />
  );
}

/** "Gary Peters · D-MI": the name in ink, the code in mono. */
export function PartyTag({
  name,
  party,
  state,
  className,
  nameClassName,
}: {
  name: string;
  party?: string | null;
  state?: string | null;
  className?: string;
  /** Extra classes for the name alone, e.g. a link's underline (a flex child does not inherit one). */
  nameClassName?: string;
}) {
  const code = [party, state].filter(Boolean).join('-');
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2 text-sm font-medium text-ink', className)}>
      <PartyDot party={party} />
      <span className={cn('truncate', nameClassName)}>{name}</span>
      {code && <span className="shrink-0 font-mono text-xs font-normal text-ink-2">{code}</span>}
    </span>
  );
}
