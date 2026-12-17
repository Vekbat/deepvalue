// WebKit rejects a Next.js RSC prefetch that a same-tab navigation interrupts
// with a same-origin "access control" error, and reports no failed request.
// Recognise exactly that message: a same-origin ?_rsc= page URL, thrown only
// from Next's own static chunks. The timing comes from leavingWindow below.
export function interruptedPrefetch(error, origin) {
  const [first, ...frames] = String(error?.stack ?? "").split("\n");
  const at = first.match(/^Fetch API cannot load (\S+) due to access control checks\.$/);
  if (!at || !URL.canParse(at[1])) return false;
  const url = new URL(at[1]);
  return url.origin === origin && url.searchParams.has("_rsc") && !url.pathname.startsWith("/api/") &&
    frames.length > 0 && frames.every(frame => /^\s+at /.test(frame) && frame.includes(origin + "/_next/static/"));
}

// The window for one same-tab goto to `destination`. It opens when the goto
// starts on a loaded page and lasts while the tab still shows that page: it
// shuts once the main frame commits another URL, so an error raised by the
// destination page is never excused. A same-document history update on the
// page being left (Next's router replaces its state in place) keeps the URL
// and the window. Recorded WebKit traces deliver the interrupted prefetch
// before the commit. If a run ever delivers it later, the check fails. A goto
// to the URL the tab already shows is a reload: use reloadWindow.
export function leavingWindow(tab, origin, destination) {
  const left = tab.url();
  let open = left !== "about:blank" && left !== destination;
  const arrived = frame => { if (frame === tab.mainFrame() && frame.url() !== left) open = false; };
  tab.on("framenavigated", arrived);
  return {
    excuses: (source, error) => open && source === tab && tab.url() === left && interruptedPrefetch(error, origin),
    close() { open = false; tab.off("framenavigated", arrived); },
  };
}

// The window for one reload of the page the tab shows. The URL does not change,
// so the commit is recognised differently: the first main-frame navigation
// event after the reload's own document response. Same-document history
// updates on the page being left (Next's router, or the Terminal dropping a
// ?screen= link) can come before that response and keep the window open. One
// that changes the URL, the destination's DOMContentLoaded, or close() shuts it.
// The window can shut early, never late: a prefetch error that arrives after
// it fails the check. Recorded locally in WebKit, 200 navigations off a still
// hydrating /terminal: all 40 interrupted prefetches arrived before the
// navigation's response, and in 4 a same-document update came between that
// response and the commit, which shuts the window early.
export function reloadWindow(tab, origin) {
  const left = tab.url();
  let open = left !== "about:blank";
  let answered = false;
  const responded = response => {
    const request = response.request();
    if (request.isNavigationRequest() && request.frame() === tab.mainFrame()) answered = true;
  };
  const arrived = frame => { if (frame === tab.mainFrame() && (answered || frame.url() !== left)) open = false; };
  const loaded = () => { open = false; };
  tab.on("response", responded);
  tab.on("framenavigated", arrived);
  tab.on("domcontentloaded", loaded);
  return {
    excuses: (source, error) => open && source === tab && tab.url() === left && interruptedPrefetch(error, origin),
    close() {
      open = false;
      tab.off("response", responded);
      tab.off("framenavigated", arrived);
      tab.off("domcontentloaded", loaded);
    },
  };
}
