import { expect, test } from "bun:test";
import { mailStore } from "./mailStore";
import { mailPersistenceHooks } from "./registry";

// Booting with no network: the cache is the only source, so what it holds
// must reach the store and survive the saved login being restored.

test("the cached roster lands when no live roster has arrived", () => {
  mailStore.setState({ accounts: {} } as never);
  const cached = { accounts: { a1: { _id: "a1", email: "me@example.com" } } };
  mailPersistenceHooks(mailStore as never).onCritical(cached);
  expect(Object.keys(mailStore.getState().accounts)).toEqual(["a1"]);
});

test("a live roster that arrived first is not overwritten by the cache", () => {
  mailStore.setState({ accounts: { live: { _id: "live", email: "now@example.com" } } } as never);
  mailPersistenceHooks(mailStore as never).onCritical({ accounts: { stale: { _id: "stale" } } });
  expect(Object.keys(mailStore.getState().accounts)).toEqual(["live"]);
});

test("restoring the saved login keeps the cached schedule; switching logins clears it", () => {
  mailStore.setState({ authToken: null, events: { e1: { _id: "e1" } }, calendars: { c1: { _id: "c1" } } } as never);
  mailStore.getState().setAuthToken("token-a");
  expect(Object.keys(mailStore.getState().events)).toEqual(["e1"]);
  mailStore.getState().setAuthToken("token-b");
  expect(Object.keys(mailStore.getState().events)).toEqual([]);
  mailStore.setState({ events: { e2: { _id: "e2" } } } as never);
  mailStore.getState().setAuthToken(null);
  expect(Object.keys(mailStore.getState().events)).toEqual([]);
});
