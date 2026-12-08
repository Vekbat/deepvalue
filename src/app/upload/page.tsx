import type { Metadata } from "next";
import { PlainPage } from "@/components/shell/PlainPage";
import { UploadFlow } from "@/components/upload/UploadFlow";

export const metadata: Metadata = {
  title: "Value a company from its annual report · DeepValue",
  description: "Upload any public company's annual report or 10-K. Claude reads the statements; the app checks every figure against the report and opens the workspace on them.",
};

export default function UploadPage() {
  return (
    <PlainPage uploadCurrent>
      <UploadFlow />
    </PlainPage>
  );
}
