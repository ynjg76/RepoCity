import { MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three';

/** Every surface of the model is matte, like unvarnished wood. */
export function matte(
  color: string,
  options: MeshStandardMaterialParameters = {},
): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, ...options });
}
