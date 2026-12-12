import * as THREE from 'three';
import { applyNavigationWindow } from './camera-navigation.mjs';

// Fixed, level broadside in the exterior's Y-up coordinates. Only resize and
// explicit zoom change the projection. Never fit the silhouette during a drag.
export function orbitCamera(current, controls) {
  const camera = current.isOrthographicCamera ? current : new THREE.OrthographicCamera();
  controls.object = camera;
  controls.target.set(-.117, .1, 0);
  camera.up.set(0, 1, 0);
  camera.position.set(0, 4.3, 12).add(controls.target);
  camera.near = .01;
  camera.far = 100;
  camera.zoom = 1;
  camera.userData = {
    referenceAspect: 1.6,
    presentation: { kind: 'ship-inspection', bounds: { width: 5.35, height: 4.12 } },
  };
  controls.minDistance = 1;
  controls.maxDistance = 50;
  applyNavigationWindow(camera, controls, {scope: 'exterior'}, {inspection: true});
  controls.update();
  camera.updateMatrixWorld(true);
  return camera;
}
