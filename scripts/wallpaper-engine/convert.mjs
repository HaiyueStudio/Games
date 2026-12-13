import { ANIMATION_FORMAT, ANIMATION_VERSION, encodeAnimationBinary, HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID } from '@haiyue/animation-spec';
import { createHash } from 'node:crypto';
import { readPkg, readTex, decodeText, encodePng, readMp3Duration } from './formats.mjs';
import { addCloudMotion } from './cloud-motion.mjs';
import { particleDiagnostics, assertConversionFidelity } from './diagnostics.mjs';

const vector = (v, fallback = [0, 0, 0]) => typeof v === 'string' ? v.trim().split(/\s+/).map(Number) : fallback;
const finite = (v, fallback) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const integrity = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('base64');
const clamp = v => Math.max(0, Math.min(1, v));
const curve = keys => [...keys].sort((a, b) => a[0] - b[0]).filter((key, i, all) => !i || key[0] !== all[i - 1][0]).flat();

/** Recognized source data lowers to public HYA capabilities; source scripts and shaders are never executed. */
export function convertWallpaper(pkgBytes, project, readAsset, options = {}) {
  const pkg = readPkg(pkgBytes), read = path => pkg.files.get(path) ?? readAsset(path), json = path => JSON.parse(decodeText(read(path)));
  const scene = json(project.file), width = scene.general?.orthogonalprojection?.width, height = scene.general?.orthogonalprojection?.height;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192)) throw new Error('A bounded 2D orthographic scene is required');
  const resources = [], nodes = [], textureCache = new Map(), converted = [], omitted = [], required = new Set();
  const effects = { version: 1, content: [], composition: [] };
  let duration = 60;
  const texture = (name, linear = false) => {
    const key = name + ':' + linear;
    if (textureCache.has(key)) return textureCache.get(key);
    const path = `materials/${name}.tex`, decoded = readTex(read(path));
    let metadata;
    try { metadata = json(path + '-json'); } catch { /* Optional authoring metadata. */ }
    const bytes = decoded.bytes ?? encodePng(decoded.width, decoded.height, decoded.rgba), id = 'image-' + resources.length;
    resources.push({ id, type: 'image', uri: `data:${decoded.mime};base64,${bytes.toString('base64')}`, width: decoded.width, height: decoded.height, mimeType: decoded.mime, integrity: integrity(bytes), ...(linear ? { colorSpace: 'linear' } : {}) });
    const result = { id, width: decoded.width, height: decoded.height, sha256: hash(bytes), sequence: metadata?.spritesheetsequences?.[0] };
    textureCache.set(key, result); return result;
  };
  const emit = (object, path, suffix = '', depth = 0) => {
    if (depth > 4) throw new Error('Particle child nesting exceeds conversion budget');
    const preset = json(path), material = json(preset.material), map = texture(material.passes[0].textures[0]);
    omitted.push(...particleDiagnostics(preset, path, object.id));
    const initial = name => preset.initializer?.find(v => v.name === name) ?? {};
    const operators = name => preset.operator?.filter(v => v.name === name) ?? [], op = name => operators(name)[0] ?? {};
    const emitter = preset.emitter?.[0] ?? {}, override = object.instanceoverride ?? {};
    const origin = vector(object.origin), offset = vector(emitter.origin), scale = vector(object.scale, [1, 1, 1]);
    const life = initial('lifetimerandom'), size = initial('sizerandom'), velocity = initial('velocityrandom'), turbulence = initial('turbulentvelocityrandom');
    const low = vector(velocity.min), high = vector(velocity.max), velocities = [low, high].map(v => Math.hypot(v[0], v[1]) * finite(override.speed, 1)).sort((a, b) => a - b);
    const direction = low.map((n, i) => (n + high[i]) / 2), angle = Math.atan2(-direction[1], direction[0]);
    const alpha = finite(override.alpha, 1), tint = vector(override.colorn, [1, 1, 1]), rate = Math.min(512, finite(emitter.rate, 1) * finite(override.rate, 1));
    const aspect = map.sequence ? map.sequence.width / map.sequence.height : map.width / map.height;
    const sizes = [finite(size.min, 8), finite(size.max, 12)].map(n => n * finite(override.size, 1) / aspect);
    const maxParticles = Math.max(1, Math.min(512, Math.ceil(finite(preset.maxcount, 32) * finite(override.count, 1))));
    const directions = vector(emitter.directions, [1, 1, 0]), radius = finite(emitter.distancemax, 0), movement = op('movement'), gravity = vector(movement.gravity);
    const id = 'particle-' + object.id + suffix, seed = (Number(object.id) * 2654435761 + suffix.length) >>> 0;
    const dynamics = { version: 1, prewarm: Math.min(20, finite(preset.starttime, 0)), drag: finite(movement.drag, 0) };
    for (const [source, target, defaultMin, defaultMax] of [['rotationrandom', 'rotation', 0, Math.PI * 2], ['angularvelocityrandom', 'angularVelocity', -.5, .5]]) {
      const v = initial(source);
      if (Object.keys(v).length) dynamics[target] = [vector(v.min, [0, 0, defaultMin])[2], vector(v.max, [0, 0, defaultMax])[2]].map(n => -n).sort((a, b) => a - b);
    }
    const color = initial('colorrandom'), min = vector(color.min, [255, 255, 255]), max = vector(color.max, [255, 255, 255]), a = initial('alpharandom');
    dynamics.colorMin = min.map((n, i) => clamp(Math.min(n, max[i]) / 255)).concat(clamp(finite(a.min, 1)));
    dynamics.colorMax = max.map((n, i) => clamp(Math.max(n, min[i]) / 255)).concat(clamp(finite(a.max, 1)));
    const fade = op('alphafade');
    if (Object.keys(fade).length) {
      const fadeIn = clamp(finite(fade.fadeintime, .5)), fadeOut = clamp(finite(fade.fadeouttime, .5));
      const alphaKeys = [[0, fadeIn > 0 ? 0 : 1], [1, fadeOut < 1 ? 0 : 1]];
      if (fadeIn > 0 && fadeIn < 1) alphaKeys.push([fadeIn, 1]); if (fadeOut > 0 && fadeOut < 1) alphaKeys.push([fadeOut, 1]);
      dynamics.opacityOverLife = curve(alphaKeys);
    }
    const colors = op('colorchange');
    if (colors.startvalue !== undefined || colors.endvalue !== undefined) {
      const start = vector(colors.startvalue, [1, 1, 1]), end = vector(colors.endvalue, start), from = clamp(finite(colors.starttime, 0)), to = clamp(finite(colors.endtime, 1));
      const keys = [[0, ...start, 1], [1, ...end, 1]];
      if (from > 0 && from < 1) keys.push([from, ...start, 1]); if (to > 0 && to < 1) keys.push([to, ...end, 1]);
      dynamics.colorOverLife = curve(keys);
    }
    const changes = operators('sizechange');
    if (changes.length) {
      const keys = new Map([[0, finite(changes[0].startvalue, 1)], [1, finite(changes.at(-1).endvalue, 1)]]);
      let previous = finite(changes[0].startvalue, 1);
      for (const change of changes) { keys.set(clamp(finite(change.starttime, 0)), finite(change.startvalue, previous)); previous = finite(change.endvalue, previous); keys.set(clamp(finite(change.endtime, 1)), previous); }
      dynamics.sizeOverLife = curve(keys);
    }
    if (Object.keys(turbulence).length) {
      dynamics.initialDirectionNoise = { amplitude: -finite(turbulence.scale, .2) * Math.PI, frequency: finite(turbulence.timescale, .2), phase: [finite(turbulence.phasemin, 0), finite(turbulence.phasemax, 1)], seed };
    }
    const sequence = map.sequence;
    if (sequence) {
      if (finite(preset.sequencemultiplier, 1) !== 1) omitted.push({ object: object.id, feature: 'sequence multiplier', reason: 'Non-default sequence scaling requires an explicit animation rate mapping' });
      dynamics.flipbook = { columns: Math.floor(map.width / sequence.width), rows: Math.floor(map.height / sequence.height), frames: sequence.frames, fps: 0, mode: preset.animationmode === 'randomframe' ? 'random-frame' : 'lifetime', randomStart: preset.animationmode === 'randomframe', blend: preset.animationmode !== 'randomframe' };
      dynamics.aspectRatio = sequence.width / sequence.height;
    } else dynamics.aspectRatio = map.width / map.height;
    const trail = preset.renderer?.[0]?.name === 'spritetrail' ? preset.renderer[0] : undefined;
    if (trail) dynamics.trail = { seconds: finite(trail.length, .005), maxLength: finite(trail.maxlength, 100), axis: 'y' };
    if (directions[2] && radius) dynamics.depth = { range: [-radius * directions[2], radius * directions[2]], distance: height / (2 * Math.tan(finite(scene.general.fov, 50) * Math.PI / 360)) };
    required.add(HYA_PARTICLE_DYNAMICS_EXTENSION_ID);
    nodes.push({ id, name: object.name + suffix, transform: { position: [origin[0] + offset[0], height - origin[1] - offset[1]], scale: [scale[0], scale[1]], rotation: -vector(object.angles)[2] }, components: [{
      type: 'particle2d', resource: map.id, maxParticles, emissionRate: rate, burst: 0, seed,
      lifetime: [finite(life.min, 1), finite(life.max, 2)], speed: velocities.some(n => n > 0) ? velocities : [finite(turbulence.speedmin, 0), finite(turbulence.speedmax, 30)].map(v => v * finite(override.speed, 1)),
      angle: velocities.some(n => n > 0) ? [angle, angle] : (() => { const forward = vector(turbulence.forward, [0, 1, 0]), heading = Math.atan2(-forward[1], forward[0]) - finite(turbulence.offset, 0); return [heading, heading]; })(), gravity: [gravity[0], -gravity[1]],
      startSize: sizes, endSize: sizes, startColor: tint.concat(alpha), endColor: tint.concat(alpha),
      shape: radius ? 'box' : 'point', shapeSize: [radius * 2 * directions[0], radius * 2 * directions[1]], blendMode: material.passes[0].blending === 'additive' ? 'additive' : 'normal', radial: false, duration: 60, loop: true, dynamics,
    }] });
    converted.push({ id, source: path, kind: 'particle2d', maxParticles, features: Object.keys(dynamics).filter(key => key !== 'version') });
    for (const child of preset.children ?? []) emit(object, child.name, '-child-' + child.id, depth + 1);
  };
  for (const object of scene.objects ?? []) {
    if (object.visible === false) continue;
    if (object.image && !object.config?.passthrough) {
      const model = json(object.image), material = json(model.material), map = texture(material.passes[0].textures[0]);
      const origin = vector(object.origin), size = vector(object.size, [width, height]), scale = vector(object.scale, [1, 1, 1]);
      nodes.push({ id: 'image-' + object.id, name: 'Original artwork', transform: { position: [origin[0], height - origin[1]], scale: [scale[0], scale[1]], opacity: finite(object.alpha, 1) }, components: [{ type: 'sprite2d', resource: map.id, size: [size[0], size[1]] }] });
      converted.push({ id: object.id, source: object.image, kind: 'original-image', sha256: map.sha256 });
    }
    if (object.particle) emit(object, object.particle);
    for (const effect of object.effects ?? []) if (effect.visible !== false) {
      const settings = Object.assign({}, ...(effect.passes ?? []).map(pass => pass.constantshadervalues));
      if (effect.file === 'effects/localcontrast/effect.json') effects.content.push({ kind: 'local-contrast', strength: finite(settings.strength, .5), radius: 6, sigma: 2.333 });
      else if (effect.file === 'effects/waterripple/effect.json' && effect.passes?.[0]?.textures?.[1] && effect.passes[0].textures[2] && !effect.passes[0].combos?.SPECULAR) {
        const textures = effect.passes[0].textures, scale = finite(settings.scale, 1), ratio = finite(settings.ratio, 1), speed = finite(settings.animationspeed, .15) ** 2, scroll = finite(settings.scrollspeed, 0) ** 2;
        effects.content.push({ kind: 'displacement', normal: texture(textures[2], true).id, mask: texture(textures[1], true).id, strength: finite(settings.ripplestrength, .05) ** 2, normalScale: [scale * width / height, scale * ratio], secondaryScale: 1.333, flow1: [speed, speed - scroll], flow2: [-speed, -speed - scroll] });
      } else { omitted.push({ object: object.id, feature: effect.file, reason: 'Unrecognized effect configuration' }); continue; }
      converted.push({ object: object.id, kind: 'image-effect', source: effect.file });
    }
    if (object.sound) {
      const names = Array.isArray(object.sound) ? object.sound : [object.sound];
      if (names.length !== 1 || object.playbackmode !== 'loop') { omitted.push({ object: object.id, feature: 'background music', reason: 'Only a single looping source track is mapped' }); continue; }
      const bytes = read(names[0]), id = 'audio-' + object.id;
      duration = readMp3Duration(bytes);
      resources.push({ id, type: 'audio', uri: 'data:audio/mpeg;base64,' + bytes.toString('base64'), mimeType: 'audio/mpeg', integrity: integrity(bytes) });
      nodes.push({ id: 'sound-' + object.id, components: [{ type: 'audio', resource: id, volume: clamp(finite(object.volume, 1)), loop: true, playbackProfile: 'stream' }] });
      converted.push({ object: object.id, kind: 'audio-stream', source: names[0], sha256: hash(bytes), duration });
    }
  }
  if (!converted.some(entry => entry.kind === 'original-image')) throw new Error('No convertible source image');
  if (scene.general.bloom) { effects.composition.push({ kind: 'bloom', strength: finite(scene.general.bloomstrength, 1), threshold: finite(scene.general.bloomthreshold, .5), radius: 6, sigma: 2.333, downsample: 8, saturation: 1, response: 'multiply' }); converted.push({ kind: 'image-effect', source: 'scene bloom' }); }
  if (effects.content.length || effects.composition.length) required.add(HYA_IMAGE_EFFECTS_EXTENSION_ID);
  const differences = [
    { feature: 'particle distribution and turbulence', detail: 'Birth direction uses coherent noise sampled once, not a continuous force. HYA seeded value noise and box/depth emission remain approximations of the source noise and spherical sampling.' },
    { feature: 'omitted source defaults', detail: 'An existing alpha-fade operator defaults omitted fade-in/fade-out to 0.5; no fade is inserted when the operator is absent. Cloud and ember fade defaults are explicit in HYA.' },
    { feature: 'postprocess color and blur', detail: 'Encoded source colors are preserved. Local contrast uses quarter-resolution Gaussian blur; bloom uses eighth-resolution, four-tap extraction and multiplicative brightness with saturation. Downsample placement and device filtering may still differ.' },
  ];
  const document = { format: ANIMATION_FORMAT, version: ANIMATION_VERSION, name: project.title, canvas: { width, height, coordinateSystem: 'screen-y-down' }, duration, frameRate: 30, endBehavior: 'loop', resources, nodes, extensionsUsed: [...required], extensionsRequired: [...required], ...(required.has(HYA_IMAGE_EFFECTS_EXTENSION_ID) ? { extensions: { [HYA_IMAGE_EFFECTS_EXTENSION_ID]: effects } } : {}) };
  if (options.motionProfile) differences.push(addCloudMotion(document, options.motionProfile, options.decodeImage));
  assertConversionFidelity(omitted, options.strict);
  const bytes = new Uint8Array(encodeAnimationBinary(document, { maxInputBytes: 24 * 1024 * 1024, maxMetadataBytes: 24 * 1024 * 1024 }));
  return { document, bytes, report: { schema: 2, conversionRevision: options.motionProfile ? 4 : 3, title: project.title, workshopId: project.workshopid, fidelity: omitted.length ? 'partial-reconstruction' : options.motionProfile ? 'authored-motion-reconstruction' : 'approximate-native-reconstruction', packageVersion: pkg.version, packageSha256: hash(pkgBytes), outputSha256: hash(bytes), outputBytes: bytes.length, canvas: document.canvas, requiredCapabilities: [...required], converted, omitted, differences } };
}
