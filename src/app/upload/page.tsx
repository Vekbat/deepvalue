import type { Metadata } from "next";
import { PlainPage } from "@/components/shell/PlainPage";
import { UploadFlow } from "@/components/upload/UploadFlow";

export const metadata: Metadata = {
  title: "Value any company from its accounts · DeepValue",
  description: "Upload any company's annual report, 10-K or accounts, listed or private. Claude reads the statements; the app checks every figure against the document and opens the workspace on them.",
};

export default function UploadPage() {
  return (
    <PlainPage uploadCurrent>
      <UploadFlow />
    </PlainPage>
  );
}
