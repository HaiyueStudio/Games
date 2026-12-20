import type { ArenaMap, Block, Vec3 } from '../maps/maps';
import type { Fighter } from '../rules/model';
import { grounded, inside, RADIUS, STEP_HEIGHT } from '../rules/spatial';

const RESPONSE = 26;
const MAX_OFFSET = STEP_HEIGHT;

/** Smooth the eye's vertical motion over solid stair treads without changing fighter physics. */
export class StairCamera {
  private previous: { id: number; position: Vec3; stair: boolean; grounded: boolean } | null = null;
  private stairs: Block[] = [];
  private offset = 0;
  private velocity = 0;

  setMap(map: ArenaMap): void {
    this.stairs = map.blocks.filter(block => block.solid && block.kind === 'stair');
    this.reset();
  }

  reset(): void {
    this.previous = null;
    this.offset = 0;
    this.velocity = 0;
  }

  update(map: ArenaMap, player: Pick<Fighter, 'id' | 'alive' | 'pos' | 'vy'>, dt: number): number {
    if (!player.alive || !this.stairs.length) {
      this.reset();
      return 0;
    }

    const { pos } = player;
    const onStair = this.stairs.some(block => inside(pos, block, RADIUS * .6) && Math.abs(pos.y - (block.y + block.h / 2)) < .035);
    const previous = this.previous;
    const rise = previous ? pos.y - previous.position.y : 0;
    this.previous = { id: player.id, position: { ...pos }, stair: onStair, grounded: grounded(map, player) };
    if (!previous || previous.id !== player.id || Math.abs(rise) > 2 * STEP_HEIGHT ||
        Math.hypot(pos.x - previous.position.x, pos.z - previous.position.z) > 1) {
      this.offset = this.velocity = 0;
      return 0;
    }

    // Critically damped return to zero. Apply it before absorbing this frame's new step,
    // so the climb keeps its existing velocity instead of kicking when the feet change height.
    const decay = Math.exp(-RESPONSE * dt);
    const slope = this.velocity + RESPONSE * this.offset;
    this.offset = (this.offset + slope * dt) * decay;
    this.velocity = (this.velocity - RESPONSE * slope * dt) * decay;

    if (rise && previous.grounded && this.previous.grounded && (onStair || previous.stair)) {
      this.offset = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, this.offset - rise));
    }
    if (Math.abs(this.offset) < .0001 && Math.abs(this.velocity) < .001) this.offset = this.velocity = 0;
    return this.offset;
  }
}
