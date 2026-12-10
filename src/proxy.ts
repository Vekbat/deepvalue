import { NextResponse, type NextRequest } from "next/server";

/**
 * A company address with a malformed percent escape ("/company/%E0%A4%A") fails in the framework's own routing,
 * before the page's invalid-ticker view can run, as a bare server error. It is answered here instead, as a bad request.
 * Only the routes that take a ticker pass through, so no upload body is buffered by the proxy.
 */
export function proxy(request: NextRequest) {
  try {
    decodeURIComponent(request.nextUrl.pathname);
  } catch {
    return new NextResponse("That address is not a ticker symbol. Search for the company from the first page.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/company/:path*", "/api/company/:path*", "/api/peer/:path*"],
};
