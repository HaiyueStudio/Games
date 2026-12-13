/** Private Workshop corpus checks are opt-in; ordinary fixture checks stay self-contained. */
export const WORKSHOP_CASES = Object.freeze(['jigsaw-hya-motion', 'jigsaw-hya-clouds']);

export function verificationSelection(environment) {
  const requested = environment.GAMEPAD_CASE?.split(',').map(value => value.trim()).filter(Boolean);
  const cases = requested?.length ? new Set(requested) : null;
  const sample = environment.JIGSAW_HYA_SAMPLE?.trim() || null;
  const explicitPrivate = WORKSHOP_CASES.filter(name => cases?.has(name));
  if (explicitPrivate.length && !sample) throw new Error(`${explicitPrivate.join(', ')} requires JIGSAW_HYA_SAMPLE pointing to the local Workshop HYA material. Public fixtures can run without this private corpus.`);
  return { cases, sample, usesWorkshop: Boolean(sample && (!cases || cases.has('jigsaw-hya') || explicitPrivate.length)) };
}

export function includesVerificationCase(selection, name) {
  if (selection.cases && !selection.cases.has(name)) return false;
  return !WORKSHOP_CASES.includes(name) || Boolean(selection.sample);
}
