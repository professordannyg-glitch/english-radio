// The station mark: the cyan frequency line on deep navy. Used by the app icons and the manifest.
export const BRAND = { navy: "#050B1A", line: "#22D3EE", dot: "#F5A524" } as const;

function wavePath(): string {
  // One frequency line across the icon: calm at the edges, strongest in the middle.
  const pts: string[] = [];
  for (let x = 0; x <= 100; x += 2) {
    const envelope = Math.sin((Math.PI * x) / 100);
    const y = 50 - Math.sin(x / 4.2) * 18 * envelope;
    pts.push(`${x === 0 ? "M" : "L"}${(14 + x * 0.72).toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

export function BrandIcon({ size, maskable = false }: { size: number; maskable?: boolean }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: BRAND.navy,
        borderRadius: maskable ? 0 : size * 0.22,
      }}
    >
      <svg width={size * (maskable ? 0.7 : 0.9)} height={size * (maskable ? 0.7 : 0.9)} viewBox="0 0 100 100">
        <path d={wavePath()} fill="none" stroke={BRAND.line} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={50} cy={50} r={5} fill={BRAND.dot} />
      </svg>
    </div>
  );
}
