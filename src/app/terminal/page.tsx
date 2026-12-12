import { snapshot } from "@/terminal/data";
import { Terminal } from "@/terminal/Terminal";
import "./terminal.css";
export const metadata = { title: "Terminal | DeepValue" };
export default async function Page() {
  return <Terminal data={await snapshot()} />;
}
