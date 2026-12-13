const supported = {
  emitter: new Set(['sphererandom']),
  initializer: new Set(['lifetimerandom', 'sizerandom', 'velocityrandom', 'turbulentvelocityrandom', 'colorrandom', 'alpharandom', 'rotationrandom', 'angularvelocityrandom']),
  operator: new Set(['movement', 'angularmovement', 'alphafade', 'colorchange', 'sizechange']),
  renderer: new Set(['sprite', 'spritetrail']),
};

/** Describe unsupported source semantics before lowering a particle preset. */
export function particleDiagnostics(preset, source, object) {
  const diagnostics = [];
  const add = (feature, path, reason) => diagnostics.push({ object, source, feature, path, reason });
  for (const [collection, names] of Object.entries(supported)) {
    const seen = new Set();
    for (const [index, item] of (preset[collection] ?? []).entries()) {
      const path = `${source}.${collection}[${index}]`, name = item.name;
      if (!names.has(name)) add(`particle ${collection}: ${String(name)}`, path, 'This particle component is not supported by the converter');
      if ((collection === 'emitter' || collection === 'renderer') && index > 0) add(`multiple particle ${collection}s`, path, 'Only the first component is lowered');
      else if ((collection === 'initializer' || collection === 'operator') && seen.has(name) && name !== 'sizechange') add(`repeated particle ${collection}: ${String(name)}`, path, 'Only the first component with this name is lowered');
      seen.add(name);
      if (collection === 'operator' && name === 'angularmovement') {
        const force = typeof item.force === 'string' ? item.force.trim().split(/\s+/).map(Number) : [0, 0, 0];
        if (force.some(n => n !== 0) || (item.drag ?? 0) !== 0) add('angular acceleration or drag', path, 'Angular velocity is preserved, but angular acceleration and drag are not lowered');
      }
    }
  }
  return diagnostics;
}

export function assertConversionFidelity(omitted, strict) {
  if (!strict || !omitted.length) return;
  const error = new Error('Strict wallpaper conversion would lose source features: ' + omitted.map(item => item.path ?? item.feature).join(', '));
  error.code = 'E_WALLPAPER_CONVERSION_LOSS'; error.diagnostics = omitted;
  throw error;
}
