import type { CameraBasis } from '../shared/orbitBasis';
import { createParticleRenderer } from '../shared/createParticleRenderer';
import { library, viewer, world } from './page';

const renderer =
  viewer.gl && createParticleRenderer(viewer.gl, viewer.canvas, (name) => library.systems.get(name.toLowerCase()));

export const hasGraphics = !!renderer;

export const loadTextures = (sources: Record<string, string | null>): void => renderer?.loadTextures(sources);

export const drawStats = renderer ? renderer.stats : { drawn: 0, fill: 0 };

export const drawSystems = (matrix: Float32Array, basis: CameraBasis, blend: number): void =>
  renderer?.draw(world.systems, matrix, basis, blend);
