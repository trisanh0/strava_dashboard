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
          fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          color: isDark ? "#a1a1aa" : "#52525b",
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
    text: isDark ? "#fafafa" : "#09090b",
    muted: isDark ? "#a1a1aa" : "#52525b",
    grid: isDark ? "rgba(255,255,255,0.07)" : "rgba(9,9,11,0.07)",
    axisLine: isDark ? "rgba(255,255,255,0.14)" : "rgba(9,9,11,0.14)",
    tooltipBg: isDark ? "#18181c" : "#ffffff",
    tooltipBorder: isDark ? "rgba(255,255,255,0.16)" : "#c4c4cc",
    tooltipText: isDark ? "#fafafa" : "#09090b",
    surface: isDark ? "#121215" : "#ffffff",
  };
}
