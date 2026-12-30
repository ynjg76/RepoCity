import {
  FramebufferTexture,
  HalfFloatType,
  ShaderMaterial,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** The average of several pictures of the same view. */
export interface Average {
  resize(width: number, height: number): void;
  /** Counts the picture on the canvas in as number `index`, and puts the average so far there. */
  add(index: number): void;
  dispose(): void;
}

export function createAverage(renderer: WebGLRenderer): Average {
  let picture = new FramebufferTexture(1, 1);
  // Half floats, since rounding dozens of blends to 8 bits would show as bands.
  const average = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const material = new ShaderMaterial({
    uniforms: { picture: { value: null as Texture | null }, opacity: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new FullScreenQuad(material);

  const paint = (texture: Texture, opacity: number, target: WebGLRenderTarget | null) => {
    material.uniforms['picture']!.value = texture;
    material.uniforms['opacity']!.value = opacity;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    quad.render(renderer);
    renderer.autoClear = true;
    renderer.setRenderTarget(null);
  };

  return {
    resize(width, height) {
      picture.dispose();
      picture = new FramebufferTexture(width, height);
      average.setSize(width, height);
    },
    add(index) {
      renderer.copyFramebufferToTexture(picture);
      // Blending the nth picture over the others at 1/n weighs all n the same.
      paint(picture, 1 / (index + 1), average);
      paint(average.texture, 1, null);
    },
    dispose() {
      picture.dispose();
      average.dispose();
      material.dispose();
      quad.dispose();
    },
  };
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D picture;
uniform float opacity;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(picture, vUv).rgb, opacity);
}
`;
