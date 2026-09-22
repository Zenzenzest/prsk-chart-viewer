import { useEffect, useRef } from "react";

const REF_WIDTH = 1920;
const REF_HEIGHT = 1080;

// Combo readout: gradient-filled text (pink -> purple -> blue), a "COMBO" label
// above a big number, a black drop shadow, and a short pop animation.
const GRADIENT = "linear-gradient(180deg, #ffeafe, #dac7fd 50%, #c8e8fa)";

const gradientTextStyle: React.CSSProperties = {
  backgroundImage: GRADIENT,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
  fontFamily: "sans-serif",
  filter: "drop-shadow(0 4px 5px rgba(0,0,0,0.8))",
};

export default function ChartCombo({ combo }: { combo: number }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = rootRef.current;
    const layer = layerRef.current;
    if (!el || !layer) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const scale = Math.min(rect.width / REF_WIDTH, rect.height / REF_HEIGHT);
      const ox = (rect.width - REF_WIDTH * scale) / 2;
      const oy = (rect.height - REF_HEIGHT * scale) / 2;
      layer.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 overflow-hidden pointer-events-none select-none z-20"
    >
      <style>{`
        @keyframes comboPopOld { 0% { transform: translate(-50%, -50%) scale(0.8); } 100% { transform: translate(-50%, -50%) scale(1); } }
      `}</style>
      <div
        ref={layerRef}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: REF_WIDTH,
          height: REF_HEIGHT,
          transformOrigin: "top left",
          visibility: combo > 0 ? "visible" : "hidden",
        }}
      >
        <div style={{ position: "absolute", left: 1632, top: 432 }}>
          <div
            style={{
              ...gradientTextStyle,
              position: "absolute",
              left: 0,
              top: -58,
              transform: "translate(-50%, -50%)",
              fontWeight: 800,
              fontSize: 33,
              letterSpacing: 2,
              whiteSpace: "nowrap",
            }}
          >
            COMBO
          </div>
          <div
            key={combo}
            style={{
              ...gradientTextStyle,
              position: "absolute",
              left: 0,
              top: 33,
              transform: "translate(-50%, -50%)",
              fontWeight: 900,
              fontSize: 150,
              lineHeight: 1,
              fontVariantNumeric: "tabular-nums",
              animation: "comboPopOld 150ms ease-out",
            }}
          >
            {combo}
          </div>
        </div>
      </div>
    </div>
  );
}
