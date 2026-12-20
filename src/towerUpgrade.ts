import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type Building } from '../shared/types';
import { plotPosition } from '../shared/world';
import { tierForLevel, tierIndex } from '../shared/progression';
import { buildingForm } from './buildingForm';

type Beam = { a: THREE.Vector3; b: THREE.Vector3; floor: number };

export function createTowerUpgrade(building: Building, density: number, previousLevel = building.level - 1) {
  const burst = new THREE.Group();
  const position = plotPosition(building.x, building.z);
  const form = buildingForm(building, density);
  burst.position.set(position.x, 0, position.z);
  const beams: Beam[] = [];
  const floors = Math.max(1, Math.min(24, Math.ceil(form.height / .9)));
  for (let floor = 0; floor <= floors; floor++) {
    const y = form.baseY + form.height * floor / floors;
    const section = form.sections.find(s => y < s.y + s.h - .001) ?? form.sections[form.sections.length - 1];
    // Section outlines are already in world orientation, just like the building.
    section.outline.forEach((a, index) => {
      const b = section.outline[(index + 1) % section.outline.length];
      beams.push({
        a: new THREE.Vector3(a.x - position.x, y + .025, a.z - position.z),
        b: new THREE.Vector3(b.x - position.x, y + .025, b.z - position.z),
        floor: floor / floors,
      });
    });
  }
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial({ color: '#ffdc89', transparent: true, opacity: .9, depthWrite: false });
  const bands = new THREE.InstancedMesh(geometry, material, beams.length);
  bands.frustumCulled = false;
  burst.add(bands);
  const dummy = new THREE.Object3D();
  const transforms = beams.map(({ a, b }) => {
    dummy.position.copy(a).add(b).multiplyScalar(.5);
    dummy.rotation.set(0, -Math.atan2(b.z - a.z, b.x - a.x), 0);
    dummy.scale.set(a.distanceTo(b) + .025, .045, .045);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  });
  transforms.forEach((matrix, index) => bands.setMatrixAt(index, matrix));
  bands.instanceMatrix.needsUpdate = true;
  const element = document.createElement('div');
  element.style.pointerEvents = 'none';
  element.setAttribute('role', 'status');
  const caption = document.createElement('div');
  caption.className = 'tower-upgrade-label';
  const tier = tierForLevel(building.level);
  caption.textContent = `Level ${building.level}!${tierIndex(previousLevel) !== tierIndex(building.level) ? ` · ${tier.name}` : ''}`;
  element.appendChild(caption);
  const label = new CSS2DObject(element);
  label.position.y = form.topY + 1.8;
  burst.add(label);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  burst.userData = { started: performance.now(), buildingId: building.id, label, bands, beams, transforms, reduced, riseComplete: false };
  updateTowerUpgrade(burst, 0);
  return burst;
}

export function updateTowerUpgrade(burst: THREE.Group, progress: number) {
  const { bands, beams, transforms, reduced } = burst.userData as {
    bands: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
    beams: Beam[]; transforms: THREE.Matrix4[]; reduced: boolean;
  };
  const fade = Math.min(1, Math.max(0, (1 - progress) * 2.5));
  bands.material.opacity = reduced ? .7 : .9 * fade;
  if (reduced || burst.userData.riseComplete) return;
  const rise = Math.min(1, progress / .62);
  if (rise === 1) {
    transforms.forEach((transform, index) => bands.setMatrixAt(index, transform));
    bands.instanceMatrix.needsUpdate = true;
    burst.userData.riseComplete = true;
    return;
  }
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < beams.length; i++) {
    const strength = Math.max(.001, Math.min(1, (rise - beams[i].floor + .09) / .09));
    matrix.copy(transforms[i]);
    // Vary thickness while each floor illuminates.
    matrix.elements[4] *= strength;
    matrix.elements[5] *= strength;
    matrix.elements[6] *= strength;
    matrix.elements[8] *= strength;
    matrix.elements[9] *= strength;
    matrix.elements[10] *= strength;
    bands.setMatrixAt(i, matrix);
  }
  bands.instanceMatrix.needsUpdate = true;
}
