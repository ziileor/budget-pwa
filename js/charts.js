import { safeColor } from './format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function renderDonut(container, slices, total, track) {
  container.replaceChildren();
  const size = 148;
  const thickness = 18;
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const cx = size / 2;
  const cy = size / 2;
  const root = svg('svg', {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    'aria-hidden': 'true',
  });
  root.append(svg('circle', {
    cx,
    cy,
    r: radius,
    fill: 'none',
    stroke: track,
    'stroke-width': thickness,
  }));
  const group = svg('g', { transform: `rotate(-90 ${cx} ${cy})` });
  const gap = slices.length > 1 ? 2.5 : 0;
  let offset = 0;
  for (const slice of slices) {
    const length = total > 0 ? (slice.total / total) * circumference : 0;
    const draw = Math.max(0, length - gap);
    const circle = svg('circle', {
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: safeColor(slice.color, '#6B645C'),
      'stroke-width': thickness,
      'stroke-dasharray': `${draw} ${circumference - draw}`,
      'stroke-dashoffset': -offset,
      'stroke-linecap': 'butt',
    });
    group.append(circle);
    offset += length;
  }
  root.append(group);
  container.append(root);
}

export function renderDaily(container, values, { max, fill, muted, track }) {
  container.replaceChildren();
  const width = 360;
  const height = 148;
  const padX = 2;
  const padBottom = 18;
  const padTop = 8;
  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width: '100%',
    height: height,
    'aria-hidden': 'true',
  });
  const innerWidth = width - padX * 2;
  const innerHeight = height - padBottom - padTop;
  const count = values.length || 1;
  const gap = count > 20 ? 1.2 : 2;
  const barWidth = Math.max(1, (innerWidth - gap * (count - 1)) / count);
  const baseline = padTop + innerHeight;

  values.forEach((value, index) => {
    const barHeight = max > 0 ? (value / max) * innerHeight : 0;
    const x = padX + index * (barWidth + gap);
    const y = baseline - barHeight;
    const rect = svg('rect', {
      x: x.toFixed(2),
      y: (value > 0 ? y : baseline - 1).toFixed(2),
      width: barWidth.toFixed(2),
      height: (value > 0 ? Math.max(barHeight, 2) : 1).toFixed(2),
      rx: 1.4,
      fill: value > 0 ? fill : track,
    });
    const title = svg('title', {});
    title.textContent = `${index + 1}日 ${value}元`;
    rect.append(title);
    root.append(rect);
  });

  const marks = [1, 10, 20, count].filter((day, index, list) => day >= 1 && day <= count && list.indexOf(day) === index);
  for (const day of marks) {
    const x = padX + (day - 1) * (barWidth + gap) + barWidth / 2;
    const text = svg('text', {
      x: x.toFixed(2),
      y: height - 4,
      'text-anchor': 'middle',
      fill: muted,
      'font-size': 10,
    });
    text.textContent = String(day);
    root.append(text);
  }
  container.append(root);
}
