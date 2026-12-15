// WebKit rejects a Next.js RSC prefetch that a same-tab navigation interrupts
// with a same-origin "access control" error, and reports no failed request.
// Recognise exactly that message: a same-origin ?_rsc= page URL, thrown only
// from Next's own static chunks. The caller must also prove the timing: the
// error arrived on the tab it was navigating away, during that navigation.
export function interruptedPrefetch(error, origin) {
  const [first, ...frames] = String(error?.stack ?? "").split("\n");
  const at = first.match(/^Fetch API cannot load (\S+) due to access control checks\.$/);
  if (!at || !URL.canParse(at[1])) return false;
  const url = new URL(at[1]);
  return url.origin === origin && url.searchParams.has("_rsc") && !url.pathname.startsWith("/api/") &&
    frames.length > 0 && frames.every(frame => /^\s+at /.test(frame) && frame.includes(origin + "/_next/static/"));
}
