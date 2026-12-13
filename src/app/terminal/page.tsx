import { snapshot, terminalRows } from "@/terminal/data";
import { Terminal } from "@/terminal/Terminal";
import "./terminal.css";
import "./navigation.css";
import "./monitor.css";
export const metadata = { title: "Terminal | DeepValue" };
export default async function Page() {
  const data = await snapshot();
  return <Terminal data={{ ...data, rows: terminalRows(data.rows) }} />;
}
