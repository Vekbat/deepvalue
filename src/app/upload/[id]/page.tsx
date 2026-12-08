import type { Metadata } from "next";
import { UploadedWorkspace } from "@/components/upload/UploadedWorkspace";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}

export const metadata: Metadata = { title: "Uploaded report · DeepValue" };

/** A workspace built from an uploaded report. It is kept in the browser, so the page is drawn there. */
export default async function UploadedPage({ params, searchParams }: PageProps) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  return <UploadedWorkspace id={id} initialView={view ?? ""} />;
}
