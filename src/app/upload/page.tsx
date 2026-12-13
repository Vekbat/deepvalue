import type { Metadata } from "next";
import { PlainPage } from "@/components/shell/PlainPage";
import { UploadFlow } from "@/components/upload/UploadFlow";

export const metadata: Metadata = {
  title: "Value any company from its accounts · DeepValue",
  description: "Upload any company's annual report, 10-K or accounts, listed or private. AI reads the statements and DeepValue checks the figures against the document before opening the workspace.",
};

export default function UploadPage() {
  return (
    <PlainPage uploadCurrent>
      <UploadFlow />
    </PlainPage>
  );
}
