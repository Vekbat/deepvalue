import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { SHARE_BARS as BARS, SHARE_DATE, SHARE_EXAMPLES, SHARE_COMPUTED } from "@/components/landing/shareFigures";

// The image a link to the app shows when shared: the app's own page, in its own colours and type, drawn at build time.
export const alt = "DeepValue: a US-listed company valued by every core method, with every number traced to its source";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// The light theme's tokens from globals.css, converted from OKLCH to hex (the image renderer reads no CSS).
const SHELL = "#f2dfce";
const SHELL_INK = "#2e2b28";
const SHELL_INK_2 = "#5d5753";
const PAPER = "#fff1e5";
const INK = "#2e2b28";
const INK_2 = "#5a5450";
const RULE = "#e1d3c7";
const SOURCED = "#0a693c";
const INPUT = "#0c5499";
const RANGE = "#a6344f";
const CONTEXT = "#938a84";

const FORMS: { sample: string; meaning: string; color: string; italic?: boolean; dotted?: boolean }[] = [
  { sample: SHARE_EXAMPLES[0], meaning: "Read from an SEC filing", color: SOURCED },
  { sample: SHARE_EXAMPLES[1], meaning: "Derived from filed figures", color: INK, italic: true },
  { sample: SHARE_EXAMPLES[2], meaning: "An assumption you can change", color: INPUT, dotted: true },
  { sample: "$" + SHARE_COMPUTED.toFixed(2), meaning: "Computed by a model", color: INK },
];

const AXIS = { min: Math.min(100, ...BARS.map(b => b.low)), max: Math.max(1200, ...BARS.map(b => b.high)) };
const captionDate = new Date(SHARE_DATE).toLocaleDateString("en-US", {month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const at = (value: number): string => `${((value - AXIS.min) / (AXIS.max - AXIS.min)) * 100}%`;

export default async function Image() {
  const [regular, semibold, semiboldItalic] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/og/archivo-regular.ttf")),
    readFile(join(process.cwd(), "src/assets/og/archivo-semibold.ttf")),
    readFile(join(process.cwd(), "src/assets/og/archivo-semibold-italic.ttf")),
  ]);

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: PAPER, fontFamily: "Archivo", color: INK }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 300, padding: "48px 36px", background: SHELL, color: SHELL_INK }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 30, fontWeight: 600 }}>
            <svg width="34" height="34" viewBox="0 0 24 24">
              <rect x="3.6" y="5.6" width="16.8" height="1.6" fill={SHELL_INK} />
              <rect x="3.6" y="9.3" width="16.8" height="1.6" fill={SHELL_INK} opacity="0.7" />
              <rect x="3.6" y="13" width="16.8" height="1.6" fill={SHELL_INK} opacity="0.42" />
              <rect x="11.2" y="3" width="1.6" height="12.6" fill={SHELL_INK} />
              <path d="M12 21.8 8.9 17.3 12 14.6 15.1 17.3Z" fill="#990f3d" />
            </svg>
            DeepValue
          </div>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 19, color: SHELL_INK_2, lineHeight: 1.4 }}>
            <div style={{ display: "flex" }}>Statements · Comps</div>
            <div style={{ display: "flex" }}>Precedents · DCF · LBO</div>
            <div style={{ display: "flex" }}>AI valuation memo</div>
            <div style={{ display: "flex", marginTop: 24, fontSize: 16 }}>Educational tool. Not investment advice.</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "44px 56px 40px" }}>
          <div style={{ display: "flex", borderTop: `2px solid ${INK}`, paddingTop: 18, fontSize: 44, fontWeight: 600, lineHeight: 1.15, letterSpacing: -0.5 }}>
            Value a company by every core method, with every number traced to its source
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 34, gap: 14 }}>
            {BARS.map((bar) => (
              <div key={bar.label} style={{ display: "flex", alignItems: "center", height: 30 }}>
                <div style={{ display: "flex", width: 260, fontSize: 19, fontWeight: 600 }}>{bar.label}</div>
                <div style={{ display: "flex", position: "relative", flex: 1, height: 30, borderLeft: `1px solid ${RULE}` }}>
                  <div style={{ position: "absolute", top: 8, left: at(bar.low), width: `${((bar.high - bar.low) / (AXIS.max - AXIS.min)) * 100}%`, height: 14, background: bar.context ? CONTEXT : RANGE, borderRadius: 2 }} />
                </div>
              </div>
            ))}
            <div style={{ display: "flex", marginLeft: 260, fontSize: 15, color: INK_2 }}>HCA Healthcare on its saved filings, prices of {captionDate}</div>
          </div>
          <div style={{ display: "flex", marginTop: "auto", gap: 30, borderTop: `1px solid ${RULE}`, paddingTop: 18 }}>
            {FORMS.map((form) => (
              <div key={form.meaning} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div
                  style={{
                    display: "flex",
                    fontSize: 24,
                    fontWeight: 600,
                    color: form.color,
                    fontStyle: form.italic ? "italic" : "normal",
                    // The renderer has no dotted borders; a dashed one stands in for the dotted underline of an assumption.
                    borderBottom: form.dotted ? `2px dashed ${form.color}` : "2px solid transparent",
                  }}
                >
                  {form.sample}
                </div>
                <div style={{ display: "flex", fontSize: 15, color: INK_2 }}>{form.meaning}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Archivo", data: regular, style: "normal", weight: 400 },
        { name: "Archivo", data: semibold, style: "normal", weight: 600 },
        { name: "Archivo", data: semiboldItalic, style: "italic", weight: 600 },
      ],
    },
  );
}
