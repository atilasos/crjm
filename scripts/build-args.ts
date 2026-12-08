const toCamelCase = (str: string): string => str.replace(/-([a-z])/g, g => g.charAt(1).toUpperCase());

const parseValue = (v: string): unknown => {
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  if (/^\d*\.\d+$/.test(v)) return parseFloat(v);
  return v.includes(',') ? v.split(',').map(s => s.trim()) : v;
};

export function parseBuildArgs(args: readonly string[]): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg || !arg.startsWith('--')) continue;
    if (arg.startsWith('--no-')) { config[toCamelCase(arg.slice(5))] = false; continue; }
    if (!arg.includes('=') && (i === args.length - 1 || args[i + 1]?.startsWith('--'))) {
      config[toCamelCase(arg.slice(2))] = true; continue;
    }
    const [rawKey = '', value = ''] = arg.includes('=') ? arg.slice(2).split('=', 2) : [arg.slice(2), args[++i] ?? ''];
    const key = toCamelCase(rawKey);
    if (key.includes('.')) {
      const [parentKey = '', childKey = ''] = key.split('.');
      const parent = config[parentKey] || {};
      if (typeof parent !== 'object' || parent === null) throw new TypeError(`Build option ${parentKey} cannot hold nested options`);
      config[parentKey] = parent;
      Object.defineProperty(parent, childKey, { value: parseValue(value), writable: true, enumerable: true, configurable: true });
    } else config[key] = parseValue(value);
  }
  return config;
}
