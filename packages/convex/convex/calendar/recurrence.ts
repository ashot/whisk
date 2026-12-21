// The rule parser and expander live in shared so the app expands a series
// the same way, for optimistic writes. See shared/src/lib/recurrence.ts.
export * from "@mail/shared/src/lib/recurrence";
