export function Logo({ dark = false, size = 22 }: { dark?: boolean; size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className="relative inline-flex items-center justify-center rounded-[10px]"
        style={{
          width: size + 12,
          height: size + 12,
          background: dark ? "#c9f24d" : "#0e0f13",
        }}
      >
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 6.2 9.4 12 4 17.8" stroke={dark ? "#10120a" : "#c9f24d"} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12.6 6.2 18 12l-5.4 5.8" stroke={dark ? "#10120a" : "#ffffff"} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span
        className="font-display font-extrabold tracking-[-0.04em]"
        style={{ fontSize: size * 0.92, color: dark ? "#fff" : "#0e0f13" }}
      >
        ClipForge
      </span>
    </span>
  );
}

export function Wordmark({ dark = false }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-[3px]">
      <span
        className="font-display font-extrabold tracking-[-0.045em] leading-none"
        style={{ fontSize: "1em", color: dark ? "#fff" : "#0e0f13" }}
      >
        ClipForge
      </span>
      <span
        className="inline-block rounded-full"
        style={{ width: "0.16em", height: "0.16em", background: "#c9f24d", marginBottom: "0.12em" }}
      />
    </span>
  );
}
