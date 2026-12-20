import { forwardRef, useEffect, useLayoutEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CityAssets } from './CityAssets';
import { disposeGroup } from './sceneResources';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type Building, type PublicProject } from '../shared/types';
import { plotPosition, plotCoordinates, VIEW_RADIUS} from '../shared/world';
import { WorldTerrain } from './WorldTerrain';
import { WildNature } from './WildNature';


import type { CityLighting } from './lighting';
import { StreetLighting} from './StreetLighting';
import { neighborhoodDensity, neighborhoodScores, streetNetwork, streetDensity, roadWidth, roadShoulder, type GroundPoint } from './neighborhood';
import { CameraKeyboard } from './CameraKeyboard';
import { shortestOrbitDelta,flightZoom,drawerScreenOffset } from './cameraFlight';
import { StreetInteraction } from './StreetInteraction';
import type { StreetInteractionState } from './streetInteractionState';
import { StreetWalk, type WalkDirection } from './StreetWalk';
import { canWalk, pickStreetStart, streetObstacles, type StreetStart, type StreetPoint } from './streetNavigation';

import { buildingForm, insetPlotPolygon } from './buildingForm';
import { clearRoadSurface, roadObstacles } from './roadClearance';
import { plotPlan } from '../shared/plots';
import type { PlotPreview } from './plotPreview';
import { tierForLevel, tierIndex} from '../shared/progression';

import { baseShopSlots, shopAttachment } from '../shared/shopAttachments';
import { OwnedNeighbors } from './OwnedNeighbors';
import { decorationModel } from './DecorationModels';
import { decorationFootprint, placementError, DECORATION_ROAD_INSET, type DecorationDraft } from '../shared/decorations';
import './tower-upgrade.css';
import { createTowerUpgrade, updateTowerUpgrade } from './towerUpgrade';

export interface SceneHandle { joystick:(side:number,forward:number)=>void;useItem:()=>void;takeItem:()=>DecorationDraft|null;focus: (b: {x:number;z:number;level?:number}) => void; reset: () => void; zoom: (amount: number) => void; walk:(direction:WalkDirection,held:boolean)=>void; streetDropPoint:(x:number,y:number)=>StreetStart|null; streetGuidePoint:()=>({x:number;y:number;start:StreetStart}|null); look:()=>void; rotateItem:()=>void; cancelItem:()=>void; }
interface Props { drawerOpen?:boolean; buttonOnlyItems?:boolean;preserveStreetDraft?:boolean;streetDraft?:DecorationDraft|null; onStreetSave?:(draft:DecorationDraft)=>Promise<boolean>; onStreetDraftCancel?:()=>void; onStreetState?:(state:StreetInteractionState)=>void; onMouseLock?:(locked:boolean,blocked?:boolean)=>void; ownerId?:string|null; pageVisible?:boolean; streetView?:boolean; pickingStreet?:boolean; streetStart?:StreetStart|null; onStreetPick?:(start:StreetStart|null)=>void; onStreetEnter?:(start:StreetStart)=>void; decorationOwner?:string|null; decorationDraft?:DecorationDraft|null; decorationPointLocked?:boolean; onDecorationPosition?:(x:number,z:number,lock?:boolean)=>void; onDecorationCancel?:()=>void; navigationPaused?:boolean; onStreetExit?:()=>void; buildings: Building[]; selected: string | null; lighting: CityLighting; center: {x:number;z:number}; debugScores:boolean; lodEnabled:boolean; previews:PlotPreview[]; placementMode?:boolean; placementOrigin?:{x:number;z:number}; placementChoice?:string|null; onPlacement?:(key:string)=>void; projects:PublicProject[]; onProject:(id:string)=>void; onSelect: (id: string) => void; onPan: (x: number, z: number) => void; }
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
type DetailLevel=0|1|2;
const detailForZoom=(zoom:number,enabled=true):DetailLevel=>!enabled||zoom>=.56?0:1;
interface SceneEngine {
  assets:CityAssets;nature:WildNature;streetLights:StreetLighting;owned:OwnedNeighbors;interactions:StreetInteraction;scene:THREE.Scene;renderer:THREE.WebGLRenderer;camera:THREE.OrthographicCamera;controls:OrbitControls;walk:StreetWalk;
  city:THREE.Group;planned:THREE.Group;labels:THREE.Group;celebrations:THREE.Group;outline:OutlinePass;
  focus:THREE.Vector3|null;focusZoom:number;resetOrbit:boolean;night:boolean;decorationOverlay:THREE.Group;startPaths:THREE.Group;startMarker:THREE.Group;startRoads:ReturnType<typeof streetNetwork>['roads'];startObstacles:StreetPoint[][];resize:()=>void;syncFraming:()=>void;invalidate:(duration?:number)=>void;shadowsDirty:boolean;
}

export const CityScene = forwardRef<SceneHandle, Props>(function CityScene({ drawerOpen=false,buttonOnlyItems=false,preserveStreetDraft=false,streetDraft=null,onStreetSave,onStreetDraftCancel,onStreetState,onMouseLock,ownerId=null, pageVisible=true, streetView=false, pickingStreet=false, streetStart=null, onStreetPick,onStreetEnter, decorationOwner=null, decorationDraft=null, decorationPointLocked=false, onDecorationPosition, onDecorationCancel, navigationPaused=false, onStreetExit, buildings, selected, lighting, center, debugScores, lodEnabled, previews, placementMode=false, placementOrigin, placementChoice=null, onPlacement, projects, onProject, onSelect, onPan }, ref) {
  const framing=useRef({drawerOpen,streetView,decorationOwner,pickingStreet,placementMode});
  framing.current={drawerOpen,streetView,decorationOwner,pickingStreet,placementMode};
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<SceneEngine|null>(null);
  const night=lighting.night,lightsOn=lighting.lightsOn;
  const props = useRef({ buttonOnlyItems,ownerId,night,lightsOn,streetDraft,onStreetSave,onStreetDraftCancel,onStreetState,onMouseLock,navigationPaused,pageVisible,buildings, selected, lighting, onSelect, onPan, onProject, placementMode, onPlacement, lodEnabled, onStreetExit, pickingStreet, onStreetPick,onStreetEnter, decorationOwner, decorationDraft, decorationPointLocked, onDecorationPosition, onDecorationCancel }); props.current = { buttonOnlyItems,ownerId,night,lightsOn,streetDraft,onStreetSave,onStreetDraftCancel,onStreetState,onMouseLock,navigationPaused,pageVisible,buildings, selected, lighting, onSelect, onPan, onProject, placementMode, onPlacement, lodEnabled, onStreetExit, pickingStreet, onStreetPick,onStreetEnter, decorationOwner, decorationDraft, decorationPointLocked, onDecorationPosition, onDecorationCancel };
  const lastRoof=useRef<string|null>(null);
  const previousLevels=useRef(new Map<string,number>());
  const [detail,setDetail]=useState<DetailLevel>(()=>detailForZoom(.83,lodEnabled));
  const detailRef=useRef(detail);detailRef.current=detail;
  const [unavailable, setUnavailable] = useState(false);
  useImperativeHandle(ref, () => ({
    focus(b) {
      const e=engine.current;if(!e)return;
      if(e.walk.enabled){e.walk.face(plotPosition(b.x,b.z));return;}
      const resident=props.current.buildings.find(t=>t.x===b.x&&t.z===b.z),position=plotPosition(b.x,b.z);
      const height=resident?buildingForm({...resident,level:b.level??resident.level}).topY:0;
      e.focus=new THREE.Vector3(position.x,height>12?height*.42:0,position.z);
      e.focusZoom=THREE.MathUtils.clamp(Math.min(e.camera.zoom,40/Math.max(height,1)),.4,3.8);e.resetOrbit=false;
      e.invalidate();
    },
    reset() { const e = engine.current; if (!e) return; e.focus = new THREE.Vector3(0,0,0); e.focusZoom=.83;e.resetOrbit=true;e.invalidate(); },
    takeItem(){return engine.current?.interactions.takeDraft()??null;},
    look(){const e=engine.current;if(e){e.walk.setPaused(props.current.navigationPaused||!props.current.pageVisible);e.walk.requestMouseLook();}},
    useItem(){void engine.current?.interactions.interact();},
    rotateItem(){engine.current?.interactions.rotate();},
    cancelItem(){engine.current?.interactions.cancel();},
    joystick(side,forward){engine.current?.walk.joystick(side,forward);},
    walk(direction,held){engine.current?.walk.input(direction,held);},
    streetDropPoint(x,y){
      const e=engine.current;if(!e||e.walk.enabled)return null;
      const r=e.renderer.domElement.getBoundingClientRect();
      if(x<r.left||x>r.right||y<r.top||y>r.bottom||document.elementFromPoint(x,y)!==e.renderer.domElement)return null;
      // The first drag event can precede the picker effect.
      if(!props.current.pickingStreet||!e.startRoads.size){e.startRoads=streetNetwork(props.current.buildings,neighborhoodDensity(props.current.buildings)).roads;e.startObstacles=streetObstacles(props.current.buildings);}
      const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((x-r.left)/r.width*2-1,1-(y-r.top)/r.height*2),e.camera);
      if(ray.intersectObjects(e.city.children,true)[0]?.object.userData.owner)return null;
      const point=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.11),new THREE.Vector3());
      return point?pickStreetStart(point,e.startRoads.values(),e.startObstacles):null;
    },
    streetGuidePoint(){
      const e=engine.current;if(!e||e.walk.enabled)return null;
      const r=e.renderer.domElement.getBoundingClientRect();
      if(!e.startRoads.size){e.startRoads=streetNetwork(props.current.buildings,neighborhoodDensity(props.current.buildings)).roads;e.startObstacles=streetObstacles(props.current.buildings);}
      const ray=new THREE.Raycaster(),plane=new THREE.Plane(new THREE.Vector3(0,1,0),-.11),point=new THREE.Vector3();
      for(const yRatio of [.5,.4,.6,.3,.7,.25,.75])for(const xOffset of [0,-.08,.08,-.16,.16,-.24,.24,-.32,.32,-.4,.4]){
        const x=r.left+r.width*(.5+xOffset),y=r.top+r.height*yRatio;
        ray.setFromCamera(new THREE.Vector2((x-r.left)/r.width*2-1,1-(y-r.top)/r.height*2),e.camera);
        if(ray.intersectObjects(e.city.children,true)[0]?.object.userData.owner)continue;
        if(!ray.ray.intersectPlane(plane,point))continue;
        const start=pickStreetStart(point,e.startRoads.values(),e.startObstacles);
        if(start)return {x,y,start};
      }
      return null;
    },
    zoom(amount) { const e = engine.current; if (!e||e.walk.enabled) return; e.focus=null;e.camera.zoom = THREE.MathUtils.clamp(e.camera.zoom * amount, .4, 3.8); e.camera.updateProjectionMatrix(); e.invalidate(500); },
  }), []);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true }); }
    catch { setUnavailable(true); return; }
    const mobile=window.matchMedia('(max-width:760px)').matches;
    let pixelRatio=Math.min(window.devicePixelRatio,mobile?1.35:1.75);
    renderer.setPixelRatio(pixelRatio);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;renderer.shadowMap.autoUpdate=false;
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D city. WASD moves, Q and E rotate, Shift moves down, and Space moves up. Drag to orbit, scroll to zoom, or select a tower. Use the resident list for keyboard navigation.');
    renderer.domElement.tabIndex = 0;
    const scene = new THREE.Scene();
    const streetLights=new StreetLighting(mobile);scene.add(streetLights.group);
    let lightSourcesRevision=-1;
    const terrain = new WorldTerrain(); scene.add(terrain.group);
    const nature=new WildNature();scene.add(nature.group);
    const camera = new THREE.OrthographicCamera(-32,32,24,-24,.1,5000);
    camera.zoom = .83;
    // Orthographic scale is independent of distance. Stay far enough above the ground
    // that wide zoom and low-angle orbits cannot clip the foreground at the near plane.
    camera.position.set(38,36,46).multiplyScalar(4);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0,0,0); controls.enableDamping = !reducedMotion(); controls.dampingFactor = .09;
    controls.minZoom = .4; controls.maxZoom = 3.8; controls.maxPolarAngle = Math.PI / 2 - .045; controls.minPolarAngle = .25;
    controls.enablePan = true; controls.screenSpacePanning = false;
    controls.listenToKeyEvents(renderer.domElement);
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    const ambient = new THREE.HemisphereLight('#f2f7ff', '#93aa80', 2.8); scene.add(ambient);
    const sun = new THREE.DirectionalLight('#fff3df', 3.1); sun.position.set(35,85,-40);
    sun.castShadow = true;sun.shadow.autoUpdate=false;sun.shadow.needsUpdate=true; sun.shadow.mapSize.set(mobile?1024:2048,mobile?1024:2048);
    Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 65, bottom: -55, near: 1, far: 200 });
    sun.shadow.bias = -.00008; sun.shadow.normalBias = .015;sun.shadow.radius=1.5; scene.add(sun);
    const city = new THREE.Group(), planned=new THREE.Group();
    const labels=new THREE.Group(), celebrations=new THREE.Group();
    const overlayScene=new THREE.Scene();
    overlayScene.add(labels,celebrations);
    scene.add(city,planned,overlayScene);
    const labelRenderer=new CSS2DRenderer();labelRenderer.domElement.className='score-label-layer';
    el.appendChild(labelRenderer.domElement);
    const composer=new EffectComposer(renderer,new THREE.WebGLRenderTarget(el.clientWidth,el.clientHeight,{samples:mobile?2:4}));
    composer.setPixelRatio(pixelRatio);
    const renderPass=new RenderPass(scene,camera);composer.addPass(renderPass);
    const outline=new OutlinePass(new THREE.Vector2(el.clientWidth,el.clientHeight),scene,camera);
    outline.visibleEdgeColor.set('#ffffff');outline.hiddenEdgeColor.set('#000000');
    outline.edgeStrength=4;outline.edgeThickness=1.4;outline.edgeGlow=0;
    composer.addPass(outline);
    const output=new OutputPass();composer.addPass(output);
    const refreshShadows=()=>{renderer.shadowMap.needsUpdate=true;sun.shadow.needsUpdate=true;};
    const contextLost=(event:Event)=>event.preventDefault();
    const contextRestored=()=>{refreshShadows();resize();invalidate(1000);};
    renderer.domElement.addEventListener('webglcontextlost',contextLost);renderer.domElement.addEventListener('webglcontextrestored',contextRestored);
    let lastActorShadow=0;

    let idleTimer:ReturnType<typeof setTimeout>|undefined;
    let frame:number|undefined,continuousUntil=0,previousTime=performance.now(),renderSamples=0,renderAverage=0;
    function invalidate(duration=0){clearTimeout(idleTimer);idleTimer=undefined;continuousUntil=Math.max(continuousUntil,performance.now()+duration);if(frame===undefined)frame=requestAnimationFrame(animate);}
    let destination: THREE.Vector3 | null = null;
    const departure = new THREE.Vector3(), offset = new THREE.Vector3();
    let departed = 0, duration = 0, departureZoom=1, departureAngle=0, angleDelta=0, departurePolar=0;
    const orbitOffset=new THREE.Vector3();
    const pickable: THREE.Object3D[] = [];
    let pickRevision = -1;
    function cityHit() {
      if (pickRevision !== city.userData.revision) {
        pickRevision = city.userData.revision;
        pickable.length = 0;
        for (const mesh of city.children) {
          if (mesh.userData.owner || mesh.userData.project) pickable.push(mesh);
        }
      }
      return raycaster.intersectObjects(pickable,true)[0];
    }
    let screenOffset=0,offsetMoving=false,viewportWidth=1,viewportHeight=1;
    function applyFraming(){
      const w=viewportWidth,h=viewportHeight;
      if(w<1||h<1)return;
      if(screenOffset>.01)camera.setViewOffset(w,h,screenOffset,0,w,h);
      else camera.clearViewOffset();
    }
    function syncFraming(){
      const state=framing.current;
      if(state.streetView||state.decorationOwner||state.pickingStreet||state.placementMode){
        screenOffset=0;offsetMoving=false;applyFraming();
      }
      invalidate();
    }
    function resize() {
      const w = el.clientWidth, h = el.clientHeight;
      if(w<1||h<1)return;
      viewportWidth=w;viewportHeight=h; const view = window.innerWidth<=760?Math.max(26,19*h/w):26;
      camera.left = -view * w / h; camera.right = view * w / h; camera.top = view; camera.bottom = -view;
      applyFraming();
      camera.updateProjectionMatrix();
      if(engine.current){engine.current.walk.camera.aspect=w/h;engine.current.walk.camera.updateProjectionMatrix();}
      renderer.setSize(w,h);composer.setSize(w,h);labelRenderer.setSize(w,h);
      const bounds=el.getBoundingClientRect(),appBounds=el.closest('.app')?.getBoundingClientRect();
      el.parentElement?.style.setProperty('--street-center-x',`${bounds.left+bounds.width/2-(appBounds?.left||0)}px`);
      el.parentElement?.style.setProperty('--street-center-y',`${bounds.top+bounds.height/2-(appBounds?.top||0)}px`);
      if(engine.current)engine.current.shadowsDirty=true;
      invalidate();
    }
    const walk=new StreetWalk(renderer.domElement,()=>invalidate(250),(locked,blocked)=>props.current.onMouseLock?.(locked,blocked));
    const activeCamera=()=>walk.enabled?walk.camera:camera;
    const startPaths=new THREE.Group(),startMarker=new THREE.Group(),decorationOverlay=new THREE.Group(),owned=new OwnedNeighbors(()=>invalidate());scene.add(startPaths,startMarker,decorationOverlay,owned.group);
    const assets=new CityAssets(city);
    const interactions=new StreetInteraction(renderer.domElement,city,walk,()=>({buttonOnly:props.current.buttonOnlyItems,buildings:props.current.buildings,ownerId:props.current.ownerId,lightsOn:props.current.lightsOn,paused:props.current.navigationPaused||!props.current.pageVisible,onSave:draft=>props.current.onStreetSave?.(draft)??Promise.resolve(false),onCancel:()=>props.current.onStreetDraftCancel?.(),onState:state=>props.current.onStreetState?.(state)}),()=>invalidate(300),owned.group);scene.add(interactions.group);
    engine.current = { assets,nature,streetLights,owned,interactions,scene, renderer, camera, controls, walk, decorationOverlay,startPaths,startMarker,startRoads:new Map(),startObstacles:[],city, planned, labels, celebrations, outline, focus: null, focusZoom:.83,resetOrbit:false, night: false, resize, syncFraming, invalidate, shadowsDirty:true };
    resize(); const observer = new ResizeObserver(resize); observer.observe(el);
    const raycaster = new THREE.Raycaster(); const pointer = new THREE.Vector2();
    let down = { x: 0, y: 0 }; let lastPan = '0,0'; let pointerActive = false;
    const activePointers=new Set<number>();let multiTouch=false,tapMoved=false;
    const pointerDown = (e: PointerEvent) => { renderer.domElement.focus({preventScroll:true}); activePointers.add(e.pointerId);pointerActive=true;if(activePointers.size>1)multiTouch=true;else{multiTouch=false;tapMoved=false;down={x:e.clientX,y:e.clientY};}invalidate(500); };
    const pointerUp = (e: PointerEvent) => {
      if(!activePointers.has(e.pointerId))return;activePointers.delete(e.pointerId);pointerActive=activePointers.size>0;
      if(walk.enabled||multiTouch||tapMoved)return;
      if (Math.hypot(e.clientX-down.x,e.clientY-down.y)>6 || e.button !== 0) return;
      const r = renderer.domElement.getBoundingClientRect(); pointer.set((e.clientX-r.left)/r.width*2-1, -(e.clientY-r.top)/r.height*2+1);
      raycaster.setFromCamera(pointer,activeCamera());
      if(props.current.decorationOwner)return;
      if(props.current.pickingStreet)return;
      if(props.current.placementMode){
        const preview=raycaster.intersectObjects(planned.children,true).find(v=>v.object.userData.placement);
        if(preview)props.current.onPlacement?.(preview.object.userData.placement);
        return;
      }
      const hit = cityHit();
      if (hit?.object.userData.project) props.current.onProject(hit.object.userData.project);
      else if (hit) props.current.onSelect(hit.object.userData.owner);
    };
    const move = (e: PointerEvent) => {
      if(pointerActive&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>6)tapMoved=true;
      const r = renderer.domElement.getBoundingClientRect(); pointer.set((e.clientX-r.left)/r.width*2-1, -(e.clientY-r.top)/r.height*2+1);
      raycaster.setFromCamera(pointer,activeCamera());
      if(props.current.decorationOwner){
        const own=props.current.buildings.find(b=>b.id===props.current.decorationOwner),point=raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.115),new THREE.Vector3());
        if(own&&point&&props.current.decorationDraft&&!props.current.decorationPointLocked){const snapped=snapDecorationPoint(own,props.current.decorationDraft,point);props.current.onDecorationPosition?.(snapped.x,snapped.z);}
        renderer.domElement.style.cursor='crosshair';return;
      }
      if(props.current.placementMode){
        renderer.domElement.style.cursor=raycaster.intersectObjects(planned.children,true).some(v=>v.object.userData.placement)?'pointer':'grab';
        return;
      }
      if(walk.enabled){renderer.domElement.style.cursor=walk.mouseLocked?'none':'crosshair';return;}
      if(props.current.pickingStreet){
        const point=raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.11),new THREE.Vector3()),e=engine.current;
        const visible=raycaster.intersectObjects(city.children,true)[0];
        const start=point&&e&&!visible?.object.userData.owner?pickStreetStart(point,e.startRoads.values(),e.startObstacles):null;
        renderer.domElement.style.cursor=start?'crosshair':'not-allowed';props.current.onStreetPick?.(start);return;
      }
      if (!pointerActive) renderer.domElement.style.cursor = cityHit() ? 'pointer' : 'grab';
    };
    const chooseStreet=(event:MouseEvent)=>{
      if(!props.current.pickingStreet||event.button!==0||tapMoved||multiTouch)return;
      const r=renderer.domElement.getBoundingClientRect(),e=engine.current;if(!e)return;
      pointer.set((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2);raycaster.setFromCamera(pointer,camera);
      const point=raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.11),new THREE.Vector3());
      const visible=raycaster.intersectObjects(city.children,true)[0];
      const start=point&&!visible?.object.userData.owner?pickStreetStart(point,e.startRoads.values(),e.startObstacles):null;
      if(start)props.current.onStreetEnter?.(start);
    };
    const pinDecoration=(event:MouseEvent)=>{
      if(walk.enabled||event.button!==0||multiTouch||tapMoved)return;
      const own=props.current.buildings.find(b=>b.id===props.current.decorationOwner),draft=props.current.decorationDraft;
      if(!own||!draft)return;
      const r=renderer.domElement.getBoundingClientRect();pointer.set((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2);raycaster.setFromCamera(pointer,camera);
      const point=raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.115),new THREE.Vector3());
      if(point){const snapped=snapDecorationPoint(own,draft,point);props.current.onDecorationPosition?.(snapped.x,snapped.z,true);}
    };
    const pointerCancel = (event:PointerEvent) => {activePointers.delete(event.pointerId);pointerActive=activePointers.size>0;multiTouch=true;};
    const viewDirection=new THREE.Vector3(),groundCenter=new THREE.Vector3();
    const viewedGround=()=>{
      if(walk.enabled)return groundCenter.set(walk.camera.position.x,0,walk.camera.position.z);
      viewDirection.copy(controls.target).sub(camera.position).normalize();
      return groundCenter.copy(camera.position).addScaledVector(viewDirection,-camera.position.y/viewDirection.y);
    };
    const panEnd = () => {
      const ground=viewedGround();
      const position=plotCoordinates(ground.x,ground.z);
      const x = Math.round(position.x / 4) * 4, z = Math.round(position.z / 4) * 4;
      if (`${x},${z}` !== lastPan) { lastPan = `${x},${z}`; props.current.onPan(x,z); }
    };
    const keyboard=new CameraKeyboard(camera,controls,panEnd,()=>{if(engine.current)engine.current.focus=null;invalidate(250);});
    const keyUp = (e: KeyboardEvent) => { if(e.key.startsWith('Arrow'))panEnd(); };
    renderer.domElement.addEventListener('pointerdown',pointerDown); renderer.domElement.addEventListener('pointerup',pointerUp);renderer.domElement.addEventListener('click',chooseStreet);
    renderer.domElement.addEventListener('click',pinDecoration);
    renderer.domElement.addEventListener('pointercancel',pointerCancel);
    renderer.domElement.addEventListener('keyup',keyUp);
    let controlsActive=false;
    const controlsStart=()=>{if(engine.current)engine.current.focus=null;controlsActive=true;invalidate();};
    const controlsEnd=()=>{controlsActive=false;panEnd();invalidate(900);};
    renderer.domElement.addEventListener('pointermove', move);controls.addEventListener('start',controlsStart);controls.addEventListener('end',controlsEnd);
    const cameraDirection = new THREE.Vector3();
    const streetSky=new THREE.Color();
    const previousShadowGround=new THREE.Vector3(Number.POSITIVE_INFINITY,0,Number.POSITIVE_INFINITY);
    let lastKeyboardPan=0;
    function animate(now:number) {
      frame=undefined;
      const elapsed=(now-previousTime)/1000,seconds=Math.min(.05,elapsed);previousTime=now;
      const e = engine.current;
      if(document.hidden)return;
      const framingState=framing.current;
      const desiredOffset=drawerScreenOffset(viewportWidth,framingState.drawerOpen && window.innerWidth>760 &&
        !framingState.streetView && !framingState.decorationOwner && !framingState.pickingStreet && !framingState.placementMode);
      const nextOffset=reducedMotion()?desiredOffset:THREE.MathUtils.lerp(screenOffset,desiredOffset,1-Math.exp(-seconds/.065));
      offsetMoving=Math.abs(nextOffset-desiredOffset)>.15;
      const settledOffset=offsetMoving?nextOffset:desiredOffset;
      if(Math.abs(settledOffset-screenOffset)>.001){screenOffset=settledOffset;applyFraming();}
      keyboard.enabled=!walk.enabled&&!props.current.decorationOwner;
      const navigating=walk.enabled?walk.update(seconds):keyboard.update(seconds);
      if(navigating&&e)e.focus=null;
      if (e?.focus&&!walk.enabled) {
        if (destination !== e.focus) {
          destination = e.focus;
          departure.copy(controls.target);
          departureZoom=camera.zoom;
          orbitOffset.copy(camera.position).sub(controls.target);
          const spherical=new THREE.Spherical().setFromVector3(orbitOffset);
          departureAngle=spherical.theta;departurePolar=spherical.phi;
          angleDelta=shortestOrbitDelta(departureAngle,Math.atan2(38,46));
          departed = now;
          duration = Math.min(1050, 340 + 65 * Math.sqrt(departure.distanceTo(destination)));
        }
        const t = reducedMotion() ? 1 : Math.min(1, (now - departed) / duration);
        const ease = t*t*t*(10 + t*(-15 + 6*t));
        offset.lerpVectors(departure,destination,ease).sub(controls.target);
        camera.position.add(offset);
        controls.target.add(offset);
        camera.zoom=flightZoom(departureZoom,e.focusZoom,ease);
        camera.updateProjectionMatrix();
        if(e.resetOrbit){
          const polar=Math.atan2(Math.hypot(38,46),36);
          orbitOffset.setFromSphericalCoords(280,THREE.MathUtils.lerp(departurePolar,polar,ease),departureAngle+angleDelta*ease);
          camera.position.copy(controls.target).add(orbitOffset);
        }
        if (t === 1) { e.focus = null; panEnd(); }
      }
      const light=props.current.lighting;
      ambient.intensity = THREE.MathUtils.lerp(.8,2.1,light.daylight);
      ambient.color.set(light.ambientSky);ambient.groundColor.set(light.ambientGround);
      sun.intensity = THREE.MathUtils.lerp(.16,3.5,light.daylight);
      sun.color.set(light.sunColor);
      if(!walk.enabled&&!props.current.decorationOwner)controls.update();
      // Keep the orthographic foreground in front of the camera, even near the horizon.
      if(!walk.enabled){
        cameraDirection.copy(camera.position).sub(controls.target).normalize();
        const distance=Math.max(280,(camera.top/camera.zoom*Math.sqrt(1-cameraDirection.y**2)+2-controls.target.y)/Math.max(.04,cameraDirection.y));
        camera.position.copy(controls.target).addScaledVector(cameraDirection,distance);
        const far=Math.max(5000,distance*4);
        if(Math.abs(camera.far-far)>.1){camera.far=far;camera.updateProjectionMatrix();}
      }
      const ground=viewedGround();
      const shadowExtent=walk.enabled?18:55,shadowTop=walk.enabled?24:65;
      if(sun.shadow.camera.right!==shadowExtent){Object.assign(sun.shadow.camera,{left:-shadowExtent,right:shadowExtent,top:shadowTop,bottom:-shadowExtent});sun.shadow.camera.updateProjectionMatrix();if(e)e.shadowsDirty=true;}
      sun.target.position.set(ground.x,0,ground.z);sun.target.updateMatrixWorld();
      sun.position.set(ground.x-Math.cos(light.sunPhase)*45,30+light.daylight*55,ground.z-40);
      if(e&&(e.shadowsDirty||ground.distanceToSquared(previousShadowGround)>4)){
        refreshShadows();e.shadowsDirty=false;previousShadowGround.copy(ground);
      }
      if(navigating&&now-lastKeyboardPan>=250){panEnd();lastKeyboardPan=now;}
      if(props.current.placementMode){
        for(const object of planned.children){
          const active=object.userData.selectedPlacement;
          const pulse=reducedMotion()?1:active ? .72+Math.sin(now/1000*3.2)*.28 : .86+Math.sin(now/1000*2.2)*.14;
          if(object instanceof THREE.Mesh && object.material instanceof THREE.ShaderMaterial)object.material.uniforms.pulse.value=pulse;
          else if((object instanceof THREE.Mesh || object instanceof THREE.LineSegments) && !Array.isArray(object.material) && typeof object.userData.pulseOpacity==='number')object.material.opacity=object.userData.pulseOpacity*pulse;
        }
      }
      for(const burst of [...celebrations.children]){
        const t=(now-burst.userData.started)/2400;
        if(t>=1){burst.userData.label.element.remove();disposeGroup(burst as THREE.Group);celebrations.remove(burst);continue;}
        updateTowerUpgrade(burst as THREE.Group,t);
      }
      const upgradingResidents=new Set(celebrations.children.map(burst=>burst.userData.buildingId));
      for(const label of labels.children){
        if(label.userData.roofResidentId!==undefined)label.visible=!upgradingResidents.has(label.userData.roofResidentId);
      }
      if(assets.process(mobile?3:5)){
        refreshShadows();
        if(!walk.enabled)outline.selectedObjects=city.children.filter(mesh=>mesh.userData.project && mesh.userData.project===props.current.selected);
      }
      if(lightSourcesRevision!==city.userData.revision){streetLights.setSources(city);lightSourcesRevision=city.userData.revision;}
      for(const object of city.children){
        const owner=props.current.decorationOwner;
        object.visible=!(owner&&object.userData.owner===owner&&object.userData.decoration===props.current.decorationDraft?.id)&&!(interactions.carriedId&&object.userData.decoration===interactions.carriedId);
      }
      const renderingCamera=activeCamera();
      if(props.current.pickingStreet){
        const worldPerPixel=(camera.top-camera.bottom)/camera.zoom/Math.max(1,renderer.domElement.clientHeight);
        startMarker.scale.setScalar(worldPerPixel*8/.22);
      }
      const ownedWalking=!document.hidden&&owned.update(elapsed,ground,interactions.carriedId,props.current.decorationDraft?.id);
      if(owned.shadowsDirty&&(!ownedWalking||now-lastActorShadow>=(mobile?200:100))){refreshShadows();owned.shadowsDirty=false;lastActorShadow=now;}
      planned.visible=!walk.enabled;
      interactions.update(outline);
      streetLights.update(ground,light.lightsOn,[interactions.group,decorationOverlay],seconds);
      renderPass.camera=renderingCamera;
      outline.renderCamera=renderingCamera;
      outline.enabled=!props.current.decorationOwner && outline.selectedObjects.length>0;
      if(walk.enabled){
        streetSky.set(light.skyEdge);scene.background=streetSky;
        if(!(scene.fog instanceof THREE.Fog))scene.fog=new THREE.Fog(streetSky,65,140);
        else scene.fog.color.copy(streetSky);
      }else{scene.background=null;scene.fog=null;}
      terrain.update(renderingCamera,light.night);
      if(nature.update(ground))refreshShadows();
      streetLights.surface.bind(scene);
      const renderStarted=performance.now();composer.render(seconds);
      const renderTime=performance.now()-renderStarted;
      if(mobile&&(navigating||pointerActive||Boolean(e?.focus))){
        renderAverage=renderSamples?renderAverage*.92+renderTime*.08:renderTime;renderSamples++;
        if(renderSamples>=60){
          const next=renderAverage>22?Math.max(1,pixelRatio-.15):renderAverage<11?Math.min(Math.min(window.devicePixelRatio,1.35),pixelRatio+.1):pixelRatio;
          if(Math.abs(next-pixelRatio)>.01){pixelRatio=next;renderer.setPixelRatio(pixelRatio);composer.setPixelRatio(pixelRatio);resize();}
          renderSamples=0;renderAverage=0;
        }
      }
      if(labels.children.length||celebrations.children.length) {
        // Only the overlay branches contain CSS objects. Skip the terrain and mesh hierarchy.
        labelRenderer.render(overlayScene,renderingCamera);
      }
      const nextDetail=walk.enabled?0:detailForZoom(camera.zoom,props.current.lodEnabled);
      if(nextDetail!==detailRef.current){detailRef.current=nextDetail;setDetail(nextDetail);}
      const active=Boolean(offsetMoving||assets.pending||ownedWalking||navigating||controlsActive||e?.focus||props.current.placementMode||celebrations.children.length||now<continuousUntil);
      if(active)invalidate();else if(Number.isFinite(owned.nextUpdate))idleTimer=setTimeout(()=>invalidate(),Math.max(16,owned.nextUpdate*1000));
    }
    const visibility=()=>{if(!document.hidden){previousTime=performance.now();invalidate();}};document.addEventListener('visibilitychange',visibility);
    invalidate();
    return () => {
      document.removeEventListener('visibilitychange',visibility);
      clearTimeout(idleTimer);if(frame!==undefined)cancelAnimationFrame(frame); observer.disconnect(); keyboard.dispose(); interactions.dispose();streetLights.dispose();walk.dispose(); controls.dispose();
      renderer.domElement.removeEventListener('pointerdown',pointerDown); renderer.domElement.removeEventListener('pointerup',pointerUp);renderer.domElement.removeEventListener('click',chooseStreet);
      renderer.domElement.removeEventListener('click',pinDecoration);
      renderer.domElement.removeEventListener('pointercancel',pointerCancel);
      renderer.domElement.removeEventListener('keyup',keyUp);
      renderer.domElement.removeEventListener('pointermove',move);renderer.domElement.removeEventListener('webglcontextlost',contextLost);renderer.domElement.removeEventListener('webglcontextrestored',contextRestored);controls.removeEventListener('start',controlsStart);controls.removeEventListener('end',controlsEnd); terrain.dispose();nature.dispose();owned.dispose();disposeGroup(decorationOverlay);disposeGroup(startPaths);disposeGroup(startMarker); assets.dispose();disposeGroup(planned);celebrations.children.forEach(b=>b.userData.label.element.remove());disposeGroup(celebrations);
      outline.dispose();output.dispose();composer.dispose();renderer.dispose();renderer.forceContextLoss();
      disposeGroup(labels);labelRenderer.domElement.remove();
      renderer.domElement.remove(); engine.current = null;
    };
  }, []);

  useEffect(()=>{const e=engine.current;if(!e)return;e.owned.rebuild(buildings);e.nature.setBuildings(buildings);e.invalidate();},[buildings]);
  useEffect(()=>{engine.current?.walk.setBuildings(buildings,engine.current?.interactions.carriedId);},[buildings]);


  useEffect(()=>{
    const e=engine.current;if(!e)return;
    if(streetView){
      if(!streetStart||!e.walk.startAt(streetStart)){props.current.onStreetExit?.();return;}
      e.focus=null;e.walk.setEnabled(true);e.controls.enabled=false;
      e.outline.selectedObjects=[];
      const position=plotCoordinates(streetStart.point.x,streetStart.point.z);
      props.current.onPan(Math.round(position.x/4)*4,Math.round(position.z/4)*4);
      e.renderer.domElement.setAttribute('aria-label','Street view. Mouse to look, WASD to walk. Click your highlighted items to pick up or place. R rotates, Escape cancels and releases the mouse.');
      e.renderer.domElement.focus({preventScroll:true});
    }else{
      e.walk.setEnabled(false);e.controls.enabled=true;
      e.outline.selectedObjects=e.city.children.filter(mesh=>mesh.userData.project && mesh.userData.project===props.current.selected);
      e.renderer.domElement.setAttribute('aria-label','Interactive 3D city. WASD moves, Q and E rotate. Drag to orbit, scroll to zoom, or select a tower.');
      const position=plotCoordinates(e.controls.target.x,e.controls.target.z);
      props.current.onPan(Math.round(position.x/4)*4,Math.round(position.z/4)*4);
    }
    e.invalidate(500);
    // Entry is intentional: selecting another resident must not respawn the walker.
  },[streetView,streetStart]);

  useEffect(()=>{
    const e=engine.current;if(!e)return;disposeGroup(e.startPaths);
    e.startPaths.visible=pickingStreet;e.startMarker.visible=pickingStreet;
    if(pickingStreet){
      e.startRoads=streetNetwork(buildings,neighborhoodDensity(buildings)).roads;
      e.startObstacles=streetObstacles(buildings);
      if(streetStart&&!canWalk(streetStart.point,e.startObstacles))props.current.onStreetPick?.(null);
      drawStreetChoices(e.startPaths,e.startRoads,e.startObstacles);
      e.focus=null;e.renderer.domElement.focus({preventScroll:true});
    }
    e.invalidate();
  },[pickingStreet,buildings]);

  useEffect(()=>{
    const e=engine.current;if(!e)return;disposeGroup(e.startMarker);
    if(pickingStreet&&streetStart)drawStreetStart(e.startMarker,streetStart.point);
    e.invalidate();
  },[pickingStreet,streetStart]);

  useEffect(()=>{
    if(!pickingStreet)return;
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape')props.current.onStreetExit?.();};
    window.addEventListener('keydown',cancel);return()=>window.removeEventListener('keydown',cancel);
  },[pickingStreet]);

  useEffect(()=>{if(streetDraft&&streetView)engine.current?.interactions.begin(streetDraft,preserveStreetDraft);},[streetDraft,streetView,preserveStreetDraft]);

  useEffect(()=>{engine.current?.walk.setPaused(navigationPaused||!pageVisible);},[navigationPaused,pageVisible]);

  useEffect(()=>{
    const e=engine.current,own=buildings.find(b=>b.id===decorationOwner);if(!e||!own)return;
    const saved={position:e.camera.position.clone(),target:e.controls.target.clone(),zoom:e.camera.zoom,up:e.camera.up.clone()};
    const origin=plotPosition(own.x,own.z);e.focus=null;e.controls.enabled=false;
    const target={x:origin.x,z:origin.z};
    e.controls.target.set(target.x,0,target.z);e.camera.up.set(0,0,-1);e.camera.position.set(target.x,280,target.z);e.camera.lookAt(e.controls.target);e.camera.zoom=3;e.camera.updateProjectionMatrix();
    e.outline.selectedObjects=[];e.shadowsDirty=true;e.invalidate(400);e.renderer.domElement.focus({preventScroll:true});
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape')props.current.onDecorationCancel?.();};window.addEventListener('keydown',key);
    return()=>{
      window.removeEventListener('keydown',key);e.camera.up.copy(saved.up);e.camera.position.copy(saved.position);e.controls.target.copy(saved.target);e.camera.zoom=saved.zoom;e.camera.lookAt(saved.target);e.camera.updateProjectionMatrix();e.controls.enabled=true;e.focus=null;e.shadowsDirty=true;e.invalidate(500);
    };
  },[decorationOwner]);

  useEffect(()=>{
    const e=engine.current;if(!e)return;disposeGroup(e.decorationOverlay);
    const own=buildings.find(b=>b.id===decorationOwner);
    if(own)drawDecorationPlacement(e.decorationOverlay,own,decorationDraft,lightsOn);
    e.shadowsDirty=true;e.invalidate();
  },[decorationOwner,decorationDraft,buildings,lightsOn]);


  useEffect(()=>{
    const e=engine.current;if(!e)return;
    const nextDetail=e.walk.enabled?0:detailForZoom(e.camera.zoom,lodEnabled);
    if(nextDetail!==detailRef.current){detailRef.current=nextDetail;setDetail(nextDetail);}
    e.invalidate();
  },[lodEnabled]);

  useEffect(()=>{
    const e=engine.current;if(!e||!placementMode||!placementOrigin)return;
    const position=plotPosition(placementOrigin.x,placementOrigin.z);
    e.focus=new THREE.Vector3(position.x,0,position.z);e.focusZoom=e.camera.zoom;e.resetOrbit=false;e.invalidate();
  },[placementMode,placementOrigin?.x,placementOrigin?.z]);
  useEffect(() => {
    const e = engine.current; if (!e) return;
    e.night = night;
    e.assets.reconcile(buildings.filter(b=>Math.abs(b.x-center.x)<=VIEW_RADIUS&&Math.abs(b.z-center.z)<=VIEW_RADIUS),night,lightsOn,projects,detail,center);
    e.outline.selectedObjects=e.walk.enabled?[]:e.city.children.filter(mesh=>mesh.userData.project && mesh.userData.project===props.current.selected);
    e.shadowsDirty=true;e.invalidate();
  }, [buildings,night,lightsOn,center.x,center.z,projects,detail]);
  useEffect(()=>{
    const e=engine.current;if(!e)return;
    const density=neighborhoodDensity(buildings);
    for(const b of buildings){
      let previous=previousLevels.current.get(b.id);previousLevels.current.set(b.id,b.level);
      if(b.id===ownerId){
        if(!pageVisible)continue;
        try{
          const key=`cities-seen-level-v1:${b.id}`,stored=localStorage.getItem(key);
          if(stored!==null&&Number.isFinite(Number(stored)))previous=Number(stored);
          localStorage.setItem(key,String(b.level));
        }catch{/* Fall back to levels observed during this visit. */}
      }
      if(!pageVisible||previous===undefined||b.level<=previous||Math.abs(b.x-center.x)>VIEW_RADIUS||Math.abs(b.z-center.z)>VIEW_RADIUS)continue;
      if(e.celebrations.children.length<5)e.celebrations.add(createTowerUpgrade(b,density(b.x,b.z),previous));
    }
    if(e.celebrations.children.length)e.invalidate(2500);
  },[buildings,center.x,center.z,ownerId,pageVisible]);
  useEffect(()=>{
    const e=engine.current;if(!e)return;disposeGroup(e.planned);
    if(placementMode)drawPlacementHolograms(e.planned,previews,placementChoice);
    else if(debugScores)drawPlotPreviews(e.planned,previews,buildings);
    e.invalidate();
  },[debugScores,previews,buildings,placementMode,placementChoice]);
  useEffect(()=>{
    const e=engine.current;if(!e)return;disposeGroup(e.labels);
    const resident = buildings.find(b=>b.id===selected);
    if (resident && !streetView && !decorationOwner && !pickingStreet && !placementMode && !debugScores) {
      const position = plotPosition(resident.x,resident.z);
      const form = buildingForm(resident,neighborhoodDensity(buildings)(resident.x,resident.z));
      const anchor = document.createElement('div');
      anchor.className = 'roof-anchor';
      const flag = document.createElement('span');
      if (lastRoof.current===resident.id) anchor.classList.add('is-stationary');
      lastRoof.current=resident.id;
      flag.textContent = '@'+resident.username;
      const level = document.createElement('b');
      level.textContent = String(resident.level);
      flag.insertBefore(level,flag.firstChild);
      anchor.appendChild(flag);
      const label = new CSS2DObject(anchor);
      label.userData.roofResidentId=resident.id;
      label.center.set(.5,1);
      label.position.set(position.x,form.topY+.45,position.z);
      e.labels.add(label);
      const radius=Math.hypot(form.footprint.w,form.footprint.d)*.5+.25;
      const ring=new THREE.Mesh(new THREE.RingGeometry(radius,radius+.085,64),
        new THREE.MeshBasicMaterial({color:'#92fff0',depthWrite:false,transparent:true,opacity:.95}));
      ring.rotation.x=-Math.PI/2;
      ring.position.set(position.x,.2,position.z);
      e.labels.add(ring);
    }
    for(const project of projects){
      if(project.funded>=project.goal)continue;
      if(Math.abs(project.x-center.x)>VIEW_RADIUS||Math.abs(project.z-center.z)>VIEW_RADIUS)continue;
      const element=document.createElement('button');element.className='public-site-label';
      element.textContent=`${project.name} · ${Math.round(project.funded/project.goal*100)}%`;
      element.onclick=()=>props.current.onProject(project.id);element.setAttribute('aria-label',`Open public project ${project.name}`);
      const label=new CSS2DObject(element),position=plotPosition(project.x,project.z);
      label.position.set(position.x,3,position.z);
      const projected=new THREE.Vector3(), viewport=new THREE.Vector2();
      label.onBeforeRender=(_renderer,_scene,camera)=>{
        const width=e.renderer.getSize(viewport).x;
        const x=(projected.copy(label.position).project(camera).x+1)*width/2;
        element.style.visibility=x<0||x>width?'hidden':'';
        // Reserve half the maximum caption width at the screen edges.
        label.center.x=THREE.MathUtils.clamp(.5+(x-THREE.MathUtils.clamp(x,82,width-82))/164,0,1);
      };
      e.labels.add(label);
    }
    if(!debugScores){e.invalidate();return;}
    const scoreAt=neighborhoodScores(buildings);
    for(const b of buildings){
      if(Math.abs(b.x-center.x)>VIEW_RADIUS||Math.abs(b.z-center.z)>VIEW_RADIUS)continue;
      const score=scoreAt(b.x,b.z),element=document.createElement('div');
      element.className=`building-score ${b.id===selected?'is-selected':''}`;
      element.dataset.settlement=tierForLevel(b.level).kind;
      element.textContent=`L${b.level} · T${tierIndex(b.level)+1}\n${b.xp} XP`;
      element.setAttribute('aria-label',`${b.name}: level ${b.level}, tier ${tierIndex(b.level)+1}, ${b.xp} XP, road score ${score.total.toFixed(3)}`);
      const label=new CSS2DObject(element),position=plotPosition(b.x,b.z);
      label.position.set(position.x,buildingForm(b,score.total).topY+.55,position.z);
      e.labels.add(label);
    }
    const next=previews[0];
    if(next){
      const element=document.createElement('div');element.className='building-score plot-preview-label';
      element.textContent=`Next plot · L1 ${tierForLevel(1).name}`;
      element.setAttribute('aria-label',`Next available plot ${next.plan.x}, ${next.plan.z}, ${next.plan.layout} layout, frontage ${next.plan.frontage.key}, predicted score ${next.score.total.toFixed(3)}`);
      const label=new CSS2DObject(element);label.position.set(next.plan.position.x,next.form.topY+.6,next.plan.position.z);e.labels.add(label);
    }
    e.invalidate();
  },[buildings,selected,debugScores,previews,center.x,center.z,projects]);
  useEffect(() => {
    const e = engine.current; if (!e) return;
    e.outline.selectedObjects=e.walk.enabled?[]:e.city.children.filter(mesh=>mesh.userData.project && mesh.userData.project===selected);
    e.invalidate();
  }, [selected,buildings]);
  useLayoutEffect(()=>{engine.current?.syncFraming();},[drawerOpen,streetView,decorationOwner,pickingStreet,placementMode]);
  useEffect(()=>{const e=engine.current;if(e){e.shadowsDirty=true;e.invalidate();}},[lighting]);
  return <div className="scene" ref={host}>{unavailable && <div className="webgl-fallback"><h2>Your city needs WebGL</h2><p>Enable hardware acceleration or open a browser that supports WebGL. You can still use the resident list and building controls.</p></div>}</div>;
});

const DECORATION_GRID_SIZE=.25;
const decorationGridFrames=new WeakMap<Building,ReturnType<typeof buildDecorationGridFrame>>();
function buildDecorationGridFrame(building:Building){
  const plan=plotPlan(building.x,building.z),origin=plan.position,c=Math.cos(plan.rotation),s=Math.sin(plan.rotation);
  const toLocal=(point:{x:number;z:number})=>{const x=point.x-origin.x,z=point.z-origin.z;return {x:x*c-z*s,z:x*s+z*c};};
  const toWorld=(point:{x:number;z:number})=>({x:origin.x+point.x*c+point.z*s,z:origin.z-point.x*s+point.z*c});
  const yard=insetPlotPolygon(plan,DECORATION_ROAD_INSET).map(toLocal),yardMinX=Math.min(...yard.map(p=>p.x)),yardMaxX=Math.max(...yard.map(p=>p.x)),yardMinZ=Math.min(...yard.map(p=>p.z)),yardMaxZ=Math.max(...yard.map(p=>p.z));
  const centerX=(yardMinX+yardMaxX)/2,centerZ=(yardMinZ+yardMaxZ)/2,cells=Math.max(1,Math.floor(Math.min(yardMaxX-yardMinX,yardMaxZ-yardMinZ)/DECORATION_GRID_SIZE)),side=cells*DECORATION_GRID_SIZE,minX=centerX-side/2,maxX=centerX+side/2,minZ=centerZ-side/2,maxZ=centerZ+side/2;
  const foundation=buildingForm(building,1).foundationOutline.map(toLocal),rawMinX=Math.min(...foundation.map(p=>p.x)),rawMaxX=Math.max(...foundation.map(p=>p.x)),rawMinZ=Math.min(...foundation.map(p=>p.z)),rawMaxZ=Math.max(...foundation.map(p=>p.z));
  const lowX=Math.floor((rawMinX-minX)/DECORATION_GRID_SIZE),highX=Math.ceil((rawMaxX-minX)/DECORATION_GRID_SIZE),lowZ=Math.floor((rawMinZ-minZ)/DECORATION_GRID_SIZE),highZ=Math.ceil((rawMaxZ-minZ)/DECORATION_GRID_SIZE),innerCells=Math.max(highX-lowX,highZ-lowZ);
  const fit=(low:number,high:number)=>{let start=low-Math.floor((innerCells-(high-low))/2),end=start+innerCells;if(start<0){end-=start;start=0;}if(end>cells){start-=end-cells;end=cells;}return [start,end] as const;};
  const [innerStartX,innerEndX]=fit(lowX,highX),[innerStartZ,innerEndZ]=fit(lowZ,highZ),innerMinX=minX+innerStartX*DECORATION_GRID_SIZE,innerMaxX=minX+innerEndX*DECORATION_GRID_SIZE,innerMinZ=minZ+innerStartZ*DECORATION_GRID_SIZE,innerMaxZ=minZ+innerEndZ*DECORATION_GRID_SIZE;
  const polygon=(a:number,b:number,c:number,d:number)=>[{x:a,z:c},{x:b,z:c},{x:b,z:d},{x:a,z:d}].map(toWorld);
  return {origin,toLocal,toWorld,cells,minX,maxX,minZ,maxZ,innerMinX,innerMaxX,innerMinZ,innerMaxZ,outer:polygon(minX,maxX,minZ,maxZ),inner:polygon(innerMinX,innerMaxX,innerMinZ,innerMaxZ)};
}
function decorationGridFrame(building:Building){const cached=decorationGridFrames.get(building);if(cached)return cached;const frame=buildDecorationGridFrame(building);decorationGridFrames.set(building,frame);return frame;}
function snapDecorationPoint(building:Building,draft:DecorationDraft,point:{x:number;z:number}){
  const frame=decorationGridFrame(building),local=frame.toLocal(point),footprint=decorationFootprint(building,draft.kind,{x:0,z:0,rotation:draft.rotation}).map(frame.toLocal),footprintMinX=Math.min(...footprint.map(p=>p.x)),footprintMaxX=Math.max(...footprint.map(p=>p.x)),footprintMinZ=Math.min(...footprint.map(p=>p.z)),footprintMaxZ=Math.max(...footprint.map(p=>p.z));
  const minX=frame.minX-footprintMinX,maxX=frame.maxX-footprintMaxX,minZ=frame.minZ-footprintMinZ,maxZ=frame.maxZ-footprintMaxZ;
  const x=Math.max(minX,Math.min(maxX,minX+Math.round((local.x-minX)/DECORATION_GRID_SIZE)*DECORATION_GRID_SIZE)),z=Math.max(minZ,Math.min(maxZ,minZ+Math.round((local.z-minZ)/DECORATION_GRID_SIZE)*DECORATION_GRID_SIZE)),world=frame.toWorld({x,z});
  return {x:Math.round((world.x-frame.origin.x)*10000)/10000,z:Math.round((world.z-frame.origin.z)*10000)/10000};
}

function drawDecorationPlacement(group:THREE.Group,building:Building,draft:DecorationDraft|null,lightsOn:boolean){
  const surface=(polygon:StreetPoint[],height:number,color:string,opacity:number)=>{
    if(polygon.length<3)return;
    const shape=new THREE.Shape(polygon.map(p=>new THREE.Vector2(p.x,-p.z))),geometry=new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI/2);
    const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,transparent:opacity<1,opacity,side:THREE.DoubleSide,depthWrite:false}));mesh.position.y=height;mesh.renderOrder=2;group.add(mesh);
    const line=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(polygon.map(p=>new THREE.Vector3(p.x,height+.002,p.z))),new THREE.LineBasicMaterial({color}));line.renderOrder=3;group.add(line);
  };
  const frame=decorationGridFrame(building),minor:number[]=[],major:number[]=[];
  surface(frame.outer,.145,'#8bbd80',.2);surface(frame.inner,.166,'#586a70',.58);
  const addSegment=(from:{x:number;z:number},to:{x:number;z:number},isMajor:boolean)=>{const a=frame.toWorld(from),b=frame.toWorld(to);(isMajor?major:minor).push(a.x,.164,a.z,b.x,.164,b.z);};
  for(let i=1;i<frame.cells;i++){
    const x=frame.minX+i*DECORATION_GRID_SIZE,z=frame.minZ+i*DECORATION_GRID_SIZE,isMajor=i%4===0;
    if(x>=frame.innerMinX&&x<=frame.innerMaxX){addSegment({x,z:frame.minZ},{x,z:frame.innerMinZ},isMajor);addSegment({x,z:frame.innerMaxZ},{x,z:frame.maxZ},isMajor);}
    else addSegment({x,z:frame.minZ},{x,z:frame.maxZ},isMajor);
    if(z>=frame.innerMinZ&&z<=frame.innerMaxZ){addSegment({x:frame.minX,z},{x:frame.innerMinX,z},isMajor);addSegment({x:frame.innerMaxX,z},{x:frame.maxX,z},isMajor);}
    else addSegment({x:frame.minX,z},{x:frame.maxX,z},isMajor);
  }
  const drawGrid=(positions:number[],color:string,opacity:number)=>{if(!positions.length)return;const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));const lines=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color,transparent:true,opacity,depthWrite:false}));lines.renderOrder=3;group.add(lines);};
  drawGrid(minor,'#6aa5b8',.38);drawGrid(major,'#3f8299',.72);
  if(!draft)return;
  if(draft.kind==='base_shop')for(const slot of baseShopSlots(building))surface(decorationFootprint(building,draft.kind,slot),slot.y+.03,placementError(building,draft.kind,slot,draft.id)?'#c88075':'#438e6c',.8);
  if(draft.x===null||draft.z===null)return;
  const position={x:draft.x,z:draft.z,rotation:draft.rotation},error=placementError(building,draft.kind,position,draft.id),color=error?'#c88075':'#438e6c';
  surface(decorationFootprint(building,draft.kind,position),.18,color,.65);
  const origin=plotPosition(building.x,building.z),preview=new THREE.Group(),attachment=draft.kind==='base_shop'?shopAttachment(building,position):null;preview.position.set(origin.x+draft.x,attachment?.y??.19,origin.z+draft.z);preview.rotation.y=attachment?.angle??draft.rotation*Math.PI/2;group.add(preview);
  const material=new THREE.MeshStandardMaterial({color,transparent:true,opacity:.7,roughness:1});
  const box=(parent:THREE.Group,x:number,y:number,z:number,w:number,h:number,d:number)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);parent.add(mesh);return mesh;};
  decorationModel(preview,draft.kind,lightsOn,box,()=>material);
}

function drawStreetChoices(group:THREE.Group,roads:ReturnType<typeof streetNetwork>['roads'],obstacles:StreetPoint[][]){
  const segments:{x:number;z:number;length:number;angle:number}[]=[];
  for(const road of roads.values()){
    const [a,b]=road.points,length=Math.hypot(b.x-a.x,b.z-a.z),count=Math.max(1,Math.ceil(length/.3));
    for(let i=0;i<count;i++){
      const start={x:a.x+(b.x-a.x)*i/count,z:a.z+(b.z-a.z)*i/count};
      const end={x:a.x+(b.x-a.x)*(i+1)/count,z:a.z+(b.z-a.z)*(i+1)/count};
      const middle={x:(start.x+end.x)/2,z:(start.z+end.z)/2};
      if(canWalk(start,obstacles)&&canWalk(middle,obstacles)&&canWalk(end,obstacles))segments.push({...middle,length:length/count,angle:Math.atan2(b.x-a.x,b.z-a.z)});
    }
  }
  const geometry=new THREE.BoxGeometry(.16,.008,1);
  const mesh=new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial({color:'#258bda',transparent:true,opacity:.88,depthWrite:false}),segments.length);
  const transform=new THREE.Object3D();
  segments.forEach((segment,i)=>{transform.position.set(segment.x,.145,segment.z);transform.rotation.y=segment.angle;transform.scale.set(1,1,segment.length+.008);transform.updateMatrix();mesh.setMatrixAt(i,transform.matrix);});
  mesh.computeBoundingSphere();group.add(mesh);
}
function drawStreetStart(group:THREE.Group,point:StreetPoint){
  group.position.set(point.x,.15,point.z);
  const material=new THREE.MeshBasicMaterial({color:'#258bda',depthTest:false});
  const ring=new THREE.Mesh(new THREE.RingGeometry(.28,.39,32),material);ring.rotation.x=-Math.PI/2;ring.renderOrder=5;group.add(ring);
  const pin=new THREE.Mesh(new THREE.ConeGeometry(.24,.6,16),material);pin.rotation.z=Math.PI;pin.position.y=.6;pin.renderOrder=5;group.add(pin);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.22,16,12),new THREE.MeshBasicMaterial({color:'#ffd36d',depthTest:false}));head.position.y=1.1;head.renderOrder=5;group.add(head);
}

function drawPlacementHolograms(group:THREE.Group,previews:PlotPreview[],selected:string|null){
  for(const {plan} of previews){
    const key=`${plan.x},${plan.z}`,active=key===selected;
    const color=active?'#238bff':'#71d5fa',height=active ? 7 : 5,bottom=.16;
    // The ground footprint and every wall follow the actual parcel boundary.
    const shape=new THREE.Shape(plan.corners.map(p=>new THREE.Vector2(p.x,-p.z)));
    const floorMaterial=new THREE.MeshBasicMaterial({color,transparent:true,opacity:active ? .28 : .12,depthWrite:false,side:THREE.DoubleSide});
    const floor=new THREE.Mesh(new THREE.ShapeGeometry(shape),floorMaterial);
    floor.rotation.x=-Math.PI/2;floor.position.y=bottom;
    floor.userData={placement:key,selectedPlacement:active,pulseOpacity:floorMaterial.opacity};group.add(floor);
    const vertices:number[]=[],uvs:number[]=[],boundary:number[]=[];
    plan.corners.forEach((a,i)=>{
      const b=plan.corners[(i+1)%plan.corners.length];
      vertices.push(a.x,bottom,a.z,b.x,bottom,b.z,b.x,bottom+height,b.z,
        a.x,bottom,a.z,b.x,bottom+height,b.z,a.x,bottom+height,a.z);
      uvs.push(0,0,1,0,1,1,0,0,1,1,0,1);
      boundary.push(a.x,bottom,a.z,b.x,bottom,b.z);
    });
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    const wallMaterial=new THREE.ShaderMaterial({
      uniforms:{color:{value:new THREE.Color(color)},strength:{value:active ? .8 : .55},pulse:{value:1}},
      vertexShader:'varying float wallHeight; void main(){wallHeight=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:'uniform vec3 color; uniform float strength; uniform float pulse; varying float wallHeight; void main(){float fade=pow(1.0-wallHeight,1.6); gl_FragColor=vec4(color,strength*fade*pulse);}',
      transparent:true,depthWrite:false,side:THREE.DoubleSide,
    });
    const walls=new THREE.Mesh(geometry,wallMaterial);walls.userData={placement:key,selectedPlacement:active};group.add(walls);
    const outlineGeometry=new THREE.BufferGeometry();outlineGeometry.setAttribute('position',new THREE.Float32BufferAttribute(boundary,3));
    const outlineMaterial=new THREE.LineBasicMaterial({color,transparent:true,opacity:active ? 1 : .75,depthWrite:false});
    const outline=new THREE.LineSegments(outlineGeometry,outlineMaterial);
    outline.userData={pulseOpacity:outlineMaterial.opacity,selectedPlacement:active};group.add(outline);
  }
}

function drawPlotPreviews(group:THREE.Group,previews:PlotPreview[],buildings:Building[]){
  const material=new THREE.LineBasicMaterial({color:'#a4d9df',transparent:true,opacity:.6,depthWrite:false});
  const vertices:number[]=[];
  const line=(a:THREE.Vector3,b:THREE.Vector3)=>vertices.push(...a.toArray(),...b.toArray());
  const densityAt=neighborhoodDensity(buildings),actual=streetNetwork(buildings,densityAt),shown=new Set<string>(),shownNodes=new Set<string>();
  const obstacles=roadObstacles(buildings,densityAt),edges=new Map<string,{a:GroundPoint;b:GroundPoint;count:number}>();
  const outlineSurface=(polygon:GroundPoint[])=>{
    for(const piece of clearRoadSurface(polygon,obstacles))piece.forEach((a,i)=>{
      const b=piece[(i+1)%piece.length],key=[`${a.x.toFixed(5)},${a.z.toFixed(5)}`,`${b.x.toFixed(5)},${b.z.toFixed(5)}`].sort().join(':');
      const previous=edges.get(key);if(previous)previous.count++;else edges.set(key,{a,b,count:1});
    });
  };
  const groundLine=(a:GroundPoint,b:GroundPoint)=>line(new THREE.Vector3(a.x,.135,a.z),new THREE.Vector3(b.x,.135,b.z));
  for(const {plan,form,streets,junctions} of previews){
    for(const road of streets){
      if(shown.has(road.key)||actual.roads.has(road.key))continue;shown.add(road.key);
      const [a,b]=road.points,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),nx=-dz/length,nz=dx/length;
      for(let step=0;step<8;step++){
        const at=(t:number,sign:number)=>{const score=streetDensity(road,t),radius=(roadWidth(score)+roadShoulder(score))/2;return {x:a.x+dx*t+nx*radius*sign,z:a.z+dz*t+nz*radius*sign};};
        outlineSurface([at(step/8,1),at(step/8,-1),at((step+1)/8,-1),at((step+1)/8,1)]);
      }
    }
    for(const node of junctions){
      if(node.cap===false||shownNodes.has(node.key)||actual.junctions.has(node.key))continue;shownNodes.add(node.key);
      const radius=(node.turnRadius||0)+(roadWidth(node.density)+roadShoulder(node.density))/2+.035;
      const points=Array.from({length:12},(_,i)=>({x:node.position.x+Math.cos(i/12*Math.PI*2)*radius,z:node.position.z+Math.sin(i/12*Math.PI*2)*radius}));
      outlineSurface(points);
    }
    const rotate=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z).applyAxisAngle(new THREE.Vector3(0,1,0),plan.rotation).add(new THREE.Vector3(plan.position.x,0,plan.position.z));
    const {w,d}=form.footprint;
    const corners=[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]];
    for(let i=0;i<4;i++){
      const [x,z]=corners[i],[nx,nz]=corners[(i+1)%4];
      line(rotate(x,form.baseY,z),rotate(nx,form.baseY,nz));
      line(rotate(x,form.baseY+form.height,z),rotate(nx,form.baseY+form.height,nz));
      line(rotate(x,form.baseY,z),rotate(x,form.baseY+form.height,z));

    }
    plan.corners.forEach((a,i)=>groundLine(a,plan.corners[(i+1)%plan.corners.length]));
    // Entrance arrow makes opposite-facing homes distinguishable in a top view.
    const end=Math.max(d/2+.4,plan.frontage.distance-.4);
    line(rotate(0,.15,d/2),rotate(0,.15,end));
    line(rotate(-.23,.15,end-.28),rotate(0,.15,end));line(rotate(.23,.15,end-.28),rotate(0,.15,end));
  }
  for(const {a,b,count} of edges.values())if(count===1)groundLine(a,b);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  group.add(new THREE.LineSegments(geometry,material));
}
