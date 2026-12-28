// Legacy manifests can contain arbitrary CSS colors. Only render colors whose contrast we can measure.
export function accentHex(value?: string) {
  const hex = value?.trim().replace(/^#/, '');
  if (!hex || !/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return undefined;
  return '#' + (hex.length === 3 ? hex.replace(/./g, c => c + c) : hex);
}
