'use client';

import { useEffect, useMemo } from 'react';
import { useQueries } from 'convex/react';
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from 'convex/server';
import { convexToJson, type Value } from 'convex/values';

import { analytics } from '@/lib/analytics';

/**
 * `useQuery` for a part of the page the reader can do without: the Save and
 * Alert buttons, the header's account menu, the home page's live chart.
 *
 * Convex's `useQuery` throws when its query fails, and a thrown render error
 * goes up to the route's error boundary (`app/error.tsx`), which replaces the
 * whole page with "Something went wrong". On 11 Dec 2026 Convex refused every
 * request for 40 minutes, and readers who already had a bill open lost the
 * whole page because the Save button could not ask whether the bill was saved.
 *
 * This hook returns `undefined` instead, exactly as while the answer is still
 * loading, so the widget keeps its loading state and the page around it stays.
 * The failure still reaches PostHog error tracking, once per error.
 *
 * Use plain `useQuery` where the page has nothing to show without the answer
 * (the account page, a resumed chat): there the error page is the right one.
 */
export function useOptionalQuery<Query extends FunctionReference<'query'>>(
  query: Query,
  args: FunctionArgs<Query> | 'skip',
): FunctionReturnType<Query> | undefined {
  const skip = args === 'skip';
  const name = getFunctionName(query);
  // Same keying as Convex's own useQuery: equal args never resubscribe.
  const argsKey = skip ? '' : JSON.stringify(convexToJson(args as Value));
  const queries = useMemo(
    (): Parameters<typeof useQueries>[0] =>
      skip ? {} : { result: { query, args: args as Record<string, Value> } },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, argsKey, skip],
  );
  const result: unknown = useQueries(queries).result;
  const error = result instanceof Error ? result : undefined;

  useEffect(() => {
    if (error) analytics.captureException(error);
  }, [error]);

  return error ? undefined : (result as FunctionReturnType<Query> | undefined);
}
