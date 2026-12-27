import type { DotItemDotProps } from 'recharts';

export function isolatedDot<T>(points: T[], key: keyof T, color: string) {
  // Recharts otherwise mounts a marker component for every trading day.
  if (!points.some((point, i) => point[key] != null && points[i - 1]?.[key] == null && points[i + 1]?.[key] == null)) return false;
  return ({index, cx, cy}: DotItemDotProps) => {
    if (points[index]?.[key] == null || typeof cx !== 'number' || typeof cy !== 'number') return null;
    if (points[index - 1]?.[key] != null || points[index + 1]?.[key] != null) return null;
    return <circle cx={cx} cy={cy} r={3} fill={color} />;
  };
}

export const valuationKeys = ['valued', 'valuedAlternate'] as const;
export const returnKeys = ['valuedReturn', 'valuedReturnAlternate'] as const;

export function hasLine<T>(points: T[], key: keyof T) {
  return points.some((point, index) => point[key] != null && points[index - 1]?.[key] != null);
}
