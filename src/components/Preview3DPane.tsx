import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Bandage, Box, Grid3X3, Loader2, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { getBoundsMetrics, localMetersToGeo } from '../core/geoRotation';
import type {
  AppMode,
  DemHealStroke,
  GeoBounds,
  MeshStats,
  PreviewMaterialMode,
  PreviewQuality,
} from '../core/types';

interface Preview3DPaneProps {
  geometry: THREE.BufferGeometry | null;
  stats: MeshStats | null;
  bounds: GeoBounds;
  rotationDeg: number;
  materialMode: PreviewMaterialMode;
  appMode: AppMode;
  maxReliefMm: number;
  shadowboxFrame: boolean;
  previewQuality: PreviewQuality;
  autoDespike: boolean;
  healStrokeCount: number;
  /** Enable Spot Healing Brush & Despike controls on this viewport (true in Detailed Model view & Shop mode) */
  allowTouchup?: boolean;
  /** Optional externally controlled heal mode (used by DetailedModelView sidebar) */
  externalHealMode?: boolean;
  externalBrushRadiusMm?: number;
  onHealModeChange?: (active: boolean) => void;
  loading: boolean;
  statusMessage: string;
  error: string | null;
  visible: boolean;
  onMaterialModeChange: (mode: PreviewMaterialMode) => void;
  onPreviewQualityChange: (quality: PreviewQuality) => void;
  onToggleAutoDespike: () => void;
  onAddHealStroke: (stroke: DemHealStroke) => void;
  onUndoHealStroke: () => void;
  onClearHealStrokes: () => void;
  onRegisterSnapshotCapture: (fn: (() => string | undefined) | null) => void;
}

const MATERIAL_OPTIONS: Array<{ id: PreviewMaterialMode; label: string; shopOnly?: boolean }> = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'walnut', label: 'Walnut' },
  { id: 'maple', label: 'Maple' },
  { id: 'cherry', label: 'Cherry' },
  { id: 'oak', label: 'Oak' },
  { id: 'topo', label: 'Topo', shopOnly: true },
];

/**
 * Builds a realistic gallery shadowbox display frame (matte black outer frame,
 * recessed inner spacer walls, crisp matte white backing board, and subtle glass pane)
 * sized around the carved wood block (e.g. 135×135 mm block inside ~267×267 mm frame).
 */
function createShadowboxGroup(
  blockW: number,
  blockD: number,
  blockH: number
): THREE.Group {
  const group = new THREE.Group();

  const matMargin = Math.min(120, Math.max(40, Math.min(blockW, blockD) * 0.36)); // 40–120mm gallery white margin per side
  const innerW = blockW + matMargin * 2;
  const innerD = blockD + matMargin * 2;
  const bezel = 17; // sleek matte-black outer frame width
  const outerW = innerW + bezel * 2;
  const outerD = innerD + bezel * 2;
  const frameDepth = Math.max(33, blockH + 11);
  const backThick = 3;

  // 1. Matte white gallery backing board (top surface at y = 0 so wood block rests flush on it)
  const backMat = new THREE.MeshStandardMaterial({
    color: '#f5f4f0',
    roughness: 0.92,
    metalness: 0.0,
  });
  const backing = new THREE.Mesh(new THREE.BoxGeometry(outerW - 2, backThick, outerD - 2), backMat);
  backing.position.y = -backThick / 2;
  backing.receiveShadow = true;
  group.add(backing);

  // 2. Matte-black outer shadowbox frame walls (4 solid rails)
  const frameMat = new THREE.MeshStandardMaterial({
    color: '#1b1d20',
    roughness: 0.56,
    metalness: 0.08,
  });

  const frameCenterY = frameDepth / 2 - backThick;

  // North & South rails (full outer width)
  const railNSGeo = new THREE.BoxGeometry(outerW, frameDepth, bezel);
  const northRail = new THREE.Mesh(railNSGeo, frameMat);
  northRail.position.set(0, frameCenterY, -(innerD / 2 + bezel / 2));
  northRail.castShadow = true;
  northRail.receiveShadow = true;
  group.add(northRail);

  const southRail = new THREE.Mesh(railNSGeo, frameMat);
  southRail.position.set(0, frameCenterY, innerD / 2 + bezel / 2);
  southRail.castShadow = true;
  southRail.receiveShadow = true;
  group.add(southRail);

  // East & West rails (fit cleanly between N & S rails)
  const railEWGeo = new THREE.BoxGeometry(bezel, frameDepth, innerD);
  const westRail = new THREE.Mesh(railEWGeo, frameMat);
  westRail.position.set(-(innerW / 2 + bezel / 2), frameCenterY, 0);
  westRail.castShadow = true;
  westRail.receiveShadow = true;
  group.add(westRail);

  const eastRail = new THREE.Mesh(railEWGeo, frameMat);
  eastRail.position.set(innerW / 2 + bezel / 2, frameCenterY, 0);
  eastRail.castShadow = true;
  eastRail.receiveShadow = true;
  group.add(eastRail);

  // 3. Subtle dark inner spacer liner (adds depth step inside the shadowbox like the reference photo)
  const spacerMat = new THREE.MeshStandardMaterial({
    color: '#282b30',
    roughness: 0.72,
    metalness: 0.04,
  });
  const spacerThick = 2.4;
  const spacerH = frameDepth - backThick - 3.5;
  const spacerCenterY = spacerH / 2;

  const sNS = new THREE.BoxGeometry(innerW, spacerH, spacerThick);
  const sN = new THREE.Mesh(sNS, spacerMat);
  sN.position.set(0, spacerCenterY, -(innerD / 2 - spacerThick / 2));
  sN.receiveShadow = true;
  group.add(sN);

  const sS = new THREE.Mesh(sNS, spacerMat);
  sS.position.set(0, spacerCenterY, innerD / 2 - spacerThick / 2);
  sS.receiveShadow = true;
  group.add(sS);

  const sEW = new THREE.BoxGeometry(spacerThick, spacerH, innerD - spacerThick * 2);
  const sW = new THREE.Mesh(sEW, spacerMat);
  sW.position.set(-(innerW / 2 - spacerThick / 2), spacerCenterY, 0);
  sW.receiveShadow = true;
  group.add(sW);

  const sE = new THREE.Mesh(sEW, spacerMat);
  sE.position.set(innerW / 2 - spacerThick / 2, spacerCenterY, 0);
  sE.receiveShadow = true;
  group.add(sE);

  // 4. Subtle protective glass pane recessed slightly below the front rim
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.055,
    roughness: 0.08,
    metalness: 0.15,
    depthWrite: false,
  });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(innerW, innerD), glassMat);
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = frameDepth - backThick - 2.5;
  group.add(glass);

  return group;
}

function disposeGroup(group: THREE.Group) {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

export function Preview3DPane({
  geometry,
  stats,
  bounds,
  rotationDeg,
  materialMode,
  appMode,
  maxReliefMm,
  shadowboxFrame,
  previewQuality,
  autoDespike,
  healStrokeCount,
  allowTouchup = false,
  externalHealMode,
  externalBrushRadiusMm,
  onHealModeChange,
  loading,
  statusMessage,
  error,
  visible,
  onMaterialModeChange,
  onToggleAutoDespike,
  onAddHealStroke,
  onUndoHealStroke,
  onClearHealStrokes,
  onRegisterSnapshotCapture,
}: Preview3DPaneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [showWireframe, setShowWireframe] = useState(false);
  const [showBuildPlate, setShowBuildPlate] = useState(false);
  const [internalHealMode, setInternalHealMode] = useState(false);
  const [internalBrushRadiusMm, setInternalBrushRadiusMm] = useState(5.0);

  const canTouchup = allowTouchup || appMode === 'shop';
  const healMode = externalHealMode !== undefined ? externalHealMode : internalHealMode;
  const brushRadiusMm =
    externalBrushRadiusMm !== undefined ? externalBrushRadiusMm : internalBrushRadiusMm;
  const setHealMode = (next: boolean) => {
    setInternalHealMode(next);
    onHealModeChange?.(next);
  };

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshGroupRef = useRef<THREE.Group | null>(null);
  const terrainMeshRef = useRef<THREE.Mesh | null>(null);
  const wireMeshRef = useRef<THREE.Mesh | null>(null);
  const brushRingRef = useRef<THREE.Mesh | null>(null);
  const markerInlaysGroupRef = useRef<THREE.Group | null>(null);
  const shadowboxRef = useRef<THREE.Group | null>(null);
  const buildPlateGroupRef = useRef<THREE.Group | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hasFramedRef = useRef(false);
  const prevShadowboxRef = useRef(shadowboxFrame);
  const prevStockDimsRef = useRef<{ w: number; d: number } | null>(null);
  const lightScaleRef = useRef(1);

  const applyKeyLightPosition = (mode: PreviewMaterialMode, scale: number) => {
    const keyLight = keyLightRef.current;
    const rimLight = rimLightRef.current;
    if (!keyLight) return;
    if (mode === 'neutral') {
      keyLight.position.set(210 * scale, 155 * scale, 140 * scale);
    } else if (mode !== 'topo') {
      keyLight.position.set(195 * scale, 190 * scale, 145 * scale);
    } else {
      keyLight.position.set(170 * scale, 260 * scale, 150 * scale);
    }
    if (rimLight) {
      rimLight.position.set(-190 * scale, 140 * scale, -160 * scale);
    }
  };

  // Refs for 3D raycast painting
  const isPaintingRef = useRef(false);
  const lastPaintPtRef = useRef<{ x: number; y: number } | null>(null);
  const healStateRef = useRef({
    healMode: false,
    brushRadiusMm: 5.0,
    stats,
    bounds,
    rotationDeg,
    onAddHealStroke,
  });
  healStateRef.current = {
    healMode: canTouchup && healMode,
    brushRadiusMm,
    stats,
    bounds,
    rotationDeg,
    onAddHealStroke,
  };

  useEffect(() => {
    if (!canTouchup && internalHealMode) {
      setInternalHealMode(false);
    }
    const active = canTouchup && healMode;
    if (controlsRef.current) {
      controlsRef.current.enableRotate = !active;
    }
    if (!active && brushRingRef.current) {
      brushRingRef.current.visible = false;
    }
  }, [canTouchup, healMode, internalHealMode]);

  const fitCameraToStats = (
    currentStats: MeshStats | null,
    withShadowbox: boolean,
    topDown = false
  ) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const w = currentStats ? currentStats.printWidthMm : 135;
    const d = currentStats ? currentStats.printDepthMm : 135;
    const h = currentStats ? currentStats.printHeightMm : 18;
    const matMargin = Math.min(120, Math.max(40, Math.min(w, d) * 0.36));
    const outerW = withShadowbox ? w + matMargin * 2 + 34 : w;
    const outerD = withShadowbox ? d + matMargin * 2 + 34 : d;
    const maxSpan = Math.max(outerW, outerD, h * 1.8);
    const aspectBoost = camera.aspect < 1 ? Math.min(1.85, 1.1 / Math.max(0.55, camera.aspect)) : 1.06;
    const dist = maxSpan * aspectBoost;
    const targetY = currentStats ? currentStats.printHeightMm * 0.35 : 10;
    controls.target.set(0, targetY, 0);

    if (topDown) {
      camera.position.set(0, dist * 1.55, 0.01);
    } else {
      camera.position.set(dist * 0.72, dist * 1.08, dist * 0.96);
    }
    camera.lookAt(controls.target);
    controls.update();
  };

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#ededeb');
    sceneRef.current = scene;

    const width = container.clientWidth || 600;
    const height = container.clientHeight || 500;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 25000);
    camera.position.set(200, 290, 250);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 30;
    controls.maxDistance = 12000;
    controlsRef.current = controls;

    // Warm gallery 3-point lighting
    const hemiLight = new THREE.HemisphereLight('#fffdf8', '#c6beb0', 0.92);
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const keyLight = new THREE.DirectionalLight('#fff8ec', 1.5);
    keyLight.position.set(170, 260, 150);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 1400;
    const d = 240;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight('#dce8f5', 0.55);
    rimLight.position.set(-190, 140, -160);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // Shadow-receiving floor plane
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(10000, 10000),
      new THREE.ShadowMaterial({ opacity: 0.16 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -3.1;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;

    // Workbench reference grid group (rebuilt dynamically when stock dimensions change)
    const plateGroup = new THREE.Group();
    plateGroup.visible = false;
    scene.add(plateGroup);
    buildPlateGroupRef.current = plateGroup;

    // Maps Z-up CNC coordinate system -> Three.js Y-up
    const meshGroup = new THREE.Group();
    meshGroup.rotation.x = -Math.PI / 2;
    scene.add(meshGroup);
    meshGroupRef.current = meshGroup;

    // 3D circular brush ring indicator for Shop Spot Healing Brush
    const brushRing = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 1.0, 48),
      new THREE.MeshBasicMaterial({
        color: '#1b4d3e',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      })
    );
    brushRing.visible = false;
    brushRing.renderOrder = 20;
    meshGroup.add(brushRing);
    brushRingRef.current = brushRing;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const raycastTerrain = (e: PointerEvent): THREE.Vector3 | null => {
      const terrainMesh = terrainMeshRef.current;
      if (!terrainMesh || !cameraRef.current || !rendererRef.current) return null;
      const rect = rendererRef.current.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, cameraRef.current);
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (hits.length === 0) return null;
      return meshGroup.worldToLocal(hits[0].point.clone());
    };

    const emitStrokeAt = (localPt: THREE.Vector3) => {
      const hs = healStateRef.current;
      if (!hs.stats) return;
      const { widthMeters, heightMeters } = getBoundsMetrics(hs.bounds);
      const localXM = (localPt.x / hs.stats.printWidthMm) * widthMeters;
      const localYM = (localPt.y / hs.stats.printDepthMm) * heightMeters;
      const geo = localMetersToGeo(localXM, localYM, hs.bounds, hs.rotationDeg);
      hs.onAddHealStroke({
        id: `heal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        lat: geo.lat,
        lon: geo.lon,
        radiusMm: hs.brushRadiusMm,
      });
      lastPaintPtRef.current = { x: localPt.x, y: localPt.y };
    };

    const onPointerMove = (e: PointerEvent) => {
      const hs = healStateRef.current;
      if (!hs.healMode) {
        brushRing.visible = false;
        return;
      }
      const localPt = raycastTerrain(e);
      if (!localPt) {
        brushRing.visible = false;
        return;
      }
      brushRing.position.set(localPt.x, localPt.y, localPt.z + 0.45);
      brushRing.scale.set(hs.brushRadiusMm, hs.brushRadiusMm, 1);
      brushRing.visible = true;

      if (isPaintingRef.current) {
        const prev = lastPaintPtRef.current;
        const dist = prev ? Math.hypot(localPt.x - prev.x, localPt.y - prev.y) : Infinity;
        if (dist >= hs.brushRadiusMm * 0.5) {
          emitStrokeAt(localPt);
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const hs = healStateRef.current;
      if (!hs.healMode || e.button !== 0) return;
      const localPt = raycastTerrain(e);
      if (!localPt) return;
      isPaintingRef.current = true;
      emitStrokeAt(localPt);
    };

    const onPointerUp = () => {
      isPaintingRef.current = false;
      lastPaintPtRef.current = null;
    };

    const onPointerLeave = () => {
      isPaintingRef.current = false;
      lastPaintPtRef.current = null;
      brushRing.visible = false;
    };

    const domEl = renderer.domElement;
    domEl.addEventListener('pointermove', onPointerMove);
    domEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    domEl.addEventListener('pointerleave', onPointerLeave);

    onRegisterSnapshotCapture(() => {
      if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return undefined;
      brushRing.visible = false;
      rendererRef.current.render(sceneRef.current, cameraRef.current);
      try {
        return rendererRef.current.domElement.toDataURL('image/jpeg', 0.82);
      } catch {
        return undefined;
      }
    });

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      domEl.removeEventListener('pointermove', onPointerMove);
      domEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('pointerleave', onPointerLeave);
      onRegisterSnapshotCapture(null);
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      rendererRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [onRegisterSnapshotCapture]);

  useEffect(() => {
    if (buildPlateGroupRef.current) {
      buildPlateGroupRef.current.visible = showBuildPlate && !shadowboxFrame;
    }
  }, [showBuildPlate, shadowboxFrame]);

  // Build / update 3D Black Shadowbox Display Frame, reference grid, shadow frustum, and camera fit
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const w = stats?.printWidthMm ?? 135;
    const d = stats?.printDepthMm ?? 135;

    // Rebuild workbench reference grid & stock outline for the active stock dimensions
    const plateGroup = buildPlateGroupRef.current;
    if (plateGroup) {
      while (plateGroup.children.length > 0) {
        const child = plateGroup.children[0];
        plateGroup.remove(child);
        if (child instanceof THREE.LineSegments || child instanceof THREE.GridHelper) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => m.dispose());
          } else {
            child.material.dispose();
          }
        }
      }
      const gridSize = Math.max(220, Math.ceil((Math.max(w, d) + 80) / 20) * 20);
      const gridStep = gridSize > 1000 ? 100 : gridSize > 450 ? 50 : 10;
      const gridDivs = Math.max(8, Math.round(gridSize / gridStep));
      const plateGrid = new THREE.GridHelper(gridSize, gridDivs, '#b2aca0', '#d8d4ca');
      plateGrid.position.y = -0.02;
      plateGroup.add(plateGrid);

      const stockOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.2, d)),
        new THREE.LineBasicMaterial({ color: '#8f887a' })
      );
      stockOutline.position.y = -0.04;
      plateGroup.add(stockOutline);
    }

    // Update light positions & shadow camera frustum so boards up to 2m never clip or sit past lights
    const matMargin = Math.min(120, Math.max(40, Math.min(w, d) * 0.36));
    const outerSpan = shadowboxFrame ? Math.max(w, d) + matMargin * 2 + 34 : Math.max(w, d);
    const lightScale = Math.max(1, outerSpan / 220);
    lightScaleRef.current = lightScale;
    applyKeyLightPosition(materialMode, lightScale);

    if (keyLightRef.current) {
      const shadowExtent = Math.max(200, outerSpan * 0.72);
      const shadowCam = keyLightRef.current.shadow.camera;
      shadowCam.left = -shadowExtent;
      shadowCam.right = shadowExtent;
      shadowCam.top = shadowExtent;
      shadowCam.bottom = -shadowExtent;
      shadowCam.near = Math.max(20, lightScale * 20);
      shadowCam.far = Math.max(1200, lightScale * 1400);
      shadowCam.updateProjectionMatrix();
    }

    if (shadowboxRef.current) {
      scene.remove(shadowboxRef.current);
      disposeGroup(shadowboxRef.current);
      shadowboxRef.current = null;
    }

    if (shadowboxFrame && stats) {
      const boxGroup = createShadowboxGroup(
        stats.printWidthMm,
        stats.printDepthMm,
        stats.printHeightMm
      );
      scene.add(boxGroup);
      shadowboxRef.current = boxGroup;
      if (shadowPlaneRef.current) shadowPlaneRef.current.position.y = -3.1;
    } else if (shadowPlaneRef.current) {
      shadowPlaneRef.current.position.y = -0.05;
    }

    const stockDimsChanged =
      stats &&
      prevStockDimsRef.current !== null &&
      (Math.abs(prevStockDimsRef.current.w - stats.printWidthMm) > 0.5 ||
        Math.abs(prevStockDimsRef.current.d - stats.printDepthMm) > 0.5);

    if (stats) {
      prevStockDimsRef.current = { w: stats.printWidthMm, d: stats.printDepthMm };
    }

    // Re-frame camera cleanly when user toggles shadowbox ON/OFF or adjusts stock size
    if ((prevShadowboxRef.current !== shadowboxFrame || stockDimsChanged) && stats) {
      prevShadowboxRef.current = shadowboxFrame;
      fitCameraToStats(stats, shadowboxFrame, false);
    }
  }, [shadowboxFrame, stats?.printWidthMm, stats?.printDepthMm, stats?.printHeightMm]); // eslint-disable-line react-hooks/exhaustive-deps

  // Preview-only 3D brass balls (for hemisphere sockets) and colored pegs (for peg holes).
  // Exported CNC STLs always retain the clean empty wood socket/hole cutout for gluing.
  useEffect(() => {
    const group = meshGroupRef.current;
    if (!group) return;

    if (markerInlaysGroupRef.current) {
      group.remove(markerInlaysGroupRef.current);
      disposeGroup(markerInlaysGroupRef.current);
      markerInlaysGroupRef.current = null;
    }

    const inlays = stats?.previewMarkerInlays;
    if (!inlays || inlays.length === 0) return;

    const inlaysGroup = new THREE.Group();
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#dfb354',
      metalness: 0.82,
      roughness: 0.24,
      emissive: '#4a340a',
      emissiveIntensity: 0.18,
    });
    const pegMat = new THREE.MeshStandardMaterial({
      color: '#c84b31',
      metalness: 0.06,
      roughness: 0.42,
    });

    for (const inlay of inlays) {
      if (inlay.style === 'socket') {
        const ballGeo = new THREE.SphereGeometry(inlay.radiusMm, 28, 20);
        const ball = new THREE.Mesh(ballGeo, brassMat.clone());
        // Seat the brass sphere snugly at the bottom of the carved hemisphere socket
        ball.position.set(inlay.xMm, inlay.yMm, inlay.floorZMm + inlay.radiusMm);
        ball.castShadow = true;
        ball.receiveShadow = true;
        inlaysGroup.add(ball);
      } else if (inlay.style === 'hole') {
        const pegR = inlay.radiusMm * 0.94;
        const protrudeMm = Math.min(1.8, Math.max(0.9, inlay.radiusMm * 0.75));
        const totalH = Math.max(1.2, inlay.surfaceZMm - inlay.floorZMm + protrudeMm);
        const pegGeo = new THREE.CylinderGeometry(pegR, pegR, totalH, 24);
        // CylinderGeometry is Y-axis aligned; rotate into Z-up CNC space
        pegGeo.rotateX(Math.PI / 2);
        const peg = new THREE.Mesh(pegGeo, pegMat.clone());
        peg.position.set(inlay.xMm, inlay.yMm, inlay.floorZMm + totalH * 0.5);
        peg.castShadow = true;
        peg.receiveShadow = true;
        inlaysGroup.add(peg);
      }
    }

    brassMat.dispose();
    pegMat.dispose();
    group.add(inlaysGroup);
    markerInlaysGroupRef.current = inlaysGroup;

    return () => {
      if (markerInlaysGroupRef.current === inlaysGroup) {
        group.remove(inlaysGroup);
        disposeGroup(inlaysGroup);
        markerInlaysGroupRef.current = null;
      }
    };
  }, [stats?.previewMarkerInlays]);

  useEffect(() => {
    const group = meshGroupRef.current;
    if (!group) return;

    if (terrainMeshRef.current) {
      group.remove(terrainMeshRef.current);
      (terrainMeshRef.current.material as THREE.Material).dispose();
      terrainMeshRef.current = null;
    }
    if (wireMeshRef.current) {
      group.remove(wireMeshRef.current);
      (wireMeshRef.current.material as THREE.Material).dispose();
      wireMeshRef.current = null;
    }

    if (!geometry) return;

    const isWood = materialMode !== 'topo' && materialMode !== 'neutral';
    const isNeutral = materialMode === 'neutral';

    if (hemiLightRef.current && keyLightRef.current && rimLightRef.current) {
      if (isNeutral) {
        // Lower ambient fill + raking key light so neutral contours & ridges pop clearly
        hemiLightRef.current.intensity = 0.46;
        keyLightRef.current.intensity = 2.05;
        rimLightRef.current.intensity = 0.42;
      } else if (isWood) {
        // Crisp warm raking light so wood grain stays subtle while contours read clearly
        hemiLightRef.current.intensity = 0.66;
        keyLightRef.current.intensity = 1.82;
        rimLightRef.current.intensity = 0.48;
      } else {
        hemiLightRef.current.intensity = 0.92;
        keyLightRef.current.intensity = 1.5;
        rimLightRef.current.intensity = 0.55;
      }
      applyKeyLightPosition(materialMode, lightScaleRef.current);
    }

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: isNeutral ? 0.68 : isWood ? 0.72 : 0.78,
      metalness: 0.02,
      flatShading: false,
    });

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    terrainMeshRef.current = mesh;

    const wireMat = new THREE.MeshBasicMaterial({
      color: '#1f2937',
      wireframe: true,
      transparent: true,
      opacity: 0.16,
      depthTest: true,
    });
    const wireMesh = new THREE.Mesh(geometry, wireMat);
    wireMesh.visible = showWireframe;
    group.add(wireMesh);
    wireMeshRef.current = wireMesh;

    if (!hasFramedRef.current) {
      hasFramedRef.current = true;
      fitCameraToStats(stats, shadowboxFrame, false);
    }
  }, [geometry, materialMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (wireMeshRef.current) {
      wireMeshRef.current.visible = showWireframe;
    }
  }, [showWireframe]);

  useEffect(() => {
    if (visible && mountRef.current && rendererRef.current && cameraRef.current) {
      const w = mountRef.current.clientWidth;
      const h = mountRef.current.clientHeight;
      if (w > 0 && h > 0) {
        cameraRef.current.aspect = w / h;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setSize(w, h);
      }
    }
  }, [visible]);

  const visibleMaterials =
    appMode === 'shop'
      ? MATERIAL_OPTIONS
      : MATERIAL_OPTIONS.filter((m) => !m.shopOnly);

  const shortSource = stats?.sourceName
    ? stats.sourceName.includes('NRCan')
      ? 'CA 1m LiDAR'
      : stats.sourceName.includes('USGS')
        ? 'US 1m/10m LiDAR'
        : 'Global 30m'
    : null;

  return (
    <section
      className={`stage-pane preview-pane ${visible ? '' : 'hidden'}`}
      aria-label="Interactive 3D Wood Carving Preview"
    >
      <div className="pane-toolbar">
        <div className="pane-badge">
          <Box size={14} />
          <span>{previewQuality === 'full' ? 'Detailed 3D Model' : 'Fast 3D Preview'}</span>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="floating-group" role="radiogroup" aria-label="Preview finish">
            {visibleMaterials.map((item) => (
              <button
                key={item.id}
                type="button"
                id={`material-${item.id}`}
                className={`floating-btn ${materialMode === item.id ? 'active' : ''}`}
                onClick={() => onMaterialModeChange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="floating-group">
            {canTouchup && externalHealMode === undefined && (
              <>
                <button
                  type="button"
                  id="toggle-auto-despike"
                  className={`floating-btn ${autoDespike ? 'active' : ''}`}
                  onClick={onToggleAutoDespike}
                  title="Automatically remove isolated LiDAR spikes and nodata pits"
                >
                  Despike
                </button>
                <button
                  type="button"
                  id="toggle-heal-brush"
                  className={`floating-btn ${healMode ? 'active' : ''}`}
                  onClick={() => setHealMode(!healMode)}
                  title="Spot Healing Brush — paint over terrain blemishes directly on 3D preview"
                >
                  <Bandage size={13} strokeWidth={1.6} />
                  Heal{healStrokeCount > 0 ? ` (${healStrokeCount})` : ''}
                </button>
              </>
            )}
            {appMode === 'shop' && (
              <button
                type="button"
                id="toggle-wireframe"
                className={`floating-btn ${showWireframe ? 'active' : ''}`}
                onClick={() => setShowWireframe((v) => !v)}
                title="Toggle STL mesh wireframe"
              >
                Mesh
              </button>
            )}
            {!shadowboxFrame && (
              <button
                type="button"
                id="toggle-buildplate"
                className={`floating-btn ${showBuildPlate ? 'active' : ''}`}
                onClick={() => setShowBuildPlate((v) => !v)}
                title="Toggle workbench reference grid"
              >
                <Grid3X3 size={13} />
                Grid
              </button>
            )}
            <button
              type="button"
              id="reset-camera-btn"
              className="floating-btn"
              onClick={() => fitCameraToStats(stats, shadowboxFrame, false)}
              title="Reset 3D camera"
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>
      </div>

      {canTouchup && externalHealMode === undefined && healMode && (
        <div
          className="hud-pill"
          style={{
            position: 'absolute',
            top: 56,
            right: 12,
            zIndex: 500,
            gap: 10,
            padding: '6px 10px',
          }}
        >
          <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>Brush</span>
          <input
            type="range"
            className="studio-slider"
            style={{ width: 84 }}
            min={2}
            max={14}
            step={0.5}
            value={brushRadiusMm}
            onChange={(e) => setInternalBrushRadiusMm(Number(e.target.value))}
          />
          <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 38 }}>
            {brushRadiusMm.toFixed(1)} mm
          </span>
          <button
            type="button"
            className="floating-btn"
            disabled={healStrokeCount === 0}
            onClick={onUndoHealStroke}
            title="Undo last heal stroke"
          >
            <Undo2 size={13} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className="floating-btn"
            disabled={healStrokeCount === 0}
            onClick={onClearHealStrokes}
            title="Clear all heal strokes"
          >
            <Trash2 size={13} strokeWidth={1.6} />
          </button>
        </div>
      )}

      {loading && (
        <div className="loading-pill" role="status">
          <Loader2 size={14} className="spin" />
          <span>{statusMessage || 'Building 3D wood carving…'}</span>
        </div>
      )}

      {error && (
        <div className="loading-pill" style={{ background: '#991b1b' }} role="alert">
          <span>{error}</span>
        </div>
      )}

      <div
        ref={mountRef}
        style={{
          width: '100%',
          height: '100%',
          cursor: canTouchup && healMode ? 'crosshair' : undefined,
        }}
      />

      {stats && (
        <div className="pane-hud-bottom">
          <div className="hud-pill">
            <span>
              <strong>{stats.printWidthMm.toFixed(0)}×{stats.printDepthMm.toFixed(0)} mm</strong>
            </span>
            <span>
              Relief: <strong>{stats.actualReliefMm.toFixed(1)}</strong>/{maxReliefMm} mm
            </span>
            {shortSource && (
              <span title={stats.sourceName} style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>
                {shortSource}
              </span>
            )}
          </div>

          <div className="hud-pill preview-hint-pill">
            <span>
              {canTouchup && healMode
                ? 'Click/drag: heal terrain · Scroll: zoom · Right-drag: pan'
                : 'Drag: orbit · Scroll: zoom · Right-drag: pan'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
