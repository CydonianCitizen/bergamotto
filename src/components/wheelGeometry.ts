export const center = 210;
export const wheelPageSize = 8;
const size = 420;
export const innerRadius = 68;
export const outerRadius = 165;
/** How far the icons are from the center. */
export const iconRadius = 118;
const gap = 4;
const rotation = -90;
/** Corner rounding. Slices are drawn this much smaller, then stroked back to full size. */
export const cornerRadius = 9;
const spacing = 6;

export function svgPoint(clientX: number, clientY: number, element: SVGSVGElement) {
  const bounds = element.getBoundingClientRect();
  return {
    x: bounds.width ? ((clientX - bounds.left) * size) / bounds.width : 0,
    y: bounds.height ? ((clientY - bounds.top) * size) / bounds.height : 0,
  };
}

function point(radius: number, angle: number) {
  const radians = angle * Math.PI / 180;
  return [center + Math.cos(radians) * radius, center + Math.sin(radians) * radius];
}

/** The outline of a slice centered on the top of the wheel. Rotate it into place. */
export function slicePath(count: number) {
  const half = 180 / count;
  const edge = (radius: number) =>
    Math.max(0.1, half - Math.asin((spacing / 2 + cornerRadius) / radius) * 180 / Math.PI);
  const inner = innerRadius + cornerRadius;
  const outer = outerRadius - cornerRadius;
  const innerEdge = edge(inner);
  const outerEdge = edge(outer);
  return [
    'M', ...point(inner, rotation - innerEdge), 'L', ...point(outer, rotation - outerEdge),
    'A', outer, outer, 0, outerEdge > 90 ? 1 : 0, 1, ...point(outer, rotation + outerEdge),
    'L', ...point(inner, rotation + innerEdge),
    'A', inner, inner, 0, innerEdge > 90 ? 1 : 0, 0, ...point(inner, rotation - innerEdge), 'Z',
  ].join(' ');
}

/** Where the icon and the label of a slice go, in wheel units. */
export function sliceLabel(index: number, count: number) {
  const middle = rotation + index * 360 / count;
  const [x, y] = point(iconRadius, middle);
  const labelY = y + 3;
  const labelHeight = 28;
  const bottom = labelY + labelHeight;
  const nearestY = Math.max(labelY, Math.min(bottom, center));

  function clearance(direction: -1 | 1) {
    let width = 0;
    for (let edge = x + direction * 4;
      hitWedge(edge, labelY, count) === index &&
      hitWedge(edge, bottom, count) === index &&
      hitWedge(Math.abs(edge - center) < Math.abs(x - center) ? edge : x, nearestY, count) === index;
      edge += direction) {
      width++;
    }
    return width;
  }

  const left = clearance(-1);
  const right = clearance(1);
  const offset = Math.max(-10, Math.min(10, (right - left) / 2));
  const halfWidth = Math.min(left + offset, right - offset);
  return {
    /** How far the label moved sideways from the middle of its slice to get more room. */
    offset,
    icon: [x + offset, y],
    labelBox: { x: x + offset - halfWidth, y: labelY, width: 2 * halfWidth, height: labelHeight },
  };
}

/** The angle from the center to a point, in degrees clockwise from the top. */
export function angleAt(x: number, y: number) {
  return Math.atan2(y - center, x - center) * 180 / Math.PI - rotation;
}

/** The slice whose sector contains a point, at any distance from the center. */
export function sectorAt(x: number, y: number, count: number) {
  const sweep = 360 / count;
  return Math.floor(((angleAt(x, y) + sweep / 2 + 720) % 360) / sweep);
}

export function hitWedge(x: number, y: number, count: number): number | null {
  const dx = x - center;
  const dy = y - center;
  const radius = Math.hypot(dx, dy);
  if (radius < innerRadius || radius > outerRadius || count === 0) return null;

  const sweep = 360 / count;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI - rotation;
  const shifted = ((angle + sweep / 2 + 360) % 360);
  const localAngle = shifted % sweep;
  return localAngle >= gap / 2 && localAngle <= sweep - gap / 2 ? Math.floor(shifted / sweep) : null;
}
