"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  Flag,
  Info,
  Link2,
  Music2,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  VolumeX,
  X,
} from "lucide-react";
import type { Clip } from "@/lib/types";
import {
  POLICY_RULES,
  RISK_LABEL,
  buildPostKit,
  trimSuggestion,
  type Finding,
  type PolicyRisk,
} from "@/lib/tiktok";
import {
  TIKTOK_POLICIES,
  policiesFor,
  type GuidelineId,
  type LinkScan,
  type Verdict,
} from "@/lib/tiktok-official";
import type { StudioSettings } from "@/lib/store";

const GUIDELINES = "https://www.tiktok.com/community-guidelines/en/";
const BRANDED = "https://www.tiktok.com/legal/page/global/bc-policy/en";

const LEVEL: Record<"clear" | "review" | "high", { text: string; ring: string; bg: string; fg: string }> = {
  clear: { text: "Looks postable", ring: "border-[#3ee6b0]/40", bg: "bg-[#3ee6b0]/12", fg: "text-[#67f0c4]" },
  review: { text: "Review before posting", ring: "border-[#ffd166]/45", bg: "bg-[#ffd166]/12", fg: "text-[#ffd166]" },
  high: { text: "Likely removed", ring: "border-[#ff6a4d]/50", bg: "bg-[#ff6a4d]/12", fg: "text-[#ff8b74]" },
};

export type PolicyPanelProps = {
  clips: Clip[];
  settings: StudioSettings;
  selected: Clip | null;
  verdict: Verdict;
  linkScan: LinkScan | null;
  onScanLink: (url: string) => Promise<LinkScan>;
  onClose: () => void;
  onSelect: (id: string) => void;
  /** zero the flagged words in this clip */
  onBleep: (clipId: string, spans: { start: number; end: number }[]) => void;
  onTrim: (clipId: string, start: number, end: number) => void;
  /** bleep every flagged word across all clips in one go */
  onBleepAll: (spans: { start: number; end: number }[]) => void;
  onOpenSettings: () => void;
  notify: (msg: string) => void;
};

function SeverityDot({ s }: { s: "high" | "medium" | "low" }) {
  const c = s === "high" ? "bg-[#ff6a4d]" : s === "medium" ? "bg-[#ffd166]" : "bg-white/35";
  return <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${c}`} />;
}

export function PolicyPanel({
  clips,
  settings,
  selected,
  verdict,
  linkScan,
  onScanLink,
  onClose,
  onSelect,
  onBleep,
  onTrim,
  onBleepAll,
  onOpenSettings,
  notify,
}: PolicyPanelProps) {
  const [filter, setFilter] = useState<"all" | PolicyRisk>("all");
  const [link, setLink] = useState("");
  const [scanning, setScanning] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<"check" | "kit">("check");

  const report = verdict.report;

  const usedPolicies: GuidelineId[] = useMemo(
    () => policiesFor([...report.clips.flatMap((c) => c.findings), ...report.global]),
    [report],
  );

  const total = report.clips.reduce((n, c) => n + c.findings.length, 0) + report.global.length;
  const level = LEVEL[report.overall.level];

  const visible = report.clips
    .map((c) => ({ ...c, findings: c.findings.filter((f) => filter === "all" || POLICY_RULES[f.rule].risk === filter) }))
    .filter((c) => c.findings.length);

  const kit = selected ? buildPostKit(selected, report.clips.find((c) => c.clip.id === selected.id)?.findings || []) : null;

  const copy = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => notify(`${label} copied`),
      () => notify("Couldn't access the clipboard"),
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <button className="flex-1 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <div className="flex h-full w-full max-w-[520px] flex-col border-l border-white/10 bg-[#0b0c11] text-white shadow-2xl">
        {/* header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/8 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-[#fe2c55]/15 text-[#ff5d80]">
              <ShieldAlert size={16} />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold">TikTok community guidelines</div>
              <div className="text-[10.5px] text-white/40">
                {verdict.blocked.size > 0
                  ? `${verdict.blocked.size} clip${verdict.blocked.size === 1 ? "" : "s"} blocked from rendering`
                  : `${total} thing${total === 1 ? "" : "s"} to look at across ${report.overall.total} clip${
                      report.overall.total === 1 ? "" : "s"
                    }`}{" "}
                · local rules, not a guarantee
              </div>
            </div>
          </div>
          <button onClick={onClose} className="btn btn-icon text-white/50 hover:bg-white/10">
            <X size={16} />
          </button>
        </div>

        {/* summary */}
        <div className="border-b border-white/8 px-4 py-3">
          <div className={`flex items-center gap-3 rounded-xl border ${level.ring} ${level.bg} px-3 py-2.5`}>
            <span className={`flex h-7 w-7 items-center justify-center rounded-full bg-black/30 ${level.fg}`}>
              {report.overall.level === "clear" ? <ShieldCheck size={15} /> : <AlertTriangle size={15} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className={`text-[12.5px] font-semibold ${level.fg}`}>{level.text}</div>
              <div className="text-[10.5px] text-white/45">
                {report.overall.safe} clear · {report.overall.review} to review · {report.overall.high} high risk
              </div>
            </div>
            <a
              href={GUIDELINES}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[10px] text-white/60 hover:bg-white/10"
            >
              Rules <ExternalLink size={9} />
            </a>
          </div>

          {verdict.blocked.size > 0 && (
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-[#ff6a4d]/40 bg-[#ff6a4d]/10 px-3 py-2">
              <ShieldAlert size={13} className="mt-0.5 shrink-0 text-[#ff8b74]" />
              <div className="min-w-0 text-[10.5px] leading-snug text-[#ffb9ab]">
                <span className="font-semibold">Clipping is blocked for {verdict.blocked.size} clip(s).</span>{" "}
                Rendering is disabled until the flagged words are bleeped or the sentence is cut — TikTok removes this
                content, so the export would only waste your time.
              </div>
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap gap-1">
            {(["all", "community", "copyright", "ad", "quality"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                  filter === f ? "bg-white text-[#0b0c11]" : "bg-white/8 text-white/55 hover:bg-white/14"
                }`}
              >
                {f === "all" ? "Everything" : RISK_LABEL[f]}
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex gap-1">
            {(
              [
                ["check", "Checklist", Flag],
                ["kit", "Post kit", Sparkles],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-semibold ${
                  tab === id ? "bg-white/12 text-white" : "text-white/45 hover:bg-white/8"
                }`}
              >
                <Icon size={12} /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 dark-scroll">
          {tab === "kit" ? (
            <div className="space-y-3">
              {!selected || !kit ? (
                <div className="rounded-xl border border-white/8 bg-white/[0.03] p-4 text-[12px] text-white/45">
                  Select a clip to generate a post kit.
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Caption</span>
                      <button onClick={() => copy(kit.caption, "Caption")} className="flex items-center gap-1 text-[10px] text-white/50 hover:text-white">
                        <Copy size={10} /> Copy
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-white/85">{kit.caption}</pre>
                  </div>
                  <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Hashtags</span>
                      <button onClick={() => copy(kit.hashtags.join(" "), "Hashtags")} className="flex items-center gap-1 text-[10px] text-white/50 hover:text-white">
                        <Copy size={10} /> Copy
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {kit.hashtags.map((h) => (
                        <span key={h} className="rounded-full bg-white/8 px-2 py-0.5 text-[10.5px] text-white/70">{h}</span>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/40">Before you publish</div>
                    <ul className="space-y-1.5 text-[11.5px] text-white/70">
                      <li className="flex gap-1.5"><Check size={12} className="mt-0.5 shrink-0 text-[#3ee6b0]" />Post at 1080×1920, H.264 + AAC (what this app exports).</li>
                      <li className="flex gap-1.5"><Check size={12} className="mt-0.5 shrink-0 text-[#3ee6b0]" />Keep text inside the safe zone so the caption block doesn't cover it.</li>
                      <li className="flex gap-1.5"><Check size={12} className="mt-0.5 shrink-0 text-[#3ee6b0]" />Cover/title in the first frame — it is the only thing in the feed.</li>
                      <li className="flex gap-1.5">
                        <Check size={12} className="mt-0.5 shrink-0 text-[#3ee6b0]" />
                        {kit.disclosure || "No disclosure needed for this clip."}
                      </li>
                      <li className="flex gap-1.5"><Check size={12} className="mt-0.5 shrink-0 text-[#3ee6b0]" />Only post footage and music you have the rights to use.</li>
                    </ul>
                  </div>
                  <a
                    href={BRANDED}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-[11.5px] text-white/60 hover:bg-white/8"
                  >
                    Branded content policy (sponsored clips) <ExternalLink size={11} />
                  </a>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {/* link scan */}
              <div className="rounded-xl border border-[#4b4ef0]/30 bg-[#4b4ef0]/8 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white/85">
                  <Link2 size={12} className="text-[#a8b0ff]" /> Scan a link
                </div>
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && link.trim()) {
                        setScanning(true);
                        onScanLink(link.trim()).finally(() => setScanning(false));
                      }
                    }}
                    placeholder="YouTube, TikTok or Vimeo URL"
                    className="min-w-0 flex-1 rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 text-[11px] text-white outline-none placeholder:text-white/25 focus:border-[#a8b0ff]/50"
                  />
                  <button
                    onClick={() => {
                      if (!link.trim()) return;
                      setScanning(true);
                      onScanLink(link.trim()).finally(() => setScanning(false));
                    }}
                    disabled={scanning}
                    className="shrink-0 rounded-lg bg-[#4b4ef0] px-2.5 py-1.5 text-[10.5px] font-semibold text-white hover:bg-[#5f62f5] disabled:opacity-50"
                  >
                    {scanning ? "Scanning…" : "Scan"}
                  </button>
                </div>
                {linkScan && (
                  <div className="mt-2 rounded-lg border border-white/10 bg-black/25 p-2">
                    <div className="flex items-start gap-1.5">
                      <span
                        className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                          linkScan.blocked ? "bg-[#ff6a4d]" : linkScan.level === "review" ? "bg-[#ffd166]" : "bg-[#3ee6b0]"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-semibold text-white/85">
                          {linkScan.title || linkScan.error || "Link checked"}
                        </div>
                        {linkScan.author && <div className="text-[9.5px] text-white/40">{linkScan.author}</div>}
                        {linkScan.findings.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {linkScan.findings.map((f) => (
                              <span key={f.id} className="rounded bg-[#ff6a4d]/15 px-1 py-0.5 text-[9px] text-[#ff9c88]">
                                {POLICY_RULES[f.rule].name}: {f.hits.join(", ")}
                              </span>
                            ))}
                          </div>
                        )}
                        {linkScan.policies.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {linkScan.policies.map((id) => {
                              const p = TIKTOK_POLICIES.find((x) => x.id === id);
                              return p ? (
                                <a
                                  key={id}
                                  href={p.href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rounded bg-white/8 px-1 py-0.5 text-[9px] text-white/55 hover:text-white"
                                >
                                  {p.title} ↗
                                </a>
                              ) : null;
                            })}
                          </div>
                        )}
                        <p className="mt-1 text-[9.5px] leading-snug text-white/40">
                          {linkScan.error || linkScan.note}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {report.global.map((f) => (
                <FindingRow key={f.id} f={f} rule={POLICY_RULES[f.rule]} />
              ))}

              {(() => {
                const fixable = report.clips.flatMap((c) =>
                  c.findings
                    .filter((f) => f.where === "words" && POLICY_RULES[f.rule].severity !== "low" && f.at != null)
                    .flatMap((f) => bleepSpans(c.clip, f)),
                );
                if (!fixable.length) return null;
                const already = fixable.filter((sp) =>
                  settings.bleeps.some((b) => Math.abs(b.start - sp.start) < 0.02),
                ).length;
                return (
                  <div className="mb-1 flex items-center gap-2 rounded-xl border border-[#ffd166]/30 bg-[#ffd166]/8 px-3 py-2">
                    <VolumeX size={13} className="shrink-0 text-[#ffd166]" />
                    <div className="min-w-0 flex-1 text-[10.5px] leading-snug text-white/65">
                      {fixable.length} flagged word{fixable.length === 1 ? "" : "s"} can be bleeped instead of cut
                      {already > 0 && <span className="text-[#ffd166]"> · {already} done</span>}
                    </div>
                    <button
                      onClick={() => {
                        const merge = [...settings.bleeps, ...fixable].sort((a, b) => a.start - b.start);
                        const dedup = merge.filter((b, i) => i === 0 || Math.abs(merge[i - 1].start - b.start) > 0.02);
                        onBleepAll(dedup);
                        notify(`${fixable.length} word${fixable.length === 1 ? "" : "s"} bleeped in the export`);
                      }}
                      className="shrink-0 rounded-md bg-[#ffd166] px-2 py-1 text-[10px] font-bold text-[#241c00] hover:bg-[#ffdd8f]"
                    >
                      Bleep all
                    </button>
                  </div>
                );
              })()}

              {visible.length === 0 && report.global.length === 0 && (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-[#3ee6b0]/30 bg-[#3ee6b0]/8 px-4 py-8 text-center">
                  <CheckCircle2 size={22} className="text-[#3ee6b0]" />
                  <div className="text-[12.5px] font-semibold text-[#8ff5d3]">Nothing flagged for TikTok</div>
                  <div className="max-w-[300px] text-[11px] leading-relaxed text-white/45">
                    No guideline keywords, copyright cues or reach killers found in these {report.overall.total} clips.
                    Keep the receipts: you still need the rights to the footage and the music.
                  </div>
                </div>
              )}

              {visible.map((c) => (
                <div key={c.clip.id} className="overflow-hidden rounded-xl border border-white/8 bg-white/[0.025]">
                  <button
                    onClick={() => {
                      onSelect(c.clip.id);
                      setOpen(open === c.clip.id ? null : c.clip.id);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-white/[0.04]"
                  >
                    <span
                      className={`flex h-6 w-8 shrink-0 items-center justify-center rounded text-[10px] font-bold ${
                        c.level === "high"
                          ? "bg-[#ff6a4d]/20 text-[#ff8b74]"
                          : c.level === "review"
                            ? "bg-[#ffd166]/20 text-[#ffd166]"
                            : "bg-[#3ee6b0]/15 text-[#67f0c4]"
                      }`}
                    >
                      {c.score}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-semibold text-white/90">{c.clip.title}</span>
                        {verdict.blocked.has(c.clip.id) && (
                          <span className="shrink-0 rounded bg-[#ff6a4d] px-1 py-0.5 text-[8px] font-bold uppercase tracking-wide text-white">
                            blocked
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-white/40">
                        {verdict.blocked.has(c.clip.id)
                          ? verdict.reasons[c.clip.id]
                          : `${c.findings.length} finding${c.findings.length === 1 ? "" : "s"} · ${c.clip.words.length} words`}
                      </div>
                    </div>
                    <ChevronDown size={13} className={`shrink-0 text-white/35 transition ${open === c.clip.id ? "rotate-180" : ""}`} />
                  </button>
                  {open === c.clip.id && (
                    <div className="space-y-1.5 border-t border-white/8 px-2.5 py-2">
                      {c.findings.map((f) => (
                        <FindingRow
                          key={f.id}
                          f={f}
                          rule={POLICY_RULES[f.rule]}
                          onBleep={
                            f.where === "words" && f.at != null
                              ? () => {
                                  onBleep(c.clip.id, bleepSpans(c.clip, f));
                                  notify("Bleeped — re-export to hear it");
                                }
                              : undefined
                          }
                          onTrim={
                            f.fix?.kind === "cut" && f.fix.from != null
                              ? () => {
                                  const t = trimSuggestion(c.clip, f.fix!.from!, f.fix!.to ?? c.clip.end);
                                  if (!t) {
                                    notify("That would leave less than 4s — cut it by hand");
                                    return;
                                  }
                                  onTrim(c.clip.id, t.start, t.end);
                                  notify("Sentence cut — export again");
                                }
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}

              <div className="rounded-xl border border-white/8 bg-white/[0.02] p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-white/35">
                    Official policies used
                  </span>
                  <a href={GUIDELINES} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[9.5px] text-white/45 hover:text-white">
                    tiktok.com/community-guidelines <ExternalLink size={9} />
                  </a>
                </div>
                <div className="space-y-1">
                  {TIKTOK_POLICIES.map((p) => {
                    const used = usedPolicies.includes(p.id);
                    return (
                      <a
                        key={p.id}
                        href={p.href}
                        target="_blank"
                        rel="noreferrer"
                        className={`flex items-start gap-1.5 rounded-md px-1.5 py-1 text-[10px] transition hover:bg-white/5 ${
                          used ? "text-white/80" : "text-white/40"
                        }`}
                      >
                        <span className={`mt-1 h-1 w-1 shrink-0 rounded-full ${used ? "bg-[#ffd166]" : "bg-white/20"}`} />
                        <span className="min-w-0 flex-1">
                          <span className="font-semibold">{p.title}</span>
                          <span className="ml-1 rounded bg-white/6 px-1 text-[8.5px] uppercase tracking-wide text-white/40">
                            {p.verdict}
                          </span>
                          <span className="block text-[9.5px] leading-snug text-white/35">{p.summary}</span>
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.02] px-3 py-2 text-[10.5px] text-white/50">
                <Eye size={11} className="shrink-0" />
                <span className="min-w-0 flex-1">Safe-zone guides and captions are editor settings.</span>
                <button
                  onClick={onOpenSettings}
                  className="shrink-0 rounded-md bg-white/10 px-2 py-1 text-[10px] font-semibold text-white/75 hover:bg-white/18"
                >
                  Open editor
                </button>
              </div>

              <div className="rounded-xl border border-white/8 bg-white/[0.02] p-3">
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/35">How this check works</div>
                <p className="text-[10.5px] leading-relaxed text-white/40">
                  ClipForge runs a local rule engine over the transcript, the title and the clip settings: no text leaves
                  your machine. Each finding links to the rule it comes from. TikTok's own classifier reads your video and
                  audio too, so treat a green result as “nothing obvious”, not as pre-approval.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-white/8 px-3 py-2 text-[10px] text-white/35">
          <span className="flex items-center gap-1"><Info size={10} /> Applies to the {settings.aspect} export</span>
          <div className="flex items-center gap-1.5">
            <Music2 size={10} /> music rights not verified
          </div>
        </div>
      </div>
    </div>
  );
}

/** every word span in the clip that this finding matched */
function bleepSpans(clip: Clip, f: Finding) {
  const hits = f.hits.map((h) => h.toLowerCase());
  const spans = clip.words
    .filter((w) => {
      const t = w.text.toLowerCase().replace(/[^a-z0-9']/g, "");
      return hits.some((h) => {
        const n = h.replace(/[^a-z0-9']/g, "");
        return n.length > 1 && (t === n || (n.includes(" ") && clip.text.toLowerCase().includes(n)));
      });
    })
    .map((w) => ({ start: w.start, end: w.end + 0.02 }));
  if (spans.length) return spans;
  if (f.at != null) {
    const w = clip.words.find((x) => Math.abs(x.start - (f.at as number)) < 0.05);
    if (w) return [{ start: w.start, end: w.end + 0.02 }];
  }
  return [];
}

function FindingRow({
  f,
  rule,
  onBleep,
  onTrim,
}: {
  f: Finding;
  rule: (typeof POLICY_RULES)[keyof typeof POLICY_RULES];
  onBleep?: () => void;
  onTrim?: () => void;
}) {
  return (
    <div className="rounded-lg border border-white/8 bg-black/25 p-2.5">
      <div className="flex items-start gap-2">
        <SeverityDot s={rule.severity} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-semibold text-white/90">{rule.name}</span>
            <span className="rounded bg-white/8 px-1 py-0.5 text-[8.5px] font-semibold uppercase tracking-wide text-white/45">
              {RISK_LABEL[rule.risk]}
            </span>
            {f.hits.length > 0 && (
              <span className="flex flex-wrap gap-1">
                {f.hits.map((h) => (
                  <span key={h} className="rounded bg-[#ff6a4d]/15 px-1 py-0.5 text-[9px] font-medium text-[#ff9c88]">{h}</span>
                ))}
              </span>
            )}
          </div>
          <p className="mt-1 text-[10.5px] leading-relaxed text-white/50">{rule.blurb}</p>
          <p className="mt-1 text-[10.5px] leading-relaxed text-white/65">{f.detail}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[9px] text-white/25">{rule.ref}</span>
            {onBleep && (
              <button
                onClick={onBleep}
                className="flex items-center gap-1 rounded-md bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-white/75 hover:bg-white/18"
              >
                <VolumeX size={9} /> Bleep
              </button>
            )}
            {onTrim && (
              <button
                onClick={onTrim}
                className="flex items-center gap-1 rounded-md bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-white/75 hover:bg-white/18"
              >
                <Scissors size={9} /> Cut before
              </button>
            )}
            {f.where === "title" && (
              <span className="flex items-center gap-1 rounded-md bg-white/6 px-1.5 py-0.5 text-[9.5px] text-white/50">
                <Eye size={9} /> edit the title in Clip → Post title
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
