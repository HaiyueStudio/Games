export const GLASS_FUSION_SECONDS = 1.8;
export type GlassFusionPhase = 'fragmented' | 'fusing' | 'whole';

/** One bounded animation on the game clock; no timers or resources survive a restart. */
export class GlassFusion {
  phase: GlassFusionPhase = 'fragmented';
  progress = 0;
  starts = 0;
  reset(completed: boolean): void { this.phase = completed ? 'whole' : 'fragmented'; this.progress = completed ? 1 : 0; this.starts = 0; }
  update(completed: boolean, groups: number, deltaSeconds: number, playing: boolean): void {
    if (this.phase === 'whole' && groups === 1) return;
    if (!completed) { this.phase = 'fragmented'; this.progress = 0; return; }
    if (this.phase === 'fragmented') { this.phase = 'fusing'; this.starts++; }
    if (!playing) return;
    this.progress = Math.min(1, this.progress + Math.max(0, Math.min(.05, Number.isFinite(deltaSeconds) ? deltaSeconds : 0)) / GLASS_FUSION_SECONDS);
    if (this.progress >= 1 - 1e-9) { this.progress = 1; this.phase = 'whole'; }
  }
  snapshot() { return { phase: this.phase, progress: this.progress, starts: this.starts }; }
}
