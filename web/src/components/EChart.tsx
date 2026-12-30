import { useEffect, useRef } from "react";
import * as echarts from "echarts";

interface EChartProps {
  option: echarts.EChartsOption;
  height?: number | string;
  className?: string;
  isDark?: boolean;
  onPointClick?: (params: echarts.ECElementEvent) => void;
}

export function EChart({
  option,
  height = 300,
  className = "",
  isDark = true,
  onPointClick,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickHandlerRef = useRef(onPointClick);
  clickHandlerRef.current = onPointClick;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: "svg" });
    chartRef.current = chart;

    chart.on("click", (params) => {
      clickHandlerRef.current?.(params);
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(
      {
        backgroundColor: "transparent",
        textStyle: {
          fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          color: isDark ? "#cbd5e1" : "#334155",
        },
        ...option,
      },
      { notMerge: true },
    );
  }, [option, isDark]);

  return (
    <div
      ref={containerRef}
      className={`min-w-0 overflow-hidden ${className}`}
      style={{ width: "100%", height: typeof height === "number" ? `${height}px` : height }}
    />
  );
}

export function chartThemeColors(isDark: boolean) {
  return {
    text: isDark ? "#f1f5f9" : "#0f172a",
    muted: isDark ? "#94a3b8" : "#64748b",
    grid: isDark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.08)",
    axisLine: isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.14)",
    tooltipBg: isDark ? "#171b24" : "#ffffff",
    tooltipBorder: isDark ? "rgba(255,255,255,0.14)" : "#e2e8f0",
    tooltipText: isDark ? "#f1f5f9" : "#0f172a",
    surface: isDark ? "#11141b" : "#ffffff",
  };
}
