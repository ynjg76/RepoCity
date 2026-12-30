/** The colors of the model, which styles.css holds as CSS variables like `--plate-side`. */
const NAMES = [
  'bg',
  'plate',
  'plate-side',
  'tier-1',
  'tier-2',
  'tier-3',
  'tier-4',
  'tier-5',
  'edge',
  'wall',
  'tree',
  'trunk',
  'sky-light',
  'ground-light',
  'sun-light',
] as const;

export type Palette = Readonly<Record<(typeof NAMES)[number], string>>;

export function readPalette(element: Element): Palette {
  const style = getComputedStyle(element);
  const colors = NAMES.map((name) => [name, style.getPropertyValue(`--${name}`).trim()] as const);
  return Object.fromEntries(colors) as Palette;
}
