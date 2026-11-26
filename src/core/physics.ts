import RAPIER from '@dimforge/rapier3d-compat';
export { RAPIER };
export async function createPhysics() {
  await RAPIER.init();
  return new RAPIER.World({ x: 0, y: -9.81, z: 0 });
}
