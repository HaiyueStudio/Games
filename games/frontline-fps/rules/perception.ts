import type { Vec3 } from '../maps/maps';
import type { Fighter, Match } from './model';
import { eye, visible } from './spatial';
import { smokeObscuration } from './utilities';

const HORIZONTAL_HALF_FOV = 55 * Math.PI / 180;
const VERTICAL_HALF_FOV = 50 * Math.PI / 180;
const SIGHT_RANGE = 55;

export function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

export function canSeeOpponent(match: Match, observer: Fighter, point: Vec3): boolean {
  const origin = eye(observer);
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  const z = point.z - origin.z;
  const horizontal = Math.hypot(x, z);
  if (Math.hypot(horizontal, y) > SIGHT_RANGE) return false;
  if (horizontal > .001 && Math.abs(angleDiff(Math.atan2(-x, -z), observer.yaw)) > HORIZONTAL_HALF_FOV) return false;
  if (Math.abs(Math.atan2(y, horizontal) - observer.pitch) > VERTICAL_HALF_FOV) return false;
  return visible(match.map, origin, point) && smokeObscuration(match, origin, point) < .55;
}

/** A damage cue carries a direction from the impact, never the attacker's identity or location. */
export function noticeSideHit(victim: Fighter, incoming: Vec3, time: number): void {
  if (victim.controller !== 'ai' || Math.hypot(incoming.x, incoming.z) < .001) return;
  const yaw = Math.atan2(incoming.x, incoming.z);
  if (Math.abs(angleDiff(yaw, victim.yaw)) > HORIZONTAL_HALF_FOV) {
    victim.hitBearing = { yaw, until: time + 1.25 };
    victim.target = -1;
    victim.think = 0;
  }
}

export function turnTowardHit(player: Fighter, time: number, dt: number): number | undefined {
  const bearing = player.hitBearing;
  if (!bearing) return;
  const remaining = angleDiff(bearing.yaw, player.yaw);
  if (time >= bearing.until || Math.abs(remaining) < .06) {
    delete player.hitBearing;
    return;
  }
  const turn = 5 * dt;
  return player.yaw + Math.max(-turn, Math.min(turn, remaining));
}
