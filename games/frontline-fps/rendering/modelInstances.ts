import type { Entity } from '@haiyue/engine';

/** Own every component/transform in the hierarchy; Mesh3D keeps geometry/material resources shared. */
export function instantiateModel(template:Entity):Entity {
  return template.clone(true,true);
}
