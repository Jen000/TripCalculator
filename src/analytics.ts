import type { PostHog } from "posthog-js";

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? "https://us.i.posthog.com";

// posthog-js is large, so it's loaded on demand rather than bundled into the
// initial chunk. Calls made before it arrives are queued in order.
let client: Promise<PostHog> | null = null;

export function initAnalytics() {
  if (client || !KEY) return;
  const key = KEY;
  client = import("posthog-js").then(({ default: posthog }) => {
    posthog.init(key, {
      api_host: HOST,
      person_profiles: "identified_only",
      capture_pageview: false,
      capture_pageleave: true,
    });
    return posthog;
  });
  // Analytics must never break the app (ad blockers, offline, ...).
  client.catch(() => { client = null; });
}

function withClient(fn: (posthog: PostHog) => void) {
  client?.then(fn).catch(() => {});
}

export function identify(userSub: string, props?: { firstName?: string | null }) {
  withClient((p) => p.identify(userSub, props?.firstName ? { firstName: props.firstName } : undefined));
}

export function resetAnalytics() {
  withClient((p) => p.reset());
}

export function track(event: string, props?: Record<string, unknown>) {
  withClient((p) => p.capture(event, props));
}

export function trackPageview(path: string) {
  // Capture the URL now; the route may have changed by the time posthog loads.
  const url = window.location.href;
  withClient((p) => p.capture("$pageview", { $current_url: url, path }));
}
