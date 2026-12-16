import * as THREE from "../vendor/three.module.js";
import {
  createSharedMaterials,
  loadFacadeArrayTexture,
  buildChunkMeshGroup,
  createChunkBuildTask,
  pointInRing2D,
  subdivideTriangles2D,
  finalizeAndReleaseGeometry,
  assembleChunkFromWorkerPayload,
  meshFromWorkerPayload,
} from "./chunk_builder.js";
import {
  initBeijingDem,
  initGlobalDem,
  getBeijingDemState,
  getBeijingTerrainElevation,
  getChunkTerrainMeshElevation,
  getHorizonTerrainMeshElevation,
  buildGlobalHorizonTerrain,
  updateGlobalHorizonTerrainCutout,
  createAtmosphericSkyDome,
  createHorizonSkirtMesh,
  applyHorizonGroundAsync, // [ground]
} from "./environment.js";
import {
  LANDMARKS_40,
  buildAllLandmarksGeometryArrays,
} from "./landmarks_40.js";
import {
  VEHICLE_SPECS,
  createVehicleModel,
  createPlayerAvatarModel,
  createHelicopterModel,
  updateEntityNitroVfx,
  TrafficManager,
} from "./entities.js";
import { RoadNavigator } from "./navigation.js";
import { CityTraffic } from "./features/city_traffic.js"; // [feature/traffic]
import { CAR_TYPES } from "./features/traffic_models.js"; // [feature/vehicles]
import { playVehicleHornOrSiren, stopVehicleSirenAudio, showVehicleToast } from "./features/vehicles.js"; // [feature/vehicles]
import { VegetationSystem } from "./features/vegetation.js"; // [feature/vegetation]
import { SURFACE_UNIFORMS } from "./features/surfaces.js";
import { createWaterwayMaterial } from "./features/waterways.js"; // [terrain-roads]
import { MapSystem } from "./map_modal.js";
import { StreetFeatures } from "./features/street_furniture.js"; // [feature/street]
import { StreetDetail } from "./features/street_detail.js"; // [feature/street-detail]
import { PlacesSystem } from "./features/places.js"; // feature/places
import { AirlinerSystem } from "./features/airliner_system.js";
import { AIRLINER_LIVERIES } from "./features/airliner_models.js";
import { VenueRides } from "./features/venue_rides.js"; // [venues]
import { PoiVenueSystem } from "./features/poi_venue_system.js"; // [venues-poi]
import { PlacesInfo } from "./features/places_info/index.js"; // places-info
import { HeliFlight } from "./features/heli_flight.js"; // feature/heli-gta
import { KaijuMode } from "./features/kaiju/kaiju_mode.js"; // [kaiju]
import { getWeaponSfx } from "./features/weapon_sfx.js";
import { NitroFx } from "./features/nitro_fx.js"; // [nitro-fx]
import { FullscreenToggle } from "./features/fullscreen.js"; // feature/fullscreen
import { RailTransit } from "./features/rail_transit.js"; // [feature/rail-transit]
import { initWalkerWeapons } from "./features/walker_weapons.js";
import { initWeaponPickups } from "./features/weapon_pickups.js"; // [weapon-pickups]
import { ParkedCars, findDriveSpawn, findHeliSpawn } from "./features/parked_cars.js"; // [parked-cars]
import { updateVehicleDriver } from "./features/drivers.js"; // [drivers]
import {
  getLang,
  setLang,
  onLanguageChange,
  t,
  getVehicleName,
  getBookmarkText,
  translateRoadName,
  translateCityName,
  applyDomTranslations,
} from "./i18n.js";
import {
  createWorldOrigin,
  BEIJING_DEFAULT_ORIGIN,
  QUICK_WORLD_DESTINATIONS,
  fetchGlobalChunkData,
  setTileCacheLimit,
  buildGlobalOverviewFromTiles,
  searchAddress,
  dedupeSearchResults,
} from "./global_tiles.js";

// Smooth directional shadow frustum edge fade
if (THREE.ShaderChunk && THREE.ShaderChunk.shadowmap_pars_fragment) {
  THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
    "\t\t}\n\t\treturn shadow;\n\t}",
    "\t\t\tvec2 edgeDist = abs( shadowCoord.xy - vec2( 0.5 ) );\n\t\t\tfloat edgeFade = smoothstep( 0.495, 0.33, max( edgeDist.x, edgeDist.y ) );\n\t\t\tshadow = mix( 1.0, shadow, edgeFade );\n\t\t}\n\t\treturn shadow;\n\t}"
  );
}

import { initAtmosphere } from "./features/atmosphere.js"; // feature/atmosphere
import { initLiveSky } from "./features/live_sky.js"; // [live-sky-weather]
import { initLiveWeather } from "./features/live_weather.js"; // [live-sky-weather]
import { initAurora } from "./features/aurora.js"; // [aurora]
import { initSeaState } from "./features/sea_state.js"; // [sea-state]
import { initSatellites } from "./features/satellites.js"; // [satellites]
import { ReflectionProbe } from "./features/reflection_probe.js"; // [hero-vehicles]
import { WaterPhysics } from "./features/water_physics.js"; // fix/water
import { BuildingCollision } from "./features/building_collision.js"; // fix/water
import { Maritime } from "./features/maritime/maritime.js"; // [feature/ferries-ships]
import { LandmarkSystem } from "./features/landmarks/landmark_system.js"; // feature/famous-landmarks
import { sampleRoadSurfaceIndexed, sampleBridgeUndersideAt, sampleTunnelCorridorAt } from "./features/road_grid.js"; // fix/water
import { TouchControls, isTouchDevice } from "./features/touch_controls.js"; // mobile
import { QUALITY, QualityManager } from "./features/quality.js"; // [ui-mobile] graphics tiers + governor
import { HudLayout } from "./features/hud_layout.js"; // [ui-mobile] top bar fit
import { ControlsHint, KEY, keyCaps } from "./features/controls.js"; // one table of actions and keys: hints, tooltips, one-shot bindings
import { ModeMenu } from "./features/mode_menu.js";
import { Carjack } from "./features/carjack.js"; // [polish] GTA-style carjacking
import { PropertyInspector } from "./features/property_inspector.js"; // [feature/property-inspector]
import { getSignalPhase } from "./features/signals.js";
import { SpaceLaunchSystem } from "./features/space_launch_system.js"; // [feature/space-launch]
import { AmbientAudio } from "./features/ambient_audio.js";
import { ScenicTourAndChallenges, SCENIC_STOPS } from "./features/scenic_tour.js";
import { WildlifeSystem } from "./features/wildlife.js";
const CHUNK_SIZE = 1000;
const HALF_WORLD = 20000;
const GRID_DIM = 40;
// Phones get a 3x3 streaming zone: a 5x5 one needs well over a gigabyte, more than mobile browsers allow a tab.
const TOUCH_UI = isTouchDevice();
const LOAD_RADIUS = TOUCH_UI || QUALITY.tier === "low" ? 1 : 2; // [ui-mobile] Low also streams 3x3;   // 5x5 chunks = 25 km^2 active streaming zone (3x3 on touch devices)
// [perf] Distant 3D City Skyline: retain or stream mass-only building hulls in an outer skyline ring (radius 3 on high tier)
const SKYLINE_RADIUS = QUALITY.tier === "high" && !TOUCH_UI ? 3 : (TOUCH_UI || QUALITY.tier === "low" ? 1 : 2);
const UNLOAD_DIST = SKYLINE_RADIUS + 0.8;
// [perf] Building detail per chunk (see computeChunkWorkerPayload): none above this altitude (buildings are
// hidden above 600 m), full detail for the chunks right around the player, massing only for the rest.
const BLDG_BUILD_MAX_ALT = 900;
const BLDG_FINE_BUILD_M = 600; // fine detail is built for chunks whose edge is this close to the player ...
const BLDG_FINE_DROP_M = 900; // ... and freed again past this
// One worker. Two were tried: in Midtown Manhattan the page then crashed now and then with a V8 out-of-memory,
// because the page and all its workers share one 4 GB JS heap cage and each isolate only collects its own
// garbage. The pool below works with more once chunk builds allocate less on the JS heap.
const CHUNK_WORKERS = 1;
const BLDG_STAGE_BYTES = 6 * 1048576; // building geometry handed to the GPU per frame
const TILE_CACHE_LIMIT = TOUCH_UI ? 12 : 24; // decoded vector tiles kept per thread (global_tiles.js)
setTileCacheLimit(TILE_CACHE_LIMIT);
const CHUNK_TIMEOUT_MS = 60000; // a worker that has not answered a chunk request for this long is treated as hung
// Per-frame subsystem calls made by _frame(). Each is wrapped (see _guardFrameSteps) so that one which
// keeps throwing is logged and switched off instead of stopping every frame before it is drawn.
const FRAME_STEPS = [
  "kaiju.update", "kaiju.postCamera", "walkerWeapons.update", "weaponPickups.update", "parkedCars.update",
  "carjack.update", "propertyInspector.update", "spaceLaunch.update", "quality.update", "nitroFx.update",
  "collision.applyCameraShake", "atmosphere.update", "traffic.update", "maritime.update", "streetFeatures.update",
  "streetDetail.update", "vegetation.update", "places.update", "airliner.updateAmbient", "railTransit.update",
  "liveSky.update", "liveWeather.update", "aurora.update", "seaState.update", "satellites.update",
  "reflections.update", "venueRides.update", "poiVenues.update", "placesInfo.update", "landmarks.update",
  "scenicTour.update", "wildlife.update", "mapSystem.updateMinimap",
].map((step) => step.split("."));

// Shown when the WebGL context is lost (GPU reset, driver crash, too many tabs). The scene does not survive
// a restored context here (rendering throws afterwards), so the message stays until the player reloads.
function showGraphicsLost() {
  let el = document.getElementById("gfx-lost");
  if (!el) {
    el = document.createElement("div");
    el.id = "gfx-lost";
    el.setAttribute("role", "alert");
    el.style.cssText =
      "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:100000;display:flex;gap:14px;" +
      "align-items:center;padding:14px 18px;border-radius:10px;background:rgba(12,16,24,.94);color:#fff;" +
      "font:15px system-ui,sans-serif";
    const text = document.createElement("span");
    text.textContent = "The graphics stopped working.";
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "Reload";
    reload.style.cssText = "padding:6px 14px;border:0;border-radius:6px;background:#fff;color:#000;font:inherit;cursor:pointer";
    reload.onclick = () => location.reload();
    el.append(text, reload);
    document.body.appendChild(el);
  }
}

const TIME_PRESET_ORDER = ["noon", "sunset", "night", "overcast"];
const TAIL_LAMP_RUN_COLOR = new THREE.Color(0x8c141c);
const TAIL_LAMP_BRAKE_COLOR = new THREE.Color(0xff2233);
const MAX_SKID_QUADS = 240;
const SKID_MIN_STEP = 0.45;
const SKID_HALF_WIDTH = 0.14;
const MAX_SMOKE = 24;
const SMOKE_LIFE = 0.65;

// [integration perf] Beijing skyline LOD as one InstancedMesh per ~5 km tile (frustum culling), behind the
// single-InstancedMesh API the horizon code uses (setMatrixAt / setColorAt / instanceMatrix.needsUpdate).
class SkylineTiles extends THREE.Group {
  constructor(geom, material, ranges, total) {
    super();
    this._geom = geom;
    this.material = material;
    this.tiles = [];
    this.tileOf = new Uint16Array(total);
    ranges.forEach(([s, e], ti) => {
      const m = new THREE.InstancedMesh(geom, material, e - s);
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.start = s;
      this.tiles.push(m);
      this.add(m);
      this.tileOf.fill(ti, s, e);
    });
    const tiles = this.tiles;
    this.instanceMatrix = {
      set needsUpdate(v) {
        if (!v) return;
        for (const m of tiles) if (m.userData.dirty) { m.instanceMatrix.needsUpdate = true; m.userData.dirty = false; }
      },
    };
    this.instanceColor = {
      set needsUpdate(v) {
        if (v) for (const m of tiles) if (m.instanceColor) m.instanceColor.needsUpdate = true;
      },
    };
  }
  get geometry() { return this._geom; }
  setMatrixAt(i, mat) {
    const m = this.tiles[this.tileOf[i]];
    m.setMatrixAt(i - m.userData.start, mat);
    m.userData.dirty = true;
  }
  setColorAt(i, c) {
    const m = this.tiles[this.tileOf[i]];
    m.setColorAt(i - m.userData.start, c);
  }
  // Call once after the initial fill (hidden instances later move to y=-5000 and must not grow the bounds).
  computeTileBounds() { for (const m of this.tiles) m.computeBoundingSphere(); }
}

function _createRendererWithFallback(initialCanvas) {
  let canvas = initialCanvas;
  const attempts = [
    {
      name: "high-performance",
      getOpts: () => ({
        canvas,
        antialias: QUALITY.tier !== "low",
        logarithmicDepthBuffer: false,
        powerPreference: "high-performance",
      }),
    },
    {
      name: "default",
      getOpts: () => ({
        canvas,
        antialias: false,
        logarithmicDepthBuffer: false,
        powerPreference: "default",
        failIfMajorPerformanceCaveat: false,
      }),
    },
    {
      name: "low-power",
      getOpts: () => ({
        canvas,
        antialias: false,
        depth: true,
        stencil: false,
        alpha: false,
        powerPreference: "low-power",
        failIfMajorPerformanceCaveat: false,
      }),
    },
    {
      name: "minimal",
      getOpts: () => ({
        canvas,
      }),
    },
  ];

  let lastError = null;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (i > 0) {
      const fresh = canvas.cloneNode(false);
      canvas.parentNode?.replaceChild(fresh, canvas);
      canvas = fresh;
    }
    try {
      const renderer = new THREE.WebGLRenderer(attempt.getOpts());
      canvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        console.warn("[WebGL] Context lost; prevented default");
        showGraphicsLost();
      }, false);
      return { renderer, canvas };
    } catch (err) {
      lastError = err;
      console.warn(`[WebGL] Fallback attempt ${i + 1} (${attempt.name}) failed:`, err);
    }
  }
  throw lastError || new Error("Error creating WebGL context.");
}

class WorldExplorerApp {
  constructor() {
    const initialCanvas = document.getElementById("webgl-canvas");
    const { renderer, canvas } = _createRendererWithFallback(initialCanvas);
    this.canvas = canvas;
    this.renderer = renderer;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY.dprCap)); // [ui-mobile] cap per tier (QualityManager owns it after this)
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Program validation (getProgramInfoLog etc.) stalls on every new shader; ?shaderdebug turns it back on.
    this.renderer.debug.checkShaderErrors = /[?&]shaderdebug\b/.test(window.location.search);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ec5e5);
    this.scene.fog = new THREE.FogExp2(0xbfd8ec, 0.00010);

    this.camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / window.innerHeight,
      1.5,
      135000
    );

    this.skyDome = createAtmosphericSkyDome();
    this.scene.add(this.skyDome.mesh);
    this.horizonSkirtMesh = createHorizonSkirtMesh(this.skyDome.uniforms);
    this.scene.add(this.horizonSkirtMesh);
    this.fsd = {
      active: false,
      destX: 0,
      destZ: 0,
      label: "",
      beaconMesh: null,
      stuckTimer: 0,
      reverseTimer: 0,
      reverseSteer: 1,
    };

    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xe2f1ff, 0x687064, 0.95);
    this.scene.add(this.hemiLight);

    this.sunOffset = new THREE.Vector3(380, 680, 340);
    this.sunDir = this.sunOffset.clone().normalize();
    this.sunLight = new THREE.DirectionalLight(0xfff4dc, 1.55);
    this.sunLight.position.copy(this.sunOffset);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 50;
    this.sunLight.shadow.camera.far = 5500;
    this.currentShadowBounds = 550;
    this._lastShadowFocusX = 1e9;
    this._lastShadowFocusZ = 1e9;
    this.sunLight.shadow.camera.left = -this.currentShadowBounds;
    this.sunLight.shadow.camera.right = this.currentShadowBounds;
    this.sunLight.shadow.camera.top = this.currentShadowBounds;
    this.sunLight.shadow.camera.bottom = -this.currentShadowBounds;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.85;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.playerLight = new THREE.PointLight(0xffe9c4, 0.0, 42, 1.35);
    this.scene.add(this.playerLight);

    this.mats = createSharedMaterials();
    this.streetFeatures = new StreetFeatures(this.scene, this.mats); // [feature/street]
    this.vegetation = new VegetationSystem(this.scene, this.mats); // [feature/vegetation] instanced trees + landcoverMat
    this.mats.waterwayMat = createWaterwayMaterial(); // [terrain-roads] flowing rivers/streams
    this.streetDetail = new StreetDetail(this.scene, this.streetFeatures, this.vegetation); // [feature/street-detail] real OSM trees/lamps/signals/...
    this.chunksRoot = new THREE.Group();
    this.scene.add(this.chunksRoot);

    this.horizonRoot = new THREE.Group();
    this.scene.add(this.horizonRoot);

    this.worldOrigin = {
      ...BEIJING_DEFAULT_ORIGIN,
      isBeijing: true,
      name: "Beijing, CN",
    };
    this.currentCityName = "Beijing, CN";
    this.currentRoadName = "Chang'an Ave";
    this.currentLayer = 0;
    this.timePresetIdx = 0;
    this.atmosphere = initAtmosphere(this); // feature/atmosphere: day/night cycle + weather + water
    this.teleportGeneration = 0;

    this.loadedChunks = new Map();
    this.pendingChunks = new Set();
    this.buildQueue = new Map();
    this.readyWorkerPayloads = [];
    this._stagedChunks = []; // [perf] chunks whose building meshes are still being handed to the GPU
    this._warmMeshes = [];
    this.workerCallbacks = new Map();
    this._chunkRetry = new Map(); // key -> { genId, n, at }: failed chunks and when to ask for them again
    this.chunkWorker = null;
    this._initChunkWorker();
    this.horizonCutoutDirty = false;
    this.layerVisibility = {
      buildings: true,
      markings: true,
      bridges: true,
      facilities: true,
      railways: true,
    };

    // Player & Vehicle state — start on the street in Drive Mode (GT Coupe) with sleek low chase camera
    this.mode = "drive";      // 'drive' | 'walk' | 'helicopter'
    this.camMode = "chase";   // 'chase' | 'topdown' | 'street'
    this.vehicleIdx = 2;      // GT Coupe ('supercar')

    this.pos = new THREE.Vector3(-260, 0.35, 265);
    this.yaw = Math.PI * 0.5;
    this.speed = 0;
    this.steerAngle = 0;
    this._driveLatVel = 0;
    this._driveDriftSlip = 0;
    if (this.vehicleMesh?.userData?.chassis) this.vehicleMesh.userData.chassis.rotation.y = 0;
    this._driveLatVel = 0;
    this._driveDriftSlip = 0;

    this.camYaw = this.yaw;
    this.camYawOffset = 0;
    this.camPitch = 0.20;
    this.camPivot = this.pos.clone();
    this._camPivotInit = false;
    this._camPivotH = null;
    this._camDist = null;
    this._camLookAhead = null;
    this._camLatLead = 0;
    this._camBank = 0;
    this.walkVelY = 0;
    this.heliSpeed = 0;
    this.heliStrafeSpeed = 0;
    this.heliVelY = 0;
    this.heliLanded = false;
    this.heliAutoLanding = false;
    this.parkedHeli = null;
    this.isGrounded = true;
    this.lastMouseOrbitTime = 0;
    this.topDownHeight = 145;
    this.camZoom = 0.88;
    this.freeCamPos = new THREE.Vector3(-260, 150, 360);
    this.freeCamYaw = Math.PI;
    this.freeCamPitch = -0.35;
    this.nitroLocked = false;
    this.nitroActive = false;
    this.vfxTime = 0;

    this.vehicleMesh = createVehicleModel(VEHICLE_SPECS[this.vehicleIdx].id, { hero: true });
    this.vehicleMesh.visible = true;
    this.vehicleMesh.position.copy(this.pos);
    this.vehicleMesh.rotation.y = this.yaw;
    this.scene.add(this.vehicleMesh);
    this._initDriftAndBrakeVfx();
    this.parkedCars = new ParkedCars(this); // [parked-cars] cars you got out of stay where you left them
    this.carjack = new Carjack(this); // [polish]

    this.avatarMesh = createPlayerAvatarModel();
    this.avatarMesh.visible = false;
    this.scene.add(this.avatarMesh);
    this.walker = this.avatarMesh;
    this.createVehicleModel = createVehicleModel;
    this.walkerWeapons = initWalkerWeapons(this);
    this.weaponPickups = initWeaponPickups(this); // [weapon-pickups]

    this.heliMesh = createHelicopterModel();
    this.heli = null; // feature/heli-gta: created once scene/camera exist (see _ensureHeli)
    this.heliMesh.visible = false;
    this.heliMesh.position.copy(this.pos);
    this.heliMesh.rotation.y = this.yaw;
    this.scene.add(this.heliMesh);

    this.water = new WaterPhysics(this); // fix/water
    this.collision = new BuildingCollision(this); // fix/water
    this.landmarks = new LandmarkSystem(this); // feature/famous-landmarks

    this.traffic = new CityTraffic(this); // [feature/traffic] replaces TrafficManager (any city, pedestrians, signals)
    this.cityTraffic = this.traffic;
    this.maritime = new Maritime(this); // [feature/ferries-ships] piers, ferries, ships
    this._punchTimer = 0;
    this._punchDuration = 0.32;
    this._punchHand = "L";
    this.fullscreen = new FullscreenToggle(); // feature/fullscreen: before KaijuMode so Shift+F wins its capture listener
    this.kaiju = new KaijuMode(this); // [kaiju]
    this.navigator = new RoadNavigator(this.scene);

    this.keys = new Set();
    this.clock = new THREE.Clock();
    this.walkAnimTime = 0;

    this._bindInputs();
    this.touchControls = new TouchControls(this); // mobile: joystick + action buttons (no-op on desktop)
    this.quality = new QualityManager(this); // [ui-mobile] window.app.quality
    this.hudLayout = new HudLayout(); // [ui-mobile]
    this._bindHudControls();

    applyDomTranslations();
    this._updateModeAndCamBadges();
    onLanguageChange(() => {
      this._refreshLocalizedUi();
    });
  }

  // Chunk builds run on a pool of CHUNK_WORKERS workers (each has its own tile cache and DEM copy).
  _initChunkWorker() {
    this.workerReady = false;
    this.chunkWorkers = [];
    this.chunkWorker = null; // first live worker; null = build on the main thread
    this._demGen = 0;
    try {
      const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
      const workerUrl = window.__CHUNK_WORKER_BLOB_URL__ || (isHttp ? "src/chunk_worker.js?v=20261216_r1" : null);
      if (!workerUrl) return;
      const opts = window.__CHUNK_WORKER_BLOB_URL__ ? undefined : { type: "module" };
      for (let i = 0; i < CHUNK_WORKERS; i++) {
        const w = new Worker(workerUrl, opts);
        const slot = { worker: w, keys: new Set(), demGen: -1 };
        w.onmessage = (e) => this._onChunkWorkerMessage(slot, e.data);
        w.onerror = (e) => this._onChunkWorkerFailed(slot, e?.message || "error");
        this.chunkWorkers.push(slot);
      }
      this.chunkWorker = this.chunkWorkers[0]?.worker || null;
    } catch {
      this.workerReady = false;
      if (!this.chunkWorkers.length) this.chunkWorker = null;
    }
  }

  _onChunkWorkerMessage(slot, msg) {
    if (!msg) return;
    if (msg.type === "demReady") {
      this.workerReady = true;
      if (msg.gen === this._demGen) slot.demGen = msg.gen;
      if (this._onWorkerDemReady) this._onWorkerDemReady();
      return;
    }
    if (msg.type === "chunkBuilt" || msg.type === "chunkError") {
      slot.keys.delete(msg.key);
      const cb = this.workerCallbacks.get(msg.key);
      if (cb) {
        this.workerCallbacks.delete(msg.key);
        cb(msg.type === "chunkBuilt" ? msg.payload : null);
      }
    }
  }

  /**
   * The chunk worker died or stopped answering: fail the chunks it owed (they are asked for again, see
   * _chunkFailed), build on the main thread meanwhile, and start a fresh worker (three times at most).
   */
  _onChunkWorkerFailed(slot, reason) {
    const i = this.chunkWorkers.indexOf(slot);
    if (i < 0) return;
    this.chunkWorkers.splice(i, 1);
    const worker = slot.worker;
    worker.onmessage = worker.onerror = null;
    try { worker.terminate(); } catch {}
    this.chunkWorker = this.chunkWorkers.length ? this.chunkWorkers[0].worker : null;
    if (!this.chunkWorker) this.workerReady = false;
    if (this._onWorkerDemReady) {
      this._onWorkerDemReady();
      this._onWorkerDemReady = null;
    }
    const owedKeys = [...slot.keys];
    slot.keys.clear();
    for (const key of owedKeys) {
      const cb = this.workerCallbacks.get(key);
      if (cb) {
        this.workerCallbacks.delete(key);
        cb(null);
      }
    }
    this._workerRestarts = (this._workerRestarts || 0) + 1;
    const restart = this._workerRestarts <= 3;
    console.warn(`[chunks] worker failed (${reason}); retrying ${owedKeys.length} chunk(s); ${restart ? "restarting the worker" : "building on the main thread from now on"}`);
    if (!restart) return;
    setTimeout(() => {
      if (this.chunkWorkers.length >= CHUNK_WORKERS) return;
      this._initChunkWorker();
      this._syncWorkerDem();
    }, 1000 * this._workerRestarts);
  }

  _dropChunkWorker(slot) {
    this._onChunkWorkerFailed(slot, "error");
  }

  /** Remembers a failed chunk so it is asked for again 1 s, 2 s, 4 s ... 30 s later instead of every frame. */
  _chunkFailed(key, genId, err) {
    const now = performance.now();
    const prev = this._chunkRetry.get(key);
    const n = prev && prev.genId === genId && now - prev.at < 120000 ? prev.n + 1 : 1;
    this._chunkRetry.set(key, { genId, n, at: now + Math.min(30000, 1000 * 2 ** (n - 1)) });
    if (n === 1) console.warn(`[chunks] ${key} failed${err ? ` (${err.message || err})` : ""}; retrying`);
  }

  _chunkRetryWaiting(key) {
    const r = this._chunkRetry.get(key);
    return !!r && r.genId === (this.teleportGeneration || 0) && performance.now() < r.at;
  }

  async _syncWorkerDem() {
    const gen = ++this._demGen;
    if (!this.chunkWorkers.length) return;
    const demState = getBeijingDemState();
    if (!demState || !demState.elevations) return;
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this._onWorkerDemReady = null;
        resolve();
      };
      const timer = setTimeout(finish, 600);
      this._onWorkerDemReady = () => {
        if (this.chunkWorkers.every((sl) => sl.demGen === gen)) finish();
      };
      for (const sl of this.chunkWorkers) {
        sl.worker.postMessage({ type: "initDem", demState, tileCacheLimit: TILE_CACHE_LIMIT, gen });
      }
    });
  }

  async start() {
    const api = {
      app: this,
      getLang: () => getLang(),
      setLang: (lang) => setLang(lang),
      teleportToLocation: (lat, lon, displayName, streetName) =>
        this.teleportToLocation(lat, lon, displayName, streetName),
      searchAddress: (q) => searchAddress(q),
      teleportToBookmark: (id) => {
        const bm = (this.overview?.bookmarks || []).find((b) => b.id === id);
        if (bm) {
          const bt = getBookmarkText(bm);
          this.teleportToWorld(bm.x, bm.z, bt.name);
          return bm;
        }
        return null;
      },
      selectVehicleById: (id, opts = {}) => this.selectVehicleById(id, opts),
      hijackNearestTrafficCar: (maxDist = 16) => this.hijackNearestTrafficCar(maxDist),
      triggerHornOrSiren: () => this.triggerHornOrSiren(),
      getState: () => ({
        lang: getLang(),
        city: this.currentCityName,
        worldOrigin: this.worldOrigin,
        mode: this.mode,
        camMode: this.camMode,
        camZoom: Number((this.camZoom || 1.0).toFixed(2)),
        camNear: Number(this.camera.near.toFixed(2)),
        vehicleId: VEHICLE_SPECS[this.vehicleIdx] ? VEHICLE_SPECS[this.vehicleIdx].id : "",
        vehicleName: VEHICLE_SPECS[this.vehicleIdx] ? VEHICLE_SPECS[this.vehicleIdx].name : "",
        sirenActive: Boolean(this.sirenActive),
        speedMps: Number(this.speed.toFixed(1)),
        speedKmh: Math.round(Math.abs(this.speed) * 3.6),
        mach: Number((Math.abs(this.speed) / 340.3).toFixed(2)),
        nitroActive: Boolean(this.nitroActive),
        heliLanded: Boolean(this.heliLanded),
        heliAutoLanding: Boolean(this.heliAutoLanding),
        heliWeapons: this.heli ? { ...this.heli.weaponStats } : null,
        x: Math.round(this.pos.x),
        y: Number(this.pos.y.toFixed(2)),
        groundY: Number(getBeijingTerrainElevation(this.pos.x, this.pos.z).toFixed(2)), // [integration] test probe
        z: Math.round(this.pos.z),
        road: this._roadDisplayName(this.currentRoadName),
        layer: this.currentLayer,
        loadedChunks: this.loadedChunks.size,
        pendingChunks: this.pendingChunks.size,
        cityLodCount: this.skylineCount || 0,
        landmarksCount: LANDMARKS_40.length,
        spaceLaunch: this.spaceLaunch ? this.spaceLaunch.getState() : null,
        airliner: this.airliner ? {
          grounded: this.airliner.grounded,
          gearDown: this.airliner.gearDown,
          speed: Math.round(this.airliner.speed),
          ias: Math.round(this.airliner.ias),
          mach: Number(this.airliner.mach.toFixed(2)),
          alt: Math.round(this.pos.y),
          hp: this.airliner.hp,
          livery: AIRLINER_LIVERIES[this.airliner.liveryIdx]?.name || ''
        } : null,
        workerActive: Boolean(this.chunkWorker),
        shadowBounds: Math.round(this.currentShadowBounds),
      }),
    };
    window.__BEIJING_WORLD__ = api;
    window.__WORLD_EXPLORER__ = api;

    window.__loading?.set(20, "Loading map data…");
    // The start-up teleport below fetches the DEM, overview and horizon of wherever the player starts;
    // the Beijing-only data (overview, DEM, skyline LOD: ~19 MB) loads when a teleport lands in Beijing.
    await loadFacadeArrayTexture(this.mats);
    this.beijingOverview = null;
    this.beijingLodBuffer = null;
    this.overview = null;

    window.__loading?.set(35, "Preparing the world…");

    this.mapSystem = new MapSystem(
      this.overview,
      this.navigator,
      (wx, wz, label, snapToRoad = false) => {
        this.teleportToWorld(wx, wz, label, snapToRoad);
      },
      this // [worldmap] app handle: worldOrigin, speed, teleportToLocation, sampleRoadSurface
    );

    this.navigator.init();

    // Default start: flying (Fly mode) over San Francisco's Embarcadero, facing the downtown skyline.
    // ?lat=..&lon=..&mode=..&name=.. in the URL starts there instead.
    const q = new URLSearchParams(window.location.search);
    const qLat = parseFloat(q.get("lat"));
    const qLon = parseFloat(q.get("lon"));
    const qModeRaw = (q.get("mode") || "").trim().toLowerCase();
    const qModeNorm = qModeRaw === "fly" ? "helicopter" : qModeRaw;
    const validModes = new Set(["walk", "drive", "boat", "helicopter", "airliner", "kaiju"]);
    const qMode = validModes.has(qModeNorm) ? qModeNorm : "helicopter";
    const deferredMode = (qMode === "airliner" || qMode === "kaiju" || qMode === "boat") ? qMode : null;
    this._applyingStartupMode = true;
    this.setMode(deferredMode ? "helicopter" : qMode);
    window.__loading?.set(45, "Finding your starting point…");
    // Loading screen: the first chunks stream in during the teleport, before the render loop runs,
    // so progress is polled on a timer rather than from _animate.
    this._loadingSince = performance.now();
    this._loadingTimer = setInterval(() => this._updateLoadingScreen(), 250);
    this._startupTeleport = true; // first frame as soon as the centre chunk is in; the ring streams in after
    if (Number.isFinite(qLat) && Number.isFinite(qLon)) {
      await this.teleportToLocation(qLat, qLon, q.get("name") || "", "");
    } else {
      const sf = QUICK_WORLD_DESTINATIONS.find((d) => d.id === "sf_embarcadero");
      await this.teleportToLocation(sf.lat, sf.lon, sf.city, sf.street);
      if (this.mode === "helicopter") {
        this.pos.x += 260; // just off the waterfront
        this.yaw = -Math.PI * 0.5; // facing west over downtown
        this._ensureHeli().place(this.pos.x, this.pos.y, this.pos.z, this.yaw);
        this.camYaw = this.yaw;
        this.camPivot.copy(this.pos);
      }
    }

    this._startupTeleport = false;

    this.world = { getHeightAt: (x, z) => Math.max(0, getBeijingTerrainElevation(x, z), getChunkTerrainMeshElevation(x, z)) };
    this._showToast = (msg) => showVehicleToast(String(msg || ""), "");
    this.places = new PlacesSystem(this.scene); // feature/places
    this.airliner = new AirlinerSystem(this);
    this.airliner.maritime = this.maritime;
    this.airlinerMesh = this.airliner.mesh;
    this.railTransit = new RailTransit(this); // [feature/rail-transit]
    this.liveSky = initLiveSky(this); // [live-sky-weather] real aircraft (needs places' airliner geometry)
    this.liveWeather = initLiveWeather(this); // [live-sky-weather] real weather -> atmosphere
    this.aurora = initAurora(this); // [aurora] live NOAA aurora nowcast -> night sky
    this.seaState = initSeaState(this); // [sea-state] live waves/swell -> water shader + ship motion
    this.wildlife = new WildlifeSystem(this);
    this.satellites = initSatellites(this); // [satellites] real satellites + ISS in the night sky
    this.reflections = new ReflectionProbe(this.renderer, this.skyDome); // [hero-vehicles] live-sky reflections on the player's car
    this.nitroFx = new NitroFx(this); // [nitro-fx] boost flames, sparks, trails, speed lines, shake, audio
    this.venueRides = new VenueRides(this.scene); // [venues] animated theme-park rides
    this.poiVenues = new PoiVenueSystem(this); // [venues-poi] gas stations, shops, supermarkets, car washes + gameplay
    this.placesInfo = new PlacesInfo(this); // places-info
    this.propertyInspector = new PropertyInspector(this); // [feature/property-inspector]
    this.spaceLaunch = new SpaceLaunchSystem(this); // [feature/space-launch]
    this.ambientAudio = new AmbientAudio();
    this._audioMuted = Boolean(this.ambientAudio.isMuted?.());
    if (this._audioMuted) {
      try { getWeaponSfx(this)?.setMuted(true); } catch (_) {}
    }
    this._syncAudioMuteBtn();
    this._inWater = false;
    this._nearWater = false;
    this._nearWaterCheckT = 0;
    const unlockAudio = () => {
      try { this.ambientAudio?.unlock?.(); } catch (_) {}
      window.removeEventListener("pointerdown", unlockAudio, true);
      window.removeEventListener("keydown", unlockAudio, true);
    };
    window.addEventListener("pointerdown", unlockAudio, true);
    window.addEventListener("keydown", unlockAudio, true);
    this.scenicTour = new ScenicTourAndChallenges(this);
    this._applyingStartupMode = false;
    if (deferredMode) {
      this.setMode(deferredMode);
    } else {
      this._syncUrlParams();
    }
    this._updateModeAndCamBadges();
    this._showControlsHint(this.mode);
    const qGlb = q.get("glb")?.trim();
    if (qGlb) {
      this._loadUrlGlbAtLocation(qGlb, qLat, qLon, q.get("name") || "");
    }
    this._animate();
  }

  async _loadUrlGlbAtLocation(glbUrl, lat, lon, name = "") {
    if (!glbUrl || !this.realEstateWorldModel || !this.worldOrigin) return;
    const targetLat = Number.isFinite(lat) ? lat : this.worldOrigin.centerLat;
    const targetLon = Number.isFinite(lon) ? lon : this.worldOrigin.centerLon;
    let profile = this.propertyInspector?.onLocationJump(targetLat, targetLon, name, "", true) || null;
    if (!profile) {
      const o = this.worldOrigin;
      const wx = (targetLon - o.centerLon) * (o.mPerDegLon || 88000);
      const wz = (o.centerLat - targetLat) * (o.mPerDegLat || 111000);
      const baseY = Math.max(0, getBeijingTerrainElevation(wx, wz), getChunkTerrainMeshElevation(wx, wz));
      const half = 16;
      profile = {
        isLandmark: false,
        id: `url_glb_${targetLat.toFixed(4)}_${targetLon.toFixed(4)}`,
        lat: targetLat,
        lon: targetLon,
        cx: wx,
        cz: wz,
        baseY,
        topY: baseY + 24,
        height: 24,
        floors: 6,
        areaM2: 400,
        titleEn: name || "Custom 3D Location",
        titleZh: name || "自定义 3D 地点",
        metaEn: `3D GLB · ${targetLat.toFixed(4)}°, ${targetLon.toFixed(4)}°`,
        metaZh: `3D 模型 · ${targetLat.toFixed(4)}°, ${targetLon.toFixed(4)}°`,
        ringPts: [wx - half, wz - half, wx + half, wz - half, wx + half, wz + half, wx - half, wz + half],
        radius: 65,
        orbitY: baseY + 42,
        lookY: baseY + 12,
      };
    }
    try {
      const resp = await fetch(glbUrl);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText || ""}`.trim());
      }
      const buf = await resp.arrayBuffer();
      const fileName = glbUrl.split("?")[0].split("#")[0].split("/").pop() || "model.glb";
      await this.realEstateWorldModel.loadParcelGlbOverride(profile, buf, fileName, { baseUrl: glbUrl });
      if (this.propertyInspector?.selected) {
        this.propertyInspector._renderCard();
      }
      this._showToast?.(getLang() === "zh" ? `已加载 3D 模型: ${fileName}` : `Loaded 3D model: ${fileName}`);
    } catch (err) {
      console.error("[WorldExplorer] Failed to load ?glb= URL:", err);
      this._showToast?.(
        getLang() === "zh"
          ? `3D 模型加载失败: ${err?.message || err}`
          : `GLB load failed: ${err?.message || err}`
      );
    }
  }

  /**
   * Loading screen progress while the chunks around the start point build. Hides it once the
   * 3x3 chunks nearest the player are in, or nothing is left to build, or after 30 s regardless,
   * so a slow tile server can never leave the screen covered.
   */
  _updateLoadingScreen() {
    const ls = window.__loading;
    if (!ls || this._loadingSince == null) {
      clearInterval(this._loadingTimer);
      return;
    }
    const target = 9;
    const loaded = this.loadedChunks.size;
    const pending = this.pendingChunks.size + this.buildQueue.size;
    const city = (this.currentCityName || "").split(",")[0];
    if (!this.isTeleporting && loaded + pending > 0) {
      ls.set(60 + 38 * Math.min(loaded / target, 1), `Building ${city || "the world"}… ${Math.min(loaded, target)}/${target}`);
    }
    const built = loaded >= target || (loaded > 0 && pending === 0);
    // Never uncover a black canvas: wait for the render loop, except as the 30 s escape hatch.
    if ((built && this._rendering) || performance.now() - this._loadingSince > 30000) {
      ls.done();
      this._loadingSince = null;
      clearInterval(this._loadingTimer);
    }
  }

  // Beijing overview (parks / water / arterials / bookmarks) and skyline LOD, fetched once on first use.
  async _ensureBeijingData() {
    if (this.beijingOverview) return;
    const [resp, lodResp] = await Promise.all([
      fetch("data/global_overview.json?v=overture4").catch(() => null),
      fetch("data/city_buildings_lod.bin?v=overture4").catch(() => null),
    ]);
    this.beijingOverview = resp && resp.ok ? await resp.json() : null;
    this.beijingLodBuffer = lodResp && lodResp.ok ? await lodResp.arrayBuffer() : null;
  }

  /**
   * Teleports anywhere on Earth by latitude & longitude, streaming real AWS Terrarium DEM
   * and OpenFreeMap Zoom-14 vector tiles for the new 40km x 40km region.
   */
  async teleportToLocation(lat, lon, displayName = "", streetName = "") {
    if (this.fsd && this.fsd.active) this.stopFsd(); // the old destination is in the region being left
    this._teleportHold = (this._teleportHold || 0) + 1; // player physics waits while terrain and chunks are swapped
    try {
      return await this._teleportToLocation(lat, lon, displayName, streetName);
    } finally {
      this._teleportHold -= 1;
    }
  }

  async _teleportToLocation(lat, lon, displayName, streetName) {
    if (this.parkedCars) this.parkedCars.dropFar(0, 0, -1); // [parked-cars] new city origin: none survive
    const numLat = Number(lat);
    const numLon = Number(lon);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return null;

    this.teleportGeneration = (this.teleportGeneration || 0) + 1;
    this.isTeleporting = true;
    this._clearDriftVfx();
    this._resetBrakeLights();
    this.water.reset(); // fix/water
    if (this.maritime) {
      this.maritime.vessels.length = 0;
      this.maritime.pierBoats.length = 0;
      this.maritime.activeBoat = null;
      this.maritime.boatSpeed = 0;
    }
    if (this.walkerWeapons) this.walkerWeapons.clearAiSquad(); // AI squad positions belong to the old region
    if (this.walkerWeapons) this.walkerWeapons.resetInventory(); // [weapon-pickups] new city: empty-handed again
    const isBj =
      Math.abs(numLat - BEIJING_DEFAULT_ORIGIN.centerLat) < 0.06 &&
      Math.abs(numLon - BEIJING_DEFAULT_ORIGIN.centerLon) < 0.06;

    const resolvedCity = displayName || (isBj ? "Beijing, CN" : (this._nearestKnownCity(numLat, numLon) || "World"));
    if (isBj) {
      this.worldOrigin = {
        ...BEIJING_DEFAULT_ORIGIN,
        isBeijing: true,
        name: resolvedCity,
      };
    } else {
      this.worldOrigin = createWorldOrigin(numLat, numLon, resolvedCity);
    }

    this.currentCityName = resolvedCity;
    this.currentRoadName = streetName || displayName || "Central Avenue";
    this.currentLayer = 0;

    // Cancel pending chunk callbacks & clear loaded chunks
    for (const cb of this.workerCallbacks.values()) {
      cb(null);
    }
    this.workerCallbacks.clear();
    for (const sl of this.chunkWorkers) sl.keys.clear();
    this.pendingChunks.clear();
    this.readyWorkerPayloads = [];

    for (const task of this.buildQueue.values()) {
      this._disposeChunkGroup(task.root);
    }
    this.buildQueue.clear();

    for (const group of this.loadedChunks.values()) {
      this._disposeChunkGroup(group);
      this.chunksRoot.remove(group);
    }
    while (this.chunksRoot.children.length > 0) {
      const child = this.chunksRoot.children[0];
      this._disposeChunkGroup(child);
      this.chunksRoot.remove(child);
    }
    this.loadedChunks.clear();
    this._stagedChunks.length = 0;

    if (this.landmarks && typeof this.landmarks._clear === "function") {
      this.landmarks._clear();
    }
    if (this.traffic && typeof this.traffic._resetAll === "function") {
      this.traffic._resetAll();
    }
    if (this.places) {
      this.places.currentDistrict = "";
      this.places.currentDistrictSub = "";
      this.places.currentPeak = "";
      this.places.trackedGroups.clear();
      this.places.lastX = Infinity;
      this.places.lastZ = Infinity;
      this.places.trains = [];
      this.places._runwayPlanes = [];
      this.places._skyPlanes = [];
      if (this.places.pools) {
        for (const pool of Object.values(this.places.pools)) pool.count = 0;
      }
      if (this.places.trainPool) this.places.trainPool.count = 0;
      if (this.places.beacons && this.places.beacons.geometry) this.places.beacons.geometry.setDrawRange(0, 0);
      if (this.places.labelSprites) {
        for (const sp of this.places.labelSprites) sp.visible = false;
      }
    }

    // Clear horizon meshes
    while (this.horizonRoot.children.length > 0) {
      const child = this.horizonRoot.children[0];
      this.horizonRoot.remove(child);
      if (child.geometry) child.geometry.dispose();
    }
    this.horizonCutoutMeshes = [];
    this.skylineInstanced = null;
    this.chunkToSkylineIndices = null;
    this.hiddenSkylineChunks = new Set();
    this.landmarksMesh = null;

    window.__loading?.set(50, `Fetching terrain for ${this.currentCityName.split(",")[0]}…`);
    // Initialize DEM for target location and sync to Worker BEFORE allowing any new chunk builds
    if (isBj) {
      await initBeijingDem();
    } else {
      await initGlobalDem(numLat, numLon);
    }
    await this._syncWorkerDem();
    for (const cb of this.workerCallbacks.values()) {
      cb(null);
    }
    this.workerCallbacks.clear();
    for (const sl of this.chunkWorkers) sl.keys.clear();
    this.pendingChunks.clear();
    this.readyWorkerPayloads = [];
    this.isTeleporting = false;

    // Rebuild 40km horizon terrain
    this.horizonTerrainMesh = buildGlobalHorizonTerrain(this.mats.terrainMat);
    this.horizonRoot.add(this.horizonTerrainMesh);

    if (isBj) await this._ensureBeijingData();
    if (isBj && this.beijingOverview) {
      this.overview = this.beijingOverview;
      this._buildGlobalHorizonLayer(this.beijingLodBuffer);
    } else {
      this.overview = await buildGlobalOverviewFromTiles(this.worldOrigin);
      this._buildGlobalHorizonLayer(null);
    }

    if (this.mapSystem) {
      this.mapSystem.setOverview(this.overview);
    }

    let targetX = 0;
    let targetZ = 0;
    if (isBj) {
      targetX = (numLon - BEIJING_DEFAULT_ORIGIN.centerLon) * BEIJING_DEFAULT_ORIGIN.mPerDegLon;
      targetZ = (BEIJING_DEFAULT_ORIGIN.centerLat - numLat) * BEIJING_DEFAULT_ORIGIN.mPerDegLat;
    }

    const initTerrY = getBeijingTerrainElevation(targetX, targetZ);
    const startY = this.mode === "helicopter" ? initTerrY + 150.0 : initTerrY + 0.25;
    this.pos.set(targetX, startY, targetZ);
    this.speed = 0;
    this._resetMotionForTeleport();
    this.yaw = Math.PI * 0.5;
    this.camYaw = this.yaw;
    this.camYawOffset = 0;
    this.camPivot.copy(this.pos);

    this.vehicleMesh.position.copy(this.pos);
    this.vehicleMesh.rotation.set(0, this.yaw, 0);
    this.avatarMesh.position.copy(this.pos);
    this.avatarMesh.rotation.set(0, this.yaw, 0);
    this.heliMesh.position.copy(this.pos);
    this.heliMesh.rotation.set(0, this.yaw, 0);

    if (this.mode === "helicopter" && this.heli) this.heli.place(this.pos.x, this.pos.y, this.pos.z, this.yaw);

    // Load immediate 3x3 chunks synchronously and queue outer ring (start-up: centre chunk only)
    await this._updateStreamingChunks(true, this._startupTeleport ? 0 : 1);

    // Resolve nearest street name (and road surface height if driving/walking)
    const [cx, cz] = this.worldToChunk(this.pos.x, this.pos.z);
    let bestS = null;
    let bestScore = 300;
    let bestWalkS = null;
    let bestWalkDist = 55;
    const isDriveMode = this.mode === "drive";
    const isWalkMode = this.mode === "walk";
    const nonCar = new Set(["footway", "steps", "cycleway", "path", "pedestrian", "track", "bridleway"]);
    const walkPreferred = new Set(["footway", "pedestrian", "path"]);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const chunk = this.loadedChunks.get(`${cx + dx},${cz + dz}`);
        if (!chunk || !chunk.userData.roadSegments) continue;
        for (const s of chunk.userData.roadSegments) {
          if (s.tunnel) continue;
          if (isDriveMode ? nonCar.has(s.cls) : (s.cls === "steps" || s.cls === "cycleway")) continue;
          const mx = (s.x1 + s.x2) * 0.5;
          const mz = (s.z1 + s.z2) * 0.5;
          const rawDist = Math.hypot(mx - targetX, mz - targetZ);
          if (isWalkMode && walkPreferred.has(s.cls) && rawDist < bestWalkDist) {
            bestWalkDist = rawDist;
            bestWalkS = s;
          }
          const pen = (isDriveMode && (s.cls === "service" || s.cls === "living_street") ? 45 : 0) + (s.bridge ? 25 : 0);
          const d = rawDist + pen;
          if (d < bestScore) {
            bestScore = d;
            bestS = s;
          }
        }
      }
    }
    const spawnSeg = (isWalkMode && bestWalkS) ? bestWalkS : bestS;
    // If teleporting directly to the Hollywood Sign on Mount Lee, position on the south viewing ridge facing North
    // at the front of the sign (since Mt Lee Dr is behind the ridge on the north side).
    const isHollywoodSignJump = Math.hypot(numLat - 34.1341, numLon - -118.3215) < 0.0025;
    if (isHollywoodSignJump && this.mode !== "helicopter") {
      const vx = targetX;
      const vz = targetZ + 118.0;
      const vy = getBeijingTerrainElevation(vx, vz) + 0.35;
      this.pos.set(vx, vy, vz);
      this.yaw = Math.PI;
      this.camYaw = Math.PI;
      this.camPitch = 0.08;
      this.camPivot.copy(this.pos);
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.position.copy(this.pos);
      this.avatarMesh.position.copy(this.pos);
    } else if (spawnSeg) {
      const namedSeg = (spawnSeg.name ? spawnSeg : bestS) || spawnSeg;
      this.currentRoadName = streetName || namedSeg.name || this.currentRoadName;
      this._noteRoadZh(namedSeg);
      if (this.mode !== "helicopter") {
        this.pos.set(
          (spawnSeg.x1 + spawnSeg.x2) * 0.5,
          (spawnSeg.y1 + spawnSeg.y2) * 0.5 + 0.03,
          (spawnSeg.z1 + spawnSeg.z2) * 0.5
        );
        if (isWalkMode && !nonCar.has(spawnSeg.cls)) {
          const hw = (spawnSeg.width || 6.0) * 0.5;
          const segDx = spawnSeg.x2 - spawnSeg.x1;
          const segDz = spawnSeg.z2 - spawnSeg.z1;
          const segLen = Math.hypot(segDx, segDz) || 1;
          const rx = -segDz / segLen;
          const rz = segDx / segLen;
          const sideOffset = spawnSeg.bridge ? Math.max(0, hw - 0.55) : hw + 1.35;
          if (sideOffset > 0.25) {
            const toTargetDot = (targetX - this.pos.x) * rx + (targetZ - this.pos.z) * rz;
            const signs = toTargetDot >= 0 ? [1, -1] : [-1, 1];
            for (const sgn of signs) {
              const cxSide = this.pos.x + rx * sgn * sideOffset;
              const czSide = this.pos.z + rz * sgn * sideOffset;
              const inWater = this.water && (this.water.isPointInWater?.(cxSide, czSide) || this.water.isWaterAt?.(cxSide, czSide));
              const inBldg = this.collision && this.collision.insideAny(cxSide, czSide, this.pos.y + 0.6);
              if (!inWater && !inBldg) {
                this.pos.x = cxSide;
                this.pos.z = czSide;
                const terrY = getBeijingTerrainElevation(cxSide, czSide);
                this.pos.y = Math.max(this.pos.y, terrY + 0.12);
                break;
              }
            }
          }
        }
        const roadYaw = Math.atan2(spawnSeg.x2 - spawnSeg.x1, spawnSeg.z2 - spawnSeg.z1);
        const distToTarget = Math.hypot(targetX - this.pos.x, targetZ - this.pos.z);
        if (this.mode === "drive") {
          const dirScore = (ang) => {
            let sc = 0;
            for (const d of [14, 28]) {
              const px = this.pos.x + Math.sin(ang) * d;
              const pz = this.pos.z + Math.cos(ang) * d;
              if (this.sampleRoadSurface(px, this.pos.y, pz)) sc += 2;
              if (this.water && this.water.isPointInWater(px, pz) && !this.water._roadSupports(px, pz)) sc -= 5;
            }
            return sc;
          };
          const sA = dirScore(roadYaw);
          const sB = spawnSeg.oneway ? -Infinity : dirScore(roadYaw + Math.PI);
          if (!spawnSeg.oneway && sB > sA) {
            this.yaw = roadYaw + Math.PI;
          } else if (!spawnSeg.oneway && sA === sB && distToTarget > 8.0) {
            const toTargetYaw = Math.atan2(targetX - this.pos.x, targetZ - this.pos.z);
            this.yaw = Math.cos(roadYaw - toTargetYaw) < 0 ? roadYaw + Math.PI : roadYaw;
          } else {
            this.yaw = roadYaw;
          }
        } else {
          this.yaw = distToTarget > 8.0
            ? Math.atan2(targetX - this.pos.x, targetZ - this.pos.z)
            : roadYaw;
        }
        this.camYaw = this.yaw;
        this.camPivot.copy(this.pos);
        if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.position.copy(this.pos); // [parked-cars]
        this.avatarMesh.position.copy(this.pos);
      }
    }

    this._resetMotionForTeleport();
    this._updateCamera(0.016);
    this._updateHud();
    this._updateActiveQuickChip(numLat, numLon);
    if (!this._applyingStartupMode) {
      this._syncUrlParams(numLat, numLon, this.mode, displayName || this.currentCityName);
    }
    if (this.propertyInspector) this.propertyInspector.onLocationJump(numLat, numLon, displayName, streetName);
    return this.worldOrigin;
  }

  _createBuildingLodBoxGeometry() {
    const pos = [
      -0.5, 0,  0.5,   0.5, 0,  0.5,   0.5, 1,  0.5,
      -0.5, 0,  0.5,   0.5, 1,  0.5,  -0.5, 1,  0.5,
       0.5, 0, -0.5,  -0.5, 0, -0.5,  -0.5, 1, -0.5,
       0.5, 0, -0.5,  -0.5, 1, -0.5,   0.5, 1, -0.5,
      -0.5, 0, -0.5,  -0.5, 0,  0.5,  -0.5, 1,  0.5,
      -0.5, 0, -0.5,  -0.5, 1,  0.5,  -0.5, 1, -0.5,
       0.5, 0,  0.5,   0.5, 0, -0.5,   0.5, 1, -0.5,
       0.5, 0,  0.5,   0.5, 1, -0.5,   0.5, 1,  0.5,
      -0.5, 1,  0.5,   0.5, 1,  0.5,   0.5, 1, -0.5,
      -0.5, 1,  0.5,   0.5, 1, -0.5,  -0.5, 1, -0.5,
    ];
    const col = [];
    for (let i = 0; i < pos.length; i += 3) {
      const y = pos[i + 1];
      const isRoof = i >= 72;
      const shade = isRoof ? 0.88 : y < 0.5 ? 0.78 : 1.0;
      col.push(shade, shade, shade);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geom.computeVertexNormals();
    return geom;
  }

  _buildGlobalHorizonLayer(lodBuffer) {
    this.horizonCutoutMeshes = [];
    this.hiddenSkylineChunks = new Set();
    if (!this.overview) return;
    applyHorizonGroundAsync(this.horizonTerrainMesh, this.overview, this.worldOrigin, this.horizonRoot, this.mats); // [ground] land-use colours

    const chunkKeyAt = (wx, wz) => {
      const [cx, cz] = this.worldToChunk(wx, wz);
      return `${cx},${cz}`;
    };

    // 1. Parks & Forests: [id, kind, flatXZ, name]
    const parkVerts = [];
    const parkCols = [];
    const parkChunkKeys = [];
    for (const p of this.overview.parks || []) {
      const pts = Array.isArray(p[2]) ? p[2] : Array.isArray(p[1]) ? p[1] : null;
      if (!pts || pts.length < 6) continue;
      const shapePts = [];
      for (let i = 0; i < pts.length; i += 2) {
        shapePts.push(new THREE.Vector2(pts[i], pts[i + 1]));
      }
      const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
      const subTris = subdivideTriangles2D(shapePts, tris, 150.0);
      for (let tIdx = 0; tIdx < subTris.length; tIdx += 6) {
        const ax = subTris[tIdx], az = subTris[tIdx + 1];
        const bx = subTris[tIdx + 2], bz = subTris[tIdx + 3];
        const cx = subTris[tIdx + 4], cz = subTris[tIdx + 5];
        const ay = getBeijingTerrainElevation(ax, az) - 0.32;
        const by = getBeijingTerrainElevation(bx, bz) - 0.32;
        const cy = getBeijingTerrainElevation(cx, cz) - 0.32;
        parkVerts.push(ax, ay, az, cx, cy, cz, bx, by, bz);
        parkCols.push(0.29, 0.43, 0.24, 0.29, 0.43, 0.24, 0.29, 0.43, 0.24);
        parkChunkKeys.push([chunkKeyAt(ax, az), chunkKeyAt(bx, bz), chunkKeyAt(cx, cz)]);
      }
    }
    if (parkVerts.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(parkVerts, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(parkCols, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.mats.parkMat);
      m.receiveShadow = true;
      this._registerHorizonCutoutMesh(m, parkChunkKeys);
      this.horizonRoot.add(m);
    }

    // 2. Water polygons & lines: [id, name, "poly"|"line", width, flatXZ, holes]
    const waterVerts = [];
    const waterNorms = [];
    const waterUvs = [];
    const waterChunkKeys = [];
    const sampleHorizonWaterY = (wx, wz) =>
      Math.max(getBeijingTerrainElevation(wx, wz), getHorizonTerrainMeshElevation(wx, wz) + 0.35) + 0.24;
    for (const w of this.overview.water || []) {
      const kind = w[2];
      const width = Math.max(w[3] || 12, 10);
      const pts = w[4];
      if (!Array.isArray(pts)) continue;
      if (kind === "poly" && pts.length >= 6) {
        const shapePts = [];
        let minPolyTerr = Infinity;
        for (let i = 0; i < pts.length; i += 2) {
          const wx = pts[i], wz = pts[i + 1];
          const tElev = getBeijingTerrainElevation(wx, wz);
          if (tElev < minPolyTerr) minPolyTerr = tElev;
          shapePts.push(new THREE.Vector2(wx, wz));
        }
        const holeRings = Array.isArray(w[5]) ? w[5] : [];
        const holes = [];
        for (const hr of holeRings) {
          if (Array.isArray(hr) && hr.length >= 6) {
            const hpts = [];
            for (let i = 0; i < hr.length; i += 2) {
              hpts.push(new THREE.Vector2(hr[i], hr[i + 1]));
            }
            holes.push(hpts);
          }
        }
        const allPts = [...shapePts];
        for (const h of holes) allPts.push(...h);
        const tris = THREE.ShapeUtils.triangulateShape(shapePts, holes);
        const subTris = subdivideTriangles2D(allPts, tris, 110.0);
        const isSeaLevelPoly = minPolyTerr <= 1.2;
        for (let tIdx = 0; tIdx < subTris.length; tIdx += 6) {
          const ax = subTris[tIdx], az = subTris[tIdx + 1];
          const bx = subTris[tIdx + 2], bz = subTris[tIdx + 3];
          const cx = subTris[tIdx + 4], cz = subTris[tIdx + 5];
          const mx = (ax + bx + cx) / 3.0;
          const mz = (az + bz + cz) / 3.0;
          if (isSeaLevelPoly && getBeijingTerrainElevation(mx, mz) > 45.0) continue;
          const ay = sampleHorizonWaterY(ax, az);
          const by = sampleHorizonWaterY(bx, bz);
          const cy = sampleHorizonWaterY(cx, cz);
          waterVerts.push(ax, ay, az, cx, cy, cz, bx, by, bz);
          waterNorms.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
          waterUvs.push(0, 41, 0, 41, 0, 41);
          waterChunkKeys.push([chunkKeyAt(ax, az), chunkKeyAt(bx, bz), chunkKeyAt(cx, cz)]);
        }
      } else if (pts.length >= 4) {
        const halfW = width * 0.5;
        for (let i = 0; i < pts.length - 2; i += 2) {
          const x1 = pts[i], z1 = pts[i + 1];
          const x2 = pts[i + 2], z2 = pts[i + 3];
          const dx = x2 - x1, dz = z2 - z1;
          const len = Math.hypot(dx, dz);
          if (len < 0.5) continue;
          const k1 = chunkKeyAt(x1, z1);
          const k2 = chunkKeyAt(x2, z2);
          const nx = (-dz / len) * halfW;
          const nz = (dx / len) * halfW;
          const y1 = sampleHorizonWaterY(x1, z1);
          const y2 = sampleHorizonWaterY(x2, z2);
          waterVerts.push(
            x1 + nx, y1, z1 + nz,
            x2 + nx, y2, z2 + nz,
            x2 - nx, y2, z2 - nz,
            x1 + nx, y1, z1 + nz,
            x2 - nx, y2, z2 - nz,
            x1 - nx, y1, z1 - nz
          );
          waterNorms.push(
            0, 1, 0, 0, 1, 0, 0, 1, 0,
            0, 1, 0, 0, 1, 0, 0, 1, 0
          );
          waterUvs.push(0, 41, 0, 41, 0, 41, 0, 41, 0, 41, 0, 41);
          waterChunkKeys.push([k1, k2, k2], [k1, k2, k1]);
        }
      }
    }
    // Outer coastal sea-level ocean/bay water sheet beyond z12 overview tile boundary
    const demSt = getBeijingDemState();
    if (!this.worldOrigin?.isBeijing && (demSt?.baseAslM || 0) < 5.0) {
      const seaStep = 500;
      const seaHalf = 20000;
      for (let wz = -seaHalf; wz < seaHalf; wz += seaStep) {
        for (let wx = -seaHalf; wx < seaHalf; wx += seaStep) {
          const x0 = wx, z0 = wz, x1 = wx + seaStep, z1 = wz + seaStep;
          const xm = wx + seaStep * 0.5, zm = wz + seaStep * 0.5;
          if (Math.abs(xm) < 14500 && Math.abs(zm) < 14500) continue;
          if (
            getBeijingTerrainElevation(x0, z0) <= 0.08 &&
            getBeijingTerrainElevation(x1, z0) <= 0.08 &&
            getBeijingTerrainElevation(x0, z1) <= 0.08 &&
            getBeijingTerrainElevation(x1, z1) <= 0.08 &&
            getBeijingTerrainElevation(xm, zm) <= 0.08
          ) {
            const cKey = chunkKeyAt(xm, zm);
            const wy = 0.24;
            waterVerts.push(
              x0, wy, z0, x0, wy, z1, x1, wy, z0,
              x1, wy, z0, x0, wy, z1, x1, wy, z1
            );
            waterNorms.push(
              0, 1, 0, 0, 1, 0, 0, 1, 0,
              0, 1, 0, 0, 1, 0, 0, 1, 0
            );
            waterUvs.push(0, 41, 0, 41, 0, 41, 0, 41, 0, 41, 0, 41);
            waterChunkKeys.push(cKey, cKey);
          }
        }
      }
    }
    if (waterVerts.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(waterVerts, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(waterNorms, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(waterUvs, 2));
      const m = new THREE.Mesh(g, this.mats.waterMat);
      m.receiveShadow = true;
      this._registerHorizonCutoutMesh(m, waterChunkKeys);
      this.horizonRoot.add(m);
    }

    // 3. Macro arterial road ribbons: [id, cls, name, widthM, isBridge, isTunnel, layer, flatXYZ]
    const roadVerts = [];
    const roadCols = [];
    const roadUvs = [];
    const roadChunkKeys = [];
    for (const r of this.overview.arterials || []) {
      const cls = r[1];
      const pts = r[7];
      if (!Array.isArray(pts) || pts.length < 6) continue;
      const halfW = cls === "motorway" ? 13 : cls === "trunk" ? 11 : cls === "primary" ? 9 : 6.5;
      for (let i = 0; i < pts.length - 3; i += 3) {
        const x1 = pts[i], z1 = pts[i + 2];
        const x2 = pts[i + 3], z2 = pts[i + 5];
        const dx = x2 - x1, dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 1.0) continue;
        const k1 = chunkKeyAt(x1, z1);
        const k2 = chunkKeyAt(x2, z2);
        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;
        const y1 = getBeijingTerrainElevation(x1, z1) - 0.30;
        const y2 = getBeijingTerrainElevation(x2, z2) - 0.30;
        roadVerts.push(
          x1 + nx, y1, z1 + nz,
          x2 + nx, y2, z2 + nz,
          x2 - nx, y2, z2 - nz,
          x1 + nx, y1, z1 + nz,
          x2 - nx, y2, z2 - nz,
          x1 - nx, y1, z1 - nz
        );
        roadCols.push(
          0.36, 0.37, 0.38, 0.36, 0.37, 0.38, 0.36, 0.37, 0.38,
          0.36, 0.37, 0.38, 0.36, 0.37, 0.38, 0.36, 0.37, 0.38
        );
        roadUvs.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        roadChunkKeys.push([k1, k2, k2], [k1, k2, k1]);
      }
    }
    if (roadVerts.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(roadVerts, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(roadCols, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(roadUvs, 2));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.mats.roadMat);
      m.receiveShadow = true;
      this._registerHorizonCutoutMesh(m, roadChunkKeys);
      this.horizonRoot.add(m);
    }

    // 4. Beijing-only LOD buildings & 40 landmarks (filtered to mid/high-rise >= 16m for 60 FPS)
    if (this.worldOrigin?.isBeijing && lodBuffer && lodBuffer.byteLength >= 4) {
      const dv = new DataView(lodBuffer);
      const totalRecords = dv.getUint32(0, true);
      const keptRecordIndices = [];
      for (let rIdx = 0; rIdx < totalRecords; rIdx++) {
        const off = 4 + rIdx * 28;
        const w = dv.getFloat32(off + 8, true);
        const depth = dv.getFloat32(off + 12, true);
        const rawH = dv.getUint16(off + 16, true) * 0.1;
        if (rawH >= 16.0 && w * depth >= 90.0) {
          keptRecordIndices.push(rIdx);
        }
      }
      // [integration perf] group instances by ~5 km tile so each tile is its own frustum-culled draw
      const SKY_TILE = 5000;
      const tileOfRec = (r) => {
        const o = 4 + r * 28;
        return Math.floor(dv.getFloat32(o, true) / SKY_TILE) * 1000 + Math.floor(dv.getFloat32(o + 4, true) / SKY_TILE);
      };
      const recTile = new Map();
      for (const r of keptRecordIndices) recTile.set(r, tileOfRec(r));
      keptRecordIndices.sort((a, b) => recTile.get(a) - recTile.get(b) || a - b);
      const tileRanges = [];
      for (let i = 0; i < keptRecordIndices.length; i++) {
        if (i === 0 || recTile.get(keptRecordIndices[i]) !== recTile.get(keptRecordIndices[i - 1])) tileRanges.push([i, i + 1]);
        else tileRanges[tileRanges.length - 1][1] = i + 1;
      }
      const count = keptRecordIndices.length;
      this.skylineCount = count;
      this.skylineDataView = dv;
      this.skylineKeptIndices = new Uint32Array(keptRecordIndices);
      const boxGeom = this._createBuildingLodBoxGeometry();
      const lodNightUniforms = { uLodNightEmissive: { value: 0.0 } };
      const lodMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.58,
        metalness: 0.22,
        vertexColors: true,
      });
      lodMat.userData.lodNightUniforms = lodNightUniforms;
      lodMat.onBeforeCompile = (shader) => {
        shader.uniforms.uLodNightEmissive = lodNightUniforms.uLodNightEmissive;
        shader.vertexShader =
          'varying vec3 vLodWorldPos;\nvarying vec3 vLodNorm;\n' +
          shader.vertexShader.replace(
            '#include <worldpos_vertex>',
            // [integration] own world position: three only declares worldPosition when shadows/envmap are on
            '#include <worldpos_vertex>\nvec4 lodWp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nlodWp = instanceMatrix * lodWp;\n#endif\nvLodWorldPos = (modelMatrix * lodWp).xyz;\nvLodNorm = normalize(objectNormal);'
          );
        shader.fragmentShader =
          'uniform float uLodNightEmissive;\nvarying vec3 vLodWorldPos;\nvarying vec3 vLodNorm;\n' +
          shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            if (abs(vLodNorm.y) < 0.45) {
              float uCoord = abs(vLodNorm.x) > 0.5 ? vLodWorldPos.z : vLodWorldPos.x;
              float gx = uCoord / 3.2;
              float gy = max(0.0, vLodWorldPos.y) / 3.6;
              vec2 fuv = fract(vec2(gx, gy));
              vec2 dg = max(fwidth(vec2(gx, gy)), vec2(0.002));
              float fade = 1.0 - smoothstep(0.20, 0.75, max(dg.x, dg.y));
              float win = smoothstep(0.18, 0.24, fuv.x) * (1.0 - smoothstep(0.76, 0.82, fuv.x)) *
                          smoothstep(0.22, 0.28, fuv.y) * (1.0 - smoothstep(0.76, 0.82, fuv.y)) * fade;
              vec3 glassCol = mix(vec3(0.14, 0.22, 0.31), vec3(0.26, 0.40, 0.54), clamp(vLodWorldPos.y / 85.0, 0.0, 1.0));
              diffuseColor.rgb = mix(diffuseColor.rgb, glassCol, win * 0.78);
              roughnessFactor = mix(0.68, 0.20, win);
              float rHash = fract(sin(dot(floor(vec2(gx, gy)), vec2(127.1, 311.7))) * 43758.5453);
              // [night] lit floors come in bands; far away an averaged glow instead of windows fading to black
              float lodLit = min(step(0.62, rHash) * step(0.45, fract(sin(floor(gy) * 37.3 + floor(uCoord / 40.0) * 7.1) * 43758.5453)) + step(0.9, rHash), 1.0);
              totalEmissiveRadiance += vec3(1.0, 0.82, 0.52) * (win * lodLit + (1.0 - fade) * 0.07) * uLodNightEmissive * 0.65;
            }`
          );
      };
      this.skylineInstanced = new SkylineTiles(boxGeom, lodMat, tileRanges, count);
      this.skylineInstanced.castShadow = false;
      this.skylineInstanced.receiveShadow = false;
      this.skylineInstanced.frustumCulled = false;

      this.chunkToSkylineIndices = new Map();
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      const archTones = [
        [0.76, 0.79, 0.83],
        [0.83, 0.79, 0.72],
        [0.64, 0.68, 0.73],
        [0.79, 0.72, 0.64],
        [0.86, 0.87, 0.89],
      ];
      for (let i = 0; i < count; i++) {
        const recIdx = this.skylineKeptIndices[i];
        const off = 4 + recIdx * 28;
        const wx = dv.getFloat32(off, true);
        const wz = dv.getFloat32(off + 4, true);
        const w = dv.getFloat32(off + 8, true);
        const depth = dv.getFloat32(off + 12, true);
        const rawH = dv.getUint16(off + 16, true) * 0.1;
        const rawMinH = dv.getUint16(off + 18, true) * 0.1;
        const yaw = dv.getInt16(off + 20, true) * 0.0001;
        const [cx, cz] = this.worldToChunk(wx, wz);

        const tY = getBeijingTerrainElevation(wx, wz);
        const baseH = rawMinH > 0 ? tY + rawMinH : tY - (tY > 1.5 ? 2.0 : 0.05);
        const topH = tY + rawH + ((i % 31) * 0.01);
        const cKey = `${cx},${cz}`;
        let bucket = this.chunkToSkylineIndices.get(cKey);
        if (!bucket) {
          bucket = [];
          this.chunkToSkylineIndices.set(cKey, bucket);
        }
        bucket.push(i);

        dummy.position.set(wx, baseH, wz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(w, Math.max(2.0, topH - baseH), depth);
        dummy.updateMatrix();
        this.skylineInstanced.setMatrixAt(i, dummy.matrix);
        const tone = archTones[recIdx % archTones.length];
        col.setRGB(tone[0], tone[1], tone[2]);
        this.skylineInstanced.setColorAt(i, col);
      }
      for (const [k, arr] of this.chunkToSkylineIndices.entries()) {
        this.chunkToSkylineIndices.set(k, new Uint32Array(arr));
      }
      this.skylineInstanced.instanceMatrix.needsUpdate = true;
      if (this.skylineInstanced.instanceColor) {
        this.skylineInstanced.instanceColor.needsUpdate = true;
      }
      this.skylineInstanced.computeTileBounds();
      this.horizonRoot.add(this.skylineInstanced);
    } else {
      this.skylineCount = 0;
    }

    if (this.worldOrigin?.isBeijing) {
      const lmArrays = buildAllLandmarksGeometryArrays(getBeijingTerrainElevation);
      if (lmArrays.positions.length > 0) {
        const lmGeom = new THREE.BufferGeometry();
        lmGeom.setAttribute("position", new THREE.Float32BufferAttribute(lmArrays.positions, 3));
        lmGeom.setAttribute("normal", new THREE.Float32BufferAttribute(lmArrays.normals, 3));
        lmGeom.setAttribute("color", new THREE.Float32BufferAttribute(lmArrays.colors, 3));
        lmGeom.setAttribute("uv", new THREE.Float32BufferAttribute(lmArrays.uvs, 2));
        finalizeAndReleaseGeometry(lmGeom);
        this.landmarksMesh = new THREE.Mesh(lmGeom, this.mats.wfcBldgMat);
        this.landmarksMesh.castShadow = true;
        this.landmarksMesh.receiveShadow = true;
        this.landmarksMesh.frustumCulled = false;
        this.horizonRoot.add(this.landmarksMesh);
      }
    }
  }

  _registerHorizonCutoutMesh(mesh, triChunkKeys) {
    const byChunk = new Map();
    const straddleTris = [];
    for (let t = 0; t < triChunkKeys.length; t++) {
      const entry = triChunkKeys[t];
      const v = t * 3;
      if (Array.isArray(entry)) {
        const [k0, k1, k2] = entry;
        if (k0 === k1 && k1 === k2) {
          let arr = byChunk.get(k0);
          if (!arr) {
            arr = [];
            byChunk.set(k0, arr);
          }
          arr.push(v, v + 1, v + 2);
        } else {
          straddleTris.push({ k0, k1, k2, v });
        }
      } else {
        let arr = byChunk.get(entry);
        if (!arr) {
          arr = [];
          byChunk.set(entry, arr);
        }
        arr.push(v, v + 1, v + 2);
      }
    }
    const chunkSlices = [];
    for (const [key, arr] of byChunk.entries()) {
      chunkSlices.push({ key, slice: new Uint32Array(arr) });
    }
    const indexBuf = new Uint32Array(triChunkKeys.length * 3);
    const indexAttr = new THREE.BufferAttribute(indexBuf, 1);
    mesh.geometry.setIndex(indexAttr);
    mesh.geometry.computeBoundingSphere();
    for (const k of Object.keys(mesh.geometry.attributes)) {
      const attr = mesh.geometry.attributes[k];
      if (attr) {
        attr.onUploadCallback = function () {
          this.array = null;
        };
      }
    }
    mesh.userData.chunkSlices = chunkSlices;
    mesh.userData.straddleTris = straddleTris;
    mesh.userData.indexAttr = indexAttr;
    this.horizonCutoutMeshes.push(mesh);
  }

  _updateHorizonCutoutsForLoadedChunks() {
    this.horizonCutoutDirty = false;
    if (this.horizonTerrainMesh) {
      updateGlobalHorizonTerrainCutout(this.horizonTerrainMesh, this.loadedChunks);
    }
    if (this.horizonCutoutMeshes) {
      for (const mesh of this.horizonCutoutMeshes) {
        const { chunkSlices, straddleTris, indexAttr } = mesh.userData;
        if (!chunkSlices || !indexAttr) continue;
        const dst = indexAttr.array;
        if (!dst) continue;
        let writePos = 0;
        for (let i = 0; i < chunkSlices.length; i++) {
          const item = chunkSlices[i];
          if (this.loadedChunks.has(item.key)) continue;
          dst.set(item.slice, writePos);
          writePos += item.slice.length;
        }
        if (straddleTris && straddleTris.length > 0) {
          for (let i = 0; i < straddleTris.length; i++) {
            const st = straddleTris[i];
            if (this.loadedChunks.has(st.k0) && this.loadedChunks.has(st.k1) && this.loadedChunks.has(st.k2)) continue;
            dst[writePos++] = st.v;
            dst[writePos++] = st.v + 1;
            dst[writePos++] = st.v + 2;
          }
        }
        indexAttr.needsUpdate = true;
        mesh.geometry.setDrawRange(0, writePos);
      }
    }
    if (!this.skylineInstanced || !this.chunkToSkylineIndices || !this.skylineDataView) return;
    const dummy = new THREE.Object3D();
    const dv = this.skylineDataView;
    let matrixDirty = false;
    for (const cKey of this.loadedChunks.keys()) {
      if (!this.hiddenSkylineChunks.has(cKey)) {
        this.hiddenSkylineChunks.add(cKey);
        const idxs = this.chunkToSkylineIndices.get(cKey);
        if (idxs) {
          dummy.position.set(0, -5000, 0);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.0001, 0.0001, 0.0001);
          dummy.updateMatrix();
          for (let k = 0; k < idxs.length; k++) {
            this.skylineInstanced.setMatrixAt(idxs[k], dummy.matrix);
          }
          matrixDirty = true;
        }
      }
    }
    for (const cKey of Array.from(this.hiddenSkylineChunks)) {
      if (!this.loadedChunks.has(cKey)) {
        this.hiddenSkylineChunks.delete(cKey);
        const idxs = this.chunkToSkylineIndices.get(cKey);
        if (idxs) {
          for (let k = 0; k < idxs.length; k++) {
            const idx = idxs[k];
            const recIdx = this.skylineKeptIndices ? this.skylineKeptIndices[idx] : idx;
            const off = 4 + recIdx * 28;
            const wx = dv.getFloat32(off, true);
            const wz = dv.getFloat32(off + 4, true);
            const w = dv.getFloat32(off + 8, true);
            const depth = dv.getFloat32(off + 12, true);
            const rawH = dv.getUint16(off + 16, true) * 0.1;
            const rawMinH = dv.getUint16(off + 18, true) * 0.1;
            const yaw = dv.getInt16(off + 20, true) * 0.0001;
            const tY = getBeijingTerrainElevation(wx, wz);
            const baseH = rawMinH > 0 ? tY + rawMinH : tY - (tY > 1.5 ? 2.0 : 0.05);
            const topH = tY + rawH + ((idx % 31) * 0.01);
            dummy.position.set(wx, baseH, wz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(w, Math.max(2.0, topH - baseH), depth);
            dummy.updateMatrix();
            this.skylineInstanced.setMatrixAt(idx, dummy.matrix);
          }
          matrixDirty = true;
        }
      }
    }
    if (matrixDirty) {
      this.skylineInstanced.instanceMatrix.needsUpdate = true;
    }
  }

  worldToChunk(x, z) {
    const cx = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((x + HALF_WORLD) / CHUNK_SIZE)));
    const cz = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((z + HALF_WORLD) / CHUNK_SIZE)));
    return [cx, cz];
  }

  _chunkTooFar(cx, cz) {
    // same clamp as worldToChunk, so the edge of the 40 km grid behaves like the load test
    const fx = Math.max(0, Math.min(GRID_DIM, (this.pos.x + HALF_WORLD) / CHUNK_SIZE)) - (cx + 0.5);
    const fz = Math.max(0, Math.min(GRID_DIM, (this.pos.z + HALF_WORLD) / CHUNK_SIZE)) - (cz + 0.5);
    return Math.max(Math.abs(fx), Math.abs(fz)) > UNLOAD_DIST;
  }

  // [perf] Building detail level a chunk should have right now (0 none, 1 massing, 2 massing + fine detail).
  _wantedBldgLevel(cx, cz) {
    if (this.pos.y - getBeijingTerrainElevation(this.pos.x, this.pos.z) > BLDG_BUILD_MAX_ALT) return 0;
    return this._chunkEdgeDist(cx, cz) <= BLDG_FINE_BUILD_M ? 2 : 1;
  }

  // Horizontal distance from the player to the nearest edge of a chunk (0 inside it).
  _chunkEdgeDist(cx, cz) {
    const dx = Math.max(0, Math.abs(this.pos.x - (-HALF_WORLD + cx * CHUNK_SIZE + 500)) - 500);
    const dz = Math.max(0, Math.abs(this.pos.z - (-HALF_WORLD + cz * CHUNK_SIZE + 500)) - 500);
    return Math.hypot(dx, dz);
  }

  // [perf] Brings loaded chunks to their wanted building level: asks a worker for the missing building meshes
  // (nearest chunk first, two requests at a time) and frees fine detail of chunks the player has left behind.
  _updateBldgLevels() {
    const now = performance.now();
    if (now < (this._bldgLevelNextT || 0)) return;
    this._bldgLevelNextT = now + 250;
    const px = (this.pos.x + HALF_WORLD) / CHUNK_SIZE, pz = (this.pos.z + HALF_WORLD) / CHUNK_SIZE;
    let inFlight = 0;
    const want = [];
    for (const [key, g] of this.loadedChunks.entries()) {
      const ud = g.userData;
      if (!Number.isFinite(ud.bldgLevel)) continue; // built on the main thread: always complete
      if (ud.bldgUpgrade) { inFlight++; continue; }
      const d = Math.max(Math.abs(px - (ud.cx + 0.5)), Math.abs(pz - (ud.cz + 0.5)));
      const lvl = this._wantedBldgLevel(ud.cx, ud.cz);
      if (lvl > ud.bldgLevel) {
        if (now >= (ud.bldgRetryT || 0)) want.push({ key, g, lvl, d });
      } else if (ud.bldgLevel === 2 && this._chunkEdgeDist(ud.cx, ud.cz) > BLDG_FINE_DROP_M) {
        this._dropBldgFine(g);
      }
    }
    if (!this.chunkWorker || !want.length) return;
    want.sort((a, b) => a.d - b.d);
    for (const w of want) {
      if (inFlight >= 2) break;
      inFlight++;
      this._requestBldgUpgrade(w.key, w.g, w.lvl);
    }
  }

  _requestBldgUpgrade(key, group, level) {
    const ud = group.userData;
    const genId = this.teleportGeneration || 0;
    const reqKey = `${key}#b${(this._bldgReqSeq = (this._bldgReqSeq || 0) + 1)}`;
    ud.bldgUpgrade = true;
    this.workerCallbacks.set(reqKey, (payload) => {
      ud.bldgUpgrade = false;
      if (!payload) { ud.bldgRetryT = performance.now() + 4000; return; }
      if ((this.teleportGeneration || 0) !== genId || this.loadedChunks.get(key) !== group) return;
      let meshes = payload.meshPayloads || [];
      let got = payload.bldgLevel;
      if (got === 2 && this._wantedBldgLevel(ud.cx, ud.cz) < 2) { // the player moved on while it was building
        meshes = meshes.filter((m) => m.lodKind !== 'fine');
        got = 1;
      }
      for (const m of meshes) ud.pendingMeshes.push(m);
      ud.bldgLevel = Math.max(ud.bldgLevel, got);
      if (!this._stagedChunks.includes(group)) this._stagedChunks.push(group);
    });
    let slot = this.chunkWorkers[0];
    for (const sl of this.chunkWorkers) if (sl.keys.size < slot.keys.size) slot = sl;
    slot.keys.add(reqKey);
    slot.worker.postMessage({
      type: "buildChunk",
      key: reqKey,
      cx: ud.cx,
      cz: ud.cz,
      ox: ud.ox,
      oz: ud.oz,
      worldOrigin: this.worldOrigin,
      demState: slot.demGen !== this._demGen ? getBeijingDemState() : undefined,
      opts: { bldgLevel: level, part: "buildings", haveLevel: ud.bldgLevel },
    });
    slot.demGen = this._demGen;
  }

  _dropBldgFine(group) {
    const ud = group.userData;
    const bg = ud.subGroups && ud.subGroups.buildings;
    if (bg) {
      for (let i = bg.children.length - 1; i >= 0; i--) {
        const o = bg.children[i];
        if (o.userData.bldgLod !== "fine") continue;
        bg.remove(o);
        o.traverse((c) => { if (c.isMesh && c.geometry) c.geometry.dispose(); });
      }
    }
    ud.pendingMeshes = ud.pendingMeshes.filter((m) => m.lodKind !== "fine");
    ud.bldgLevel = 1;
  }

  // [perf] Hands a chunk's building meshes to the scene a few MB per frame instead of all in the arrival frame
  // (the GPU upload of a dense chunk was a 90-200 ms hitch). A new mesh is drawn once without culling so its
  // buffers upload now rather than in one burst when the camera turns; the frame after, culling and LOD apply.
  _stageChunkMeshes(all = false) {
    if (this._warmMeshes.length) {
      for (const o of this._warmMeshes) {
        o.userData.warm = false;
        if (o.isLOD) o.autoUpdate = true;
        else o.frustumCulled = true;
      }
      this._warmMeshes.length = 0;
      if (this.quality) this.quality._cullT = 0; // apply distance LOD to them on this frame
    }
    let bytes = 0;
    const staged = this._stagedChunks;
    for (let i = 0; i < staged.length; i++) {
      const g = staged[i];
      const ud = g.userData;
      const bg = ud.subGroups.buildings;
      const list = ud.pendingMeshes;
      if (g.parent !== this.chunksRoot || !list.length) { staged.splice(i--, 1); continue; }
      if (!all && !bg.visible) continue; // hidden (altitude / layer off): nothing would upload, wait
      while (list.length && (all || bytes < BLDG_STAGE_BYTES)) {
        const m = list.shift();
        for (const a of [m.posArr, m.normArr, m.colArr, m.uvArr, m.idxArr, m.kBidArr]) if (a) bytes += a.byteLength;
        const obj = meshFromWorkerPayload(m, this.mats);
        bg.add(obj);
        obj.updateMatrixWorld(true);
        if (all) continue;
        obj.userData.warm = true;
        if (obj.isLOD) {
          obj.autoUpdate = false;
          obj.levels[0].object.visible = true;
          obj.levels[0].object.frustumCulled = false;
        } else obj.frustumCulled = false;
        this._warmMeshes.push(obj);
      }
      if (!list.length) staged.splice(i--, 1);
      if (!all && bytes >= BLDG_STAGE_BYTES) break;
    }
  }

  async _updateStreamingChunks(waitAll = false, waitRadius = 1) {
    if (this.isTeleporting && !waitAll) return;
    const focusPos = this.pos;
    const [pcx, pcz] = this.worldToChunk(focusPos.x, focusPos.z);

    for (const [key, group] of this.loadedChunks.entries()) {
      const { cx, cz } = group.userData;
      if (this._chunkTooFar(cx, cz)) {
        this._disposeChunkGroup(group);
        this.chunksRoot.remove(group);
        this.loadedChunks.delete(key);
        this.horizonCutoutDirty = true;
      }
    }
    for (const [key, task] of this.buildQueue.entries()) {
      const { cx, cz } = task.root.userData;
      if (this._chunkTooFar(cx, cz)) {
        this._disposeChunkGroup(task.root);
        this.buildQueue.delete(key);
      }
    }

    const needed = [];
    const activeRadius = waitAll ? waitRadius : LOAD_RADIUS;
    const streamRadius = waitAll ? waitRadius : SKYLINE_RADIUS;
    for (let dx = -streamRadius; dx <= streamRadius; dx++) {
      for (let dz = -streamRadius; dz <= streamRadius; dz++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (cx < 0 || cx >= GRID_DIM || cz < 0 || cz >= GRID_DIM) continue;
        const key = `${cx},${cz}`;
        if (!this.loadedChunks.has(key) && !this.pendingChunks.has(key) && !this.buildQueue.has(key) && !this._chunkRetryWaiting(key)) {
          needed.push({ cx, cz, key, d2: dx * dx + dz * dz });
        }
      }
    }
    needed.sort((a, b) => a.d2 - b.d2);

    if (waitAll) {
      for (const [key, task] of this.buildQueue.entries()) {
        task.step(Infinity);
        this.chunksRoot.add(task.root);
        this.loadedChunks.set(key, task.root);
        this.buildQueue.delete(key);
        this.horizonCutoutDirty = true;
      }
      const promises = [];
      for (const item of needed) {
        this.pendingChunks.add(item.key);
        promises.push(this._loadSingleChunk(item.cx, item.cz, item.key, true));
      }
      if (promises.length > 0) {
        await Promise.all(promises);
      }
      this._stageChunkMeshes(true); // [perf] behind the loading screen / teleport: everything at once
      this._updateHorizonCutoutsForLoadedChunks();
      return;
    }
    this._updateBldgLevels(); // [perf]

    if (this.pendingChunks.size + this.buildQueue.size < 6 && needed.length > 0) {
      const batch = needed.slice(0, Math.max(1, 4 - this.pendingChunks.size));
      for (const item of batch) {
        this.pendingChunks.add(item.key);
        this._loadSingleChunk(item.cx, item.cz, item.key, false);
      }
    }
  }

  async _loadSingleChunk(cx, cz, key, immediate = false) {
    const genId = this.teleportGeneration || 0;
    const reqKey = `${key}@g${genId}`;
    try {
      const ox = -HALF_WORLD + cx * CHUNK_SIZE + 500;
      const oz = -HALF_WORLD + cz * CHUNK_SIZE + 500;
      if (this.chunkWorker) {
        const payload = await new Promise((resolve) => {
          this.workerCallbacks.set(reqKey, resolve);
          let slot = this.chunkWorkers[0];
          for (const sl of this.chunkWorkers) if (sl.keys.size < slot.keys.size) slot = sl;
          slot.keys.add(reqKey);
          setTimeout(() => {
            if (this.workerCallbacks.get(reqKey) !== resolve) return; // answered, or cancelled by a teleport
            this._onChunkWorkerFailed(slot, `no answer for chunk ${reqKey} in ${CHUNK_TIMEOUT_MS / 1000} s`);
          }, CHUNK_TIMEOUT_MS);
          slot.worker.postMessage({
            type: "buildChunk",
            key: reqKey,
            cx,
            cz,
            ox,
            oz,
            worldOrigin: this.worldOrigin,
            demState: slot.demGen !== this._demGen ? getBeijingDemState() : undefined, // its initDem ack never came
            opts: { bldgLevel: this._wantedBldgLevel(cx, cz) }, // [perf]
          });
          slot.demGen = this._demGen;
        });
        if (!payload && (this.teleportGeneration || 0) === genId) this._chunkFailed(key, genId);
        if (!payload || (this.teleportGeneration || 0) !== genId) return;
        const [pcx, pcz] = this.worldToChunk(this.pos.x, this.pos.z);
        if (!immediate && (this._chunkTooFar(cx, cz))) {
          return;
        }
        if (immediate) {
          const group = assembleChunkFromWorkerPayload(payload, this.mats, this.layerVisibility);
          const old = this.loadedChunks.get(key);
          if (old) { this._disposeChunkGroup(old); this.chunksRoot.remove(old); }
          this.chunksRoot.add(group);
          this.loadedChunks.set(key, group);
          this._stagedChunks.push(group);
          this.horizonCutoutDirty = true;
        } else {
          this.readyWorkerPayloads.push({ key, cx, cz, payload, genId });
        }
        return;
      }

      const data = await fetchGlobalChunkData(cx, cz, this.worldOrigin);
      if (!data || (this.teleportGeneration || 0) !== genId) return;
      if (immediate) {
        const group = buildChunkMeshGroup(cx, cz, ox, oz, data, this.mats, this.layerVisibility, this.worldOrigin);
        const old = this.loadedChunks.get(key);
        if (old) { this._disposeChunkGroup(old); this.chunksRoot.remove(old); }
        this.chunksRoot.add(group);
        this.loadedChunks.set(key, group);
        this.horizonCutoutDirty = true;
      } else {
        const task = createChunkBuildTask(cx, cz, ox, oz, data, this.mats, this.layerVisibility, this.worldOrigin);
        this.buildQueue.set(key, task);
      }
    } catch (err) {
      if ((this.teleportGeneration || 0) === genId) this._chunkFailed(key, genId, err);
    } finally {
      this.pendingChunks.delete(key);
    }
  }

  _processChunkBuildQueue(budgetMs = 4.0) {
    const t0 = performance.now();
    this._stageChunkMeshes(); // [perf]
    while (this.readyWorkerPayloads && this.readyWorkerPayloads.length > 0) {
      const item = this.readyWorkerPayloads.shift();
      if ((this.teleportGeneration || 0) !== item.genId || this.loadedChunks.has(item.key)) continue;
      const [pcx, pcz] = this.worldToChunk(this.pos.x, this.pos.z);
      if (this._chunkTooFar(item.cx, item.cz)) continue;
      const group = assembleChunkFromWorkerPayload(item.payload, this.mats, this.layerVisibility);
      this.chunksRoot.add(group);
      this.loadedChunks.set(item.key, group);
      this._stagedChunks.push(group); // [perf] its building meshes follow over the next frames
      this.horizonCutoutDirty = true;
      break; // Upload at most 1 completed worker chunk per frame for 60 FPS smoothness
    }
    if (this.horizonCutoutDirty) {
      this._updateHorizonCutoutsForLoadedChunks();
      if (performance.now() - t0 >= budgetMs) return;
    }
    for (const [key, task] of this.buildQueue.entries()) {
      const rem = budgetMs - (performance.now() - t0);
      if (rem <= 0.4) break;
      const finished = task.step(rem);
      if (finished) {
        this.buildQueue.delete(key);
        this.chunksRoot.add(task.root);
        this.loadedChunks.set(key, task.root);
        this.horizonCutoutDirty = true;
        break;
      } else {
        break;
      }
    }
  }

  _disposeChunkGroup(group) {
    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });
  }

  sampleRoadSurface(wx, wy, wz) {
    // fix/water: grid-accelerated (was a linear scan over every segment of the 3x3 chunks) + bridge deck fill
    return sampleRoadSurfaceIndexed(this, wx, wy, wz);
  }

  getBridgeUndersideAt(wx, wy, wz) {
    return sampleBridgeUndersideAt(this, wx, wy, wz);
  }

  getRoofSupportAt(wx, wy, wz) {
    const [cx0, cz0] = this.worldToChunk(wx, wz);
    let maxH = -Infinity;
    for (let dcx = -1; dcx <= 1; dcx++) {
      for (let dcz = -1; dcz <= 1; dcz++) {
        const chunk = this.loadedChunks.get(`${cx0 + dcx},${cz0 + dcz}`);
        const boxes = chunk && chunk.userData && chunk.userData.buildingColliders;
        if (!boxes) continue;
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i];
          if (b.h > wy + 0.65 || b.h <= maxH) continue;
          if (wx < b.minX - 0.5 || wx > b.maxX + 0.5 || wz < b.minZ - 0.5 || wz > b.maxZ + 0.5) continue;
          if (b.flatOuter && b.flatOuter.length >= 6 && !pointInRing2D(wx - b.ox, wz - b.oz, b.flatOuter)) continue;
          maxH = b.h;
        }
      }
    }
    return maxH;
  }

  getBuildingCeilingAt(wx, wy, wz, margin = 0.0) {
    const [cx, cz] = this.worldToChunk(wx, wz);
    const chunk = this.loadedChunks.get(`${cx},${cz}`);
    if (!chunk || !chunk.userData.buildingColliders) return null;

    const boxes = chunk.userData.buildingColliders;
    let maxH = null;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (wy > b.h + 1.0) continue;
      if (
        wx >= b.minX - margin &&
        wx <= b.maxX + margin &&
        wz >= b.minZ - margin &&
        wz <= b.maxZ + margin
      ) {
        if (margin <= 0.1 && b.flatOuter && b.flatOuter.length >= 6) {
          if (!pointInRing2D(wx - b.ox, wz - b.oz, b.flatOuter)) continue;
        }
        if (maxH === null || b.h > maxH) maxH = b.h;
      }
    }
    return maxH;
  }

  resolveBuildingCollisions(wx, wy, wz, radius = 1.6) {
    const [cx, cz] = this.worldToChunk(wx, wz);
    const chunk = this.loadedChunks.get(`${cx},${cz}`);
    if (!chunk) return { x: wx, z: wz, hit: false };

    let rx = wx, rz = wz;
    let hit = false;
    const boxes = chunk.userData.buildingColliders;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (wy > b.h + 0.5) continue;
      if (
        rx + radius > b.minX &&
        rx - radius < b.maxX &&
        rz + radius > b.minZ &&
        rz - radius < b.maxZ
      ) {
        if (b.flatOuter && b.flatOuter.length >= 6 && !pointInRing2D(rx - b.ox, rz - b.oz, b.flatOuter)) {
          continue;
        }
        const penLeft = rx + radius - b.minX;
        const penRight = b.maxX - (rx - radius);
        const penTop = rz + radius - b.minZ;
        const penBot = b.maxZ - (rz - radius);
        const minPen = Math.min(penLeft, penRight, penTop, penBot);
        if (minPen === penLeft) rx = b.minX - radius;
        else if (minPen === penRight) rx = b.maxX + radius;
        else if (minPen === penTop) rz = b.minZ - radius;
        else rz = b.maxZ + radius;
        hit = true;
      }
    }
    return { x: rx, z: rz, hit };
  }

  async teleportToWorld(wx, wz, label = "", snapToRoad = true) {
    this.water.reset(); // fix/water
    let clampedX = Math.max(-HALF_WORLD + 50, Math.min(HALF_WORLD - 50, wx));
    let clampedZ = Math.max(-HALF_WORLD + 50, Math.min(HALF_WORLD - 50, wz));
    this.parkedCars.dropFar(clampedX, clampedZ); // [parked-cars]
    const keepParked = this.parkedCars.isParked(this.vehicleMesh); // [parked-cars] a parked car stays put
    this._camArm = 0; // [cam-collision]
    const initTerrY = getBeijingTerrainElevation(clampedX, clampedZ);
    this.pos.set(clampedX, initTerrY + 0.22, clampedZ);
    this.freeCamPos.set(clampedX, initTerrY + 95, clampedZ + 120);
    this.freeCamYaw = Math.PI;
    this.speed = 0;
    this._resetMotionForTeleport();
    if (label) {
      this.currentRoadName = label;
    }

    await this._updateStreamingChunks(true);

    if (snapToRoad) {
      const [cx, cz] = this.worldToChunk(clampedX, clampedZ);
      let bestS = null;
      let bestScore = 240;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const chunk = this.loadedChunks.get(`${cx + dx},${cz + dz}`);
          if (!chunk || !chunk.userData.roadSegments) continue;
          for (const s of chunk.userData.roadSegments) {
            const mx = (s.x1 + s.x2) * 0.5;
            const my = (s.y1 + s.y2) * 0.5;
            const mz = (s.z1 + s.z2) * 0.5;
            const segLen = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
            const d = Math.hypot(mx - clampedX, mz - clampedZ);
            if (d > 220) continue;
            if (this.getBuildingCeilingAt(mx, my, mz, 1.5) !== null) continue;
            const penalty =
              (s.cls === "footway" || s.cls === "service" ? 45 : 0) +
              (segLen < 10.0 ? 35 : 0);
            const score = d + penalty;
            if (score < bestScore) {
              bestScore = score;
              bestS = s;
            }
          }
        }
      }
      if (bestS) {
        this.pos.set(
          (bestS.x1 + bestS.x2) * 0.5,
          (bestS.y1 + bestS.y2) * 0.5,
          (bestS.z1 + bestS.z2) * 0.5
        );
        this.yaw = Math.atan2(bestS.x2 - bestS.x1, bestS.z2 - bestS.z1);
        this.camYaw = this.yaw;
        this.camYawOffset = 0;
        this.camPivot.copy(this.pos);
        this.currentRoadName = label || bestS.name;
        this._noteRoadZh(bestS);
        this.currentLayer = bestS.layer;
      }
    } else {
      const surf = this.sampleRoadSurface(clampedX, initTerrY + 0.5, clampedZ);
      const bldgCeil = this.getBuildingCeilingAt(clampedX, initTerrY - 1.0, clampedZ, 1.2);
      let exactY = initTerrY + 0.22;
      if (surf) {
        exactY = surf.y;
        this.currentRoadName = surf.seg.name || label || t("map_teleport_label");
        this._noteRoadZh(surf.seg);
        this.currentLayer = surf.seg.layer;
      } else if (bldgCeil !== null) {
        // [Item 26] Offset landmark spawn out of solid geometry if landing inside a building
        const col = this.resolveBuildingCollisions(clampedX, initTerrY + 1.0, clampedZ, 3.5);
        if (col && col.hit) {
          clampedX = col.x;
          clampedZ = col.z;
        }
        exactY = Math.max(exactY, bldgCeil + 0.22);
        this.currentRoadName = label || t("map_teleport_label");
        this.currentLayer = 0;
      } else {
        this.currentRoadName = label || t("map_teleport_label");
        this.currentLayer = 0;
      }
      this.pos.set(clampedX, exactY, clampedZ);
      this.camYawOffset = 0;
      this.camPivot.copy(this.pos);
    }

    if (!keepParked) {
      this.vehicleMesh.position.copy(this.pos);
      this.vehicleMesh.rotation.set(0, this.yaw, 0);
    }
    this.avatarMesh.position.copy(this.pos);
    this.avatarMesh.rotation.set(0, this.yaw, 0);
    if (this.mode === "helicopter") {
      this.pos.y = Math.max(this.pos.y + 150.0, initTerrY + 150.0);
      this.camPivot.copy(this.pos);
      if (this.heli) this.heli.place(this.pos.x, this.pos.y, this.pos.z, this.yaw);
    }
    this.heliMesh.position.copy(this.pos);
    this.heliMesh.rotation.set(0, this.yaw, 0);
    this._resetMotionForTeleport();
    this._updateCamera(0.016);
    if (!this._applyingStartupMode) {
      const wo = this.worldOrigin;
      const liveLat = (wo && wo.mPerDegLat) ? (wo.centerLat - this.pos.z / wo.mPerDegLat) : this.currentLat;
      const liveLon = (wo && wo.mPerDegLon) ? (wo.centerLon + this.pos.x / wo.mPerDegLon) : this.currentLon;
      this._syncUrlParams(liveLat, liveLon, this.mode, label || this.currentCityName);
    }
  }

  /** A teleport arrives at rest at this.pos: FSD off, no carried fall, boat left behind, airliner moved along. */
  _resetMotionForTeleport() {
    this.wildlife?.resetForTeleport?.();
    this._clearDriftVfx();
    this._resetBrakeLights();
    if (this.fsd && this.fsd.active) this.stopFsd();
    if (this.mode === "boat" && this.maritime) {
      // The target is a place on land, so step off; the boat stays moored where it was.
      this.maritime.exitBoat();
      this.setMode("walk");
    }
    this.speed = 0;
    this.steerAngle = 0;
    this.driveVelY = 0;
    this.walkVelY = 0;
    this.isGrounded = true;
    this._bailingOutMidAir = false;
    this._freefallTime = 0;
    this._freefallVelX = 0;
    this._freefallVelZ = 0;
    this._fallPeakY = this.pos.y;
    const plane = this.mode === "airliner" ? this.airliner : null;
    if (plane && !plane.dead) {
      // Like the helicopter, arrive flying level above the target instead of at the aircraft's old position.
      this.pos.y = this.world.getHeightAt(this.pos.x, this.pos.z) + 160;
      plane.mesh.position.copy(this.pos);
      plane.grounded = false;
      plane.gearDown = false;
      plane.gearAnim = 0;
      plane.speed = 115;
      plane.ias = 110;
      plane.vertSpeed = 0;
      plane.pitch = 0.02;
      plane.roll = 0;
      plane.throttle = 0.72;
      plane._syncOrientation();
    }
    this.camPivot.copy(this.pos);
    this._camPivotInit = false;
    this._camPivotH = null;
    this._camDist = null;
    this._camLookAhead = null;
    this._camLatLead = 0;
    this._camBank = 0;
  }

  _angleDiff(from, to) {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  isInFreefall() {
    if (this.mode !== "walk" || this.isGrounded) return false;
    if (this._bailingOutMidAir) return true;
    const fallDrop = (this._fallPeakY ?? this.pos.y) - this.pos.y;
    return fallDrop > 12.0 && (this.walkVelY || 0) < -15.5;
  }

  _ensureHeli() {
    if (!this.heli) this.heli = new HeliFlight(this, { halfWorld: HALF_WORLD });
    return this.heli;
  }

  _updatePhysics(dt) {
    if (this._teleportHold > 0) return; // mid-teleport: the world under the player is being replaced
    this.vfxTime += dt;
    const wrapA = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
    this.yaw = wrapA(this.yaw);
    this.camYaw = wrapA(this.camYaw);
    // Typing in the search box (or any field) must not leave movement keys held.
    const ae = document.activeElement;
    if (this.keys.size && ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT")) this.keys.clear();
    this.water.tick(dt); // fix/water: splash particles
    if (this.camYawOffset !== 0) {
      this.camYaw += this.camYawOffset;
      this.camYawOffset = 0;
    }

    const shiftPressed = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.nitroLocked;

    if (this.mode === "airliner" && this.airliner) {
      this.airliner.updateFlight(dt);
      updateEntityNitroVfx(this.heliMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.avatarMesh, false, 0, this.vfxTime);
      return;
    }

    if (this.mode === "boat" && this.maritime) {
      this.maritime.updatePlayerBoat(dt);
      updateEntityNitroVfx(this.heliMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.avatarMesh, false, 0, this.vfxTime);
      return;
    }

    if (this.mode === "helicopter") {
      this._ensureHeli().update(dt, { boost: shiftPressed }); // feature/heli-gta: GTA-style flight model
      updateVehicleDriver(this.heliMesh, this.avatarMesh, 0); // [drivers] pilot
      updateEntityNitroVfx(this.heliMesh, this.nitroActive, this.speed, this.vfxTime);
      updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.avatarMesh, false, 0, this.vfxTime);
      return;
    }

    if (this.mode === "walk") {
      if (this.walkerWeapons && this.walkerWeapons.playerDead) {
        this.speed = 0;
        if (this.fsd && this.fsd.active) this.stopFsd();
        if (!this.isGrounded) {
          this.walkVelY = Math.max(-62.0, (this.walkVelY || 0) - 25.0 * dt);
          this.pos.y += this.walkVelY * dt;
          const minTerrY = Math.max(
            getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.16,
            getChunkTerrainMeshElevation(this.pos.x, this.pos.z) + 0.08
          );
          const roofY = this.getRoofSupportAt(this.pos.x, this.pos.y, this.pos.z);
          const floorY = Math.max(minTerrY, roofY + 0.12);
          if (this.pos.y <= floorY) {
            this.pos.y = floorY;
            this.walkVelY = 0;
            this.isGrounded = true;
          }
          this.avatarMesh.position.copy(this.pos);
        }
        return;
      }
      const jacking = this.carjack && this.carjack.active; // [polish] no walking / jumping during a carjack
      const fwd = jacking ? 0 :
        (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) -
        (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
      const strafe = jacking ? 0 :
        (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) -
        (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);
      const isNitro = shiftPressed;
      this.nitroActive = isNitro;

      const rawMoveLen = Math.hypot(fwd, strafe);
      if (rawMoveLen > 0 && this.fsd && this.fsd.active) {
        this.stopFsd();
      }
      const fsdWalk = Boolean(this.fsd && this.fsd.active && rawMoveLen === 0 && !jacking);
      let fsdYaw = this.yaw;
      let fsdSpd = 0;
      if (fsdWalk) {
        const wOut = this._computeWalkFsdInput(dt);
        fsdYaw = wOut.yaw;
        fsdSpd = wOut.spd;
      }

      const moveLen = fsdWalk ? (fsdSpd > 0 ? 1 : 0) : rawMoveLen;
      const targetSpd = fsdWalk ? fsdSpd : (moveLen > 0 ? (isNitro ? 22.0 : 6.2) : 0);
      this.speed = THREE.MathUtils.lerp(this.speed, targetSpd, Math.min(1, 12 * dt));

      if (moveLen > 0) {
        const moveYaw = fsdWalk ? fsdYaw : (this.camYaw + Math.atan2(-strafe, fwd));
        const diff = this._angleDiff(this.yaw, moveYaw);
        this.yaw += diff * Math.min(1, 12 * dt);
        if (fsdWalk && (performance.now() - this.lastMouseOrbitTime) * 0.001 > 1.2) {
          this.camYaw += this._angleDiff(this.camYaw, this.yaw) * Math.min(1, 4.5 * dt);
        }
        const nx = this.pos.x + Math.sin(this.yaw) * this.speed * dt;
        const nz = this.pos.z + Math.cos(this.yaw) * this.speed * dt;
        const col = this.collision.resolve(nx, this.pos.y + 0.6, nz, this.yaw, 0.45, [0], null, this.pos.x, this.pos.z);
        const wk = this.water.resolveWalk(this.pos.x, this.pos.z, col.x, col.z, this.pos.y);
        this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, wk.x));
        this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, wk.z));
        if (this.airliner) {
          this.airliner.resolveExternalCollision(this.pos, this.yaw, 0.55, 0, this.speed, false);
        }
      }

      if (this.keys.has("Space") && this.isGrounded && !jacking) {
        this.walkVelY = isNitro ? 14.5 : 8.2;
        this.isGrounded = false;
        this._fallPeakY = this.pos.y;
      }

      if (!this.isGrounded) {
        this._fallPeakY = Math.max(this._fallPeakY ?? this.pos.y, this.pos.y);
      } else {
        this._fallPeakY = this.pos.y;
      }

      if (!this.isGrounded && (Math.abs(this._freefallVelX || 0) > 0.05 || Math.abs(this._freefallVelZ || 0) > 0.05)) {
        const drag = Math.exp(-0.55 * dt);
        this._freefallVelX *= drag;
        this._freefallVelZ *= drag;
        const fx = this.pos.x + this._freefallVelX * dt;
        const fz = this.pos.z + this._freefallVelZ * dt;
        const col = this.collision.resolve(fx, this.pos.y + 0.6, fz, this.yaw, 0.45, [0], null, this.pos.x, this.pos.z);
        this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col.x));
        this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col.z));
      }

      const hitFurn = this.streetFeatures?.collideWalker?.(this.pos, 0.36);
      const hitVeg = this.vegetation?.collideWalker?.(this.pos, 0.36);
      const hitPlaces = this.places?.collideWalker?.(this.pos, 0.36);
      if (hitFurn || hitVeg || hitPlaces) {
        const col2 = this.collision.resolve(this.pos.x, this.pos.y + 0.6, this.pos.z, this.yaw, 0.45, [0]);
        this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col2.x));
        this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col2.z));
      }

      const prevPosY = this.pos.y;
      const prevWalkVelY = this.walkVelY || 0;
      this.walkVelY = Math.max(-62.0, prevWalkVelY - 25.0 * dt);
      this.pos.y += this.walkVelY * dt;
      const supportQueryY = Math.max(this.pos.y, prevPosY);

      const surf = this.sampleRoadSurface(this.pos.x, supportQueryY, this.pos.z);
      const minTerrY = Math.max(
        getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.16,
        getChunkTerrainMeshElevation(this.pos.x, this.pos.z) + 0.08
      );
      const roofY = this.getRoofSupportAt(this.pos.x, supportQueryY, this.pos.z);
      const shipDeck = this.maritime?.getDeckHeightAt?.(this.pos.x, this.pos.z, supportQueryY + 1.2);
      const airRoofY = this.airliner?.getSupportHeightAt?.(this.pos.x, this.pos.z, supportQueryY + 1.2) ?? -Infinity;
      const groundY = Math.max(
        surf ? Math.max(surf.y, minTerrY) : minTerrY,
        roofY + 0.12,
        shipDeck && Number.isFinite(shipDeck.y) ? shipDeck.y : -Infinity,
        Number.isFinite(airRoofY) ? airRoofY : -Infinity
      );
      if (surf) {
        this.currentRoadName = surf.seg.name;
        this._noteRoadZh(surf.seg);
        this.currentLayer = surf.seg.layer;
      }

      // Check for unsupported open water (sea / river drowning death)
      const inWater = this.water && this.water.isPointInWater(this.pos.x, this.pos.z);
      const waterY = inWater ? this.water.getWaterSurfaceY(this.pos.x, this.pos.z) : -Infinity;
      const supportedAboveWater = inWater && (
        this.water._roadSupports(surf, this.pos.x, this.pos.z, waterY) ||
        roofY > waterY + 0.5 ||
        (shipDeck && Number.isFinite(shipDeck.y) && shipDeck.y > waterY + 0.35) ||
        (Number.isFinite(airRoofY) && airRoofY > waterY + 0.5)
      );

      if (inWater && !supportedAboveWater && this.pos.y <= waterY + 0.45) {
        this.pos.y = Math.min(this.pos.y, waterY);
        this.walkVelY = 0;
        this.isGrounded = true;
        this._fallPeakY = this.pos.y;
        this._bailingOutMidAir = false;
        this.avatarMesh.position.copy(this.pos);
        if (this.walkerWeapons) {
          this.walkerWeapons.killPlayer("DROWNED IN THE SEA");
        }
        return;
      }

      if (this.pos.y <= groundY + 0.08 && this.walkVelY <= 0) {
        const fallDrop = (this._fallPeakY ?? groundY) - groundY;
        this.pos.y = groundY;
        this.walkVelY = 0;
        this.isGrounded = true;
        this._fallPeakY = groundY;
        this._bailingOutMidAir = false;
        // Fatal above a 14 m drop (peak to landing). Height, not landing speed: the speed test used the
        // previous frame's value, so it depended on frame rate and already fired at about 6 m.
        if (fallDrop > 14.0) {
          this.avatarMesh.position.copy(this.pos);
          if (this.walkerWeapons) {
            this.walkerWeapons.killPlayer("FELL TO DEATH");
          }
          return;
        }
      } else if (this.pos.y > groundY + 0.25) {
        if (this.isGrounded) {
          this.isGrounded = false;
          this._fallPeakY = Math.max(this._fallPeakY ?? this.pos.y, this.pos.y);
        } else {
          this._fallPeakY = Math.max(this._fallPeakY ?? this.pos.y, this.pos.y);
        }
      }

      const inFreefall = this.isInFreefall();
      if (inFreefall) {
        this._freefallTime = (this._freefallTime || 0) + dt;
      } else {
        this._freefallTime = 0;
        this._freefallVelX = 0;
        this._freefallVelZ = 0;
      }

      this.avatarMesh.position.copy(this.pos);
      const {
        leftLeg, rightLeg, leftArm, rightArm,
        leftForearm, rightForearm, leftCalf, rightCalf,
        head, torso, hips
      } = this.avatarMesh.userData;

      if (inFreefall) {
        const t = this._freefallTime;
        // 3D whole-body somersaulting, barrel-rolling, and yaw spin during freefall
        const tumblePitch = t * 3.8 + Math.sin(t * 2.3) * 0.65;
        const tumbleYaw = this.yaw + t * 2.4 + Math.cos(t * 1.9) * 0.5;
        const tumbleRoll = Math.sin(t * 3.1) * 0.95 + t * 1.7;
        this.avatarMesh.rotation.set(tumblePitch, tumbleYaw, tumbleRoll);

        // Multi-joint articulated limb flailing: windmilling arms, flexing elbows, pedaling/scissoring legs & knees
        if (leftArm) {
          leftArm.rotation.set(
            -1.4 + Math.sin(t * 11.5) * 1.15,
            Math.cos(t * 8.7) * 0.55,
            -1.45 - Math.sin(t * 7.3) * 0.55
          );
        }
        if (rightArm) {
          rightArm.rotation.set(
            -1.4 + Math.cos(t * 10.3 + 0.8) * 1.15,
            -Math.sin(t * 9.1) * 0.55,
            1.45 + Math.cos(t * 6.9 + 0.5) * 0.55
          );
        }
        if (leftForearm) leftForearm.rotation.set(-0.65 - 0.55 * Math.sin(t * 13.7), 0, 0);
        if (rightForearm) rightForearm.rotation.set(-0.65 - 0.55 * Math.cos(t * 12.9 + 0.6), 0, 0);
        if (leftLeg) {
          leftLeg.rotation.set(
            Math.sin(t * 9.8) * 0.95,
            Math.sin(t * 5.7) * 0.25,
            -0.28 - Math.abs(Math.sin(t * 6.4)) * 0.35
          );
        }
        if (rightLeg) {
          rightLeg.rotation.set(
            -Math.sin(t * 9.8 + 0.4) * 0.95,
            -Math.cos(t * 5.3) * 0.25,
            0.28 + Math.abs(Math.cos(t * 6.1)) * 0.35
          );
        }
        if (leftCalf) leftCalf.rotation.set(0.55 + 0.50 * Math.sin(t * 11.2), 0, 0);
        if (rightCalf) rightCalf.rotation.set(0.55 + 0.50 * Math.cos(t * 10.8 + 0.7), 0, 0);
        if (head) head.rotation.set(-0.45 + Math.sin(t * 7.2) * 0.35, Math.sin(t * 5.4) * 0.55, Math.cos(t * 6.1) * 0.25, 'YXZ');
        if (torso) torso.rotation.set(-0.22 + Math.sin(t * 6.5) * 0.28, Math.sin(t * 4.8) * 0.38, Math.cos(t * 5.2) * 0.22, 'YXZ');
        if (hips) hips.rotation.set(Math.cos(t * 6.5) * 0.20, -Math.sin(t * 4.8) * 0.25, Math.sin(t * 5.2) * 0.20, 'YXZ');
      } else {
        this.avatarMesh.rotation.set(0, this.yaw, 0);
        if (leftLeg) { leftLeg.rotation.y = 0; leftLeg.rotation.z = 0; }
        if (rightLeg) { rightLeg.rotation.y = 0; rightLeg.rotation.z = 0; }
        if (!this.isGrounded) {
          if (leftLeg) leftLeg.rotation.x = 0;
          if (rightLeg) rightLeg.rotation.x = 0;
          if (!this.walkerWeapons || !this.walkerWeapons.isArmed()) {
            if (leftArm) leftArm.rotation.set(0, 0, 0);
            if (rightArm) rightArm.rotation.set(0, 0, 0);
          }
        } else if (this.speed > 0.3) {
          this.walkAnimTime += dt * (isNitro ? 16 : 9);
          const swing = Math.sin(this.walkAnimTime) * 0.65;
          if (leftLeg) leftLeg.rotation.x = swing;
          if (rightLeg) rightLeg.rotation.x = -swing;
          if (!this.walkerWeapons || !this.walkerWeapons.isArmed()) {
            if (leftArm) { leftArm.rotation.x = -swing * 0.8; leftArm.rotation.y = 0; leftArm.rotation.z = 0; }
            if (rightArm) { rightArm.rotation.x = swing * 0.8; rightArm.rotation.y = 0; rightArm.rotation.z = 0; }
          }
        } else {
          if (leftLeg) leftLeg.rotation.x = 0;
          if (rightLeg) rightLeg.rotation.x = 0;
          if (!this.walkerWeapons || !this.walkerWeapons.isArmed()) {
            if (leftArm) leftArm.rotation.set(0, 0, 0);
            if (rightArm) rightArm.rotation.set(0, 0, 0);
          }
        }
      }

      const mo = this.avatarMesh.userData.motion; // [human-motion] locomotion state for the avatar's procedural pose
      if (mo) {
        mo.speed = this.speed;
        mo.grounded = this.isGrounded;
        mo.vy = this.walkVelY;
        mo.sprint = isNitro;
        mo.freefall = inFreefall;
        mo.freefallTime = this._freefallTime || 0;
        mo.dead = Boolean(this.walkerWeapons && this.walkerWeapons.playerDead);
        mo.punch = this._punchTimer > 0 ? 1 - this._punchTimer / (this._punchDuration || 0.32) : -1;
        mo.punchHand = this._punchHand;
        mo.t = performance.now();
      }

      if (this._punchTimer > 0) {
        this._punchTimer = Math.max(0, this._punchTimer - dt);
        const dur = this._punchDuration || 0.32;
        const progress = 1 - this._punchTimer / dur;
        const arc = Math.sin(Math.min(1, Math.max(0.18, progress)) * Math.PI);
        const punchArm = this._punchHand === "R" ? rightArm : leftArm;
        const guardArm = this._punchHand === "R" ? leftArm : rightArm;
        if (punchArm) {
          punchArm.rotation.x = -1.65 * arc;
          punchArm.rotation.z = (this._punchHand === "R" ? -0.22 : 0.22) * arc;
        }
        if (guardArm) {
          guardArm.rotation.x = -0.55 * arc;
        }
        const twistSign = this._punchHand === "R" ? 1 : -1;
        this.avatarMesh.rotation.y = this.yaw + twistSign * 0.24 * arc;
        if (progress < 0.45) {
          const lungeStep = 2.4 * dt;
          const lx = this.pos.x + Math.sin(this.yaw) * lungeStep;
          const lz = this.pos.z + Math.cos(this.yaw) * lungeStep;
          const col = this.collision.resolve(lx, this.pos.y + 0.6, lz, this.yaw, 0.45, [0], null, this.pos.x, this.pos.z);
          const wk = this.water.resolveWalk(this.pos.x, this.pos.z, col.x, col.z, this.pos.y);
          this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, wk.x));
          this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, wk.z));
          this.avatarMesh.position.copy(this.pos);
        }
      }

      updateEntityNitroVfx(this.avatarMesh, isNitro && this.speed > 2.0, this.speed, this.vfxTime);
      updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
      updateEntityNitroVfx(this.heliMesh, false, 0, this.vfxTime);
      return;
    }

    // DRIVE MODE
    if (this.water.updateDrive(dt)) { // fix/water: sinking + respawn sequence, engine input disabled
      this.nitroActive = false;
      this._driveLatVel = 0;
      this._driveDriftSlip = 0;
      this._skidActive = false;
      this._resetBrakeLights();
      updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
      return;
    }
    if (this.vehicleDamage && this.vehicleDamage.updateDrive(dt)) { // [car-explosions] car destroyed -> respawn
      this.nitroActive = false;
      this._driveLatVel = 0;
      this._driveDriftSlip = 0;
      this._skidActive = false;
      this._resetBrakeLights();
      return;
    }
    const spec = VEHICLE_SPECS[this.vehicleIdx];
    const isTank = this.isDrivingTank();
    const rawThrottle =
      (this.keys.has("KeyW") || (!isTank && this.keys.has("ArrowUp")) ? 1 : 0) -
      (this.keys.has("KeyS") || (!isTank && this.keys.has("ArrowDown")) ? 1 : 0);
    const rawSteer =
      (this.keys.has("KeyA") || (!isTank && this.keys.has("ArrowLeft")) ? 1 : 0) -
      (this.keys.has("KeyD") || (!isTank && this.keys.has("ArrowRight")) ? 1 : 0);
    if ((rawThrottle !== 0 || rawSteer !== 0) && this.fsd && this.fsd.active) {
      this.stopFsd();
    }
    let throttle = rawThrottle;
    let steerInput = rawSteer;
    let handbrake = !isTank && this.keys.has("Space");

    if (this.fsd && this.fsd.active) {
      const fsdDriveOut = this._applyDriveFsd(dt, spec);
      throttle = fsdDriveOut.throttle;
      steerInput = fsdDriveOut.steerInput;
      handbrake = fsdDriveOut.handbrake;
    } else {
      this._fsdBraking = false;
    }
    const isNitro = shiftPressed && throttle > 0 && !(this.poiVenues && this.poiVenues.nitroEmpty); // [venues-poi] nitro tank
    this.nitroActive = isNitro;

    const evalSupportAt = (x, z, refY) => {
      const meshY = getChunkTerrainMeshElevation(x, z);
      const demY = getBeijingTerrainElevation(x, z);
      const baseTerr = Math.max(meshY + 0.08, demY + 0.16);
      let rSurf = this.sampleRoadSurface(x, refY, z);
      if (!rSurf && refY > baseTerr + 3.0) {
        rSurf = this.sampleRoadSurface(x, baseTerr, z);
      }
      let bestY = rSurf ? Math.max(rSurf.y, baseTerr) : baseTerr;
      const shipDeck = this.maritime?.getDeckHeightAt?.(x, z, refY + 1.5);
      if (shipDeck && Number.isFinite(shipDeck.y) && shipDeck.y > bestY) {
        bestY = shipDeck.y;
      }
      return {
        y: bestY,
        surf: rSurf,
      };
    };

    const axleHalfSpan = Math.max(1.6, (spec.length || 4.6) * 0.38);
    const sinY0 = Math.sin(this.yaw);
    const cosY0 = Math.cos(this.yaw);
    const fSupPre = evalSupportAt(this.pos.x + sinY0 * axleHalfSpan, this.pos.z + cosY0 * axleHalfSpan, this.pos.y);
    const rSupPre = evalSupportAt(this.pos.x - sinY0 * axleHalfSpan, this.pos.z - cosY0 * axleHalfSpan, this.pos.y);
    const slopeDyPre = fSupPre.y - rSupPre.y;
    const slopeAngle = (this.isGrounded && Math.abs(slopeDyPre) < Math.max(3.4, axleHalfSpan * 2.4))
      ? Math.atan2(slopeDyPre, axleHalfSpan * 2.0)
      : 0;
    const slopeDeg = (Math.abs(slopeAngle) * 180) / Math.PI;
    const climbingUp = (throttle > 0 && slopeAngle > 0) || (throttle < 0 && slopeAngle < 0);
    const climbDeg = climbingUp ? slopeDeg : 0;
    const slopeTraction = climbDeg <= 26 ? 1.0 : climbDeg >= 38 ? 0.0 : 1.0 - (climbDeg - 26) / 12.0;

    const mouseIdleSec = (performance.now() - this.lastMouseOrbitTime) * 0.001;
    const nitro = spec.nitroMult || 1.45; // each vehicle's own nitro top-speed multiplier
    const maxSpd = isNitro ? spec.maxSpeed * nitro : spec.maxSpeed;
    const speedRatio = Math.min(1, Math.abs(this.speed) / maxSpd);
    const drifting = handbrake && this.isGrounded && Math.abs(this.speed) > 10 && Math.abs(steerInput) > 0.1;

    if (this.isGrounded && (Math.abs(this.speed) >= 0.05 || throttle !== 0 || slopeDeg >= 6)) {
      this.speed -= 9.81 * Math.sin(slopeAngle) * dt;
    }

    if (!this.isGrounded) {
      // In mid-air, wheels have no ground traction: throttle & brake do not push/stop the car
      const airDrag = (1.2 + speedRatio * 2.2) * dt;
      if (Math.abs(this.speed) <= airDrag) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * airDrag;
    } else if (handbrake && !drifting) {
      const decel = spec.brake * 1.45 * dt;
      if (Math.abs(this.speed) <= decel) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * decel;
    } else if (drifting) {
      const driftScrub = Math.min(spec.brake * 0.22, 8.5) * dt;
      if (throttle > 0 && slopeTraction > 0) {
        const maintain = (1.0 - speedRatio * 0.65) * spec.accel * 0.42 * slopeTraction * dt;
        this.speed = Math.min(maxSpd, this.speed + maintain - Math.sign(this.speed) * driftScrub * 0.5);
      } else if (Math.abs(this.speed) <= driftScrub) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * driftScrub;
      }
    } else if (throttle > 0) {
      const curveFloor = isNitro ? 0.55 : 0.35;
      const torque = (1.0 - speedRatio * (1.0 - curveFloor)) * spec.accel * (isNitro ? 1.45 * 1.15 : 1.0) * slopeTraction;
      this.speed = Math.min(maxSpd, this.speed + torque * dt);
    } else if (throttle < 0) {
      if (this.speed > 1.0) {
        this.speed = Math.max(0, this.speed - spec.brake * dt);
      } else {
        this.speed = Math.max(-maxSpd * 0.35, this.speed - spec.accel * 0.7 * slopeTraction * dt);
      }
    } else {
      const drag = (2.8 + speedRatio * 4.5) * dt;
      if (Math.abs(this.speed) <= drag) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * drag;
    }

    const isFsdDriving = Boolean(this.fsd && this.fsd.active);
    const absDriveSpd = Math.abs(this.speed);
    if (isFsdDriving) {
      this._steerHoldTime = 0;
      const maxSteer = THREE.MathUtils.lerp(spec.steerLow, spec.steerHigh, speedRatio);
      const targetSteer = steerInput * maxSteer * (handbrake ? 1.35 : 1.0);
      this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, 10.0 * dt));
    } else {
      // Progressive keyboard steering filter + real road-speed power steering attenuation
      if (steerInput !== 0 && Math.sign(steerInput) === Math.sign(this._lastSteerSign || steerInput)) {
        this._steerHoldTime = Math.min(1.0, (this._steerHoldTime || 0) + dt);
      } else {
        this._steerHoldTime = 0;
      }
      this._lastSteerSign = Math.sign(steerInput);

      const holdT = Math.min(1, (this._steerHoldTime || 0) / 0.42);
      const holdCurve = 0.34 + 0.66 * (holdT * holdT * (3 - 2 * holdT));

      // Attenuate steering lock by actual ground speed (0..45 m/s = 0..162 km/h)
      const roadSpeedT = Math.min(1, absDriveSpd / 45.0);
      const manualLowLock = Math.min(spec.steerLow || 0.42, 0.36);
      const manualHighLock = Math.min(spec.steerHigh || 0.10, 0.075);
      const maxSteer = THREE.MathUtils.lerp(manualLowLock, manualHighLock, Math.pow(roadSpeedT, 0.72));
      const targetSteer = steerInput * maxSteer * holdCurve * (handbrake ? 1.25 : 1.0);

      const isCenteringOrCounter =
        steerInput === 0 || (this.steerAngle !== 0 && Math.sign(steerInput) !== Math.sign(this.steerAngle));
      const steerLerpRate = isCenteringOrCounter ? 12.0 : 5.2;
      this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, steerLerpRate * dt));
      if (steerInput === 0 && Math.abs(this.steerAngle) < 0.002) this.steerAngle = 0;
    }

    let turnRate = 0;
    if (absDriveSpd > 0.15) {
      turnRate = (this.speed / spec.length) * Math.tan(this.steerAngle);
      if (!this.isGrounded) {
        turnRate *= 0.10; // no tire steering authority in mid-air
      } else if (!isFsdDriving) {
        const maxYawRate =
          THREE.MathUtils.lerp(
            1.08,
            0.38,
            Math.min(1, Math.max(0, (absDriveSpd - 8.0) / 52.0))
          ) * (handbrake ? 1.32 : 1.0);
        turnRate = THREE.MathUtils.clamp(turnRate, -maxYawRate, maxYawRate);
      }
      this.yaw += turnRate * dt;
      if (mouseIdleSec > 0.9) {
        if (
          this.keys.has("KeyA") ||
          this.keys.has("ArrowLeft") ||
          this.keys.has("KeyD") ||
          this.keys.has("ArrowRight")
        ) {
          this.camYaw += turnRate * dt * 0.35;
        }
        // Stay behind the car even when reversing (GTA): a reverse-facing camera mirrors A/D on screen.
        this.camYaw += this._angleDiff(this.camYaw, this.yaw) * Math.min(1, 2.8 * dt);
      }
    }

    // 2D lateral slip / drift velocity (normal tires stay planted; Space handbrake at speed drops rear grip)
    if (this.isGrounded && !isFsdDriving) {
      if (absDriveSpd > 8.0) {
        const slipGain = drifting ? 1.25 : 0.85;
        this._driveLatVel += (-turnRate * this.speed * slipGain) * dt;
      }
      const latGrip = drifting ? 1.85 : 10.5;
      this._driveLatVel *= Math.exp(-latGrip * dt);
      const maxLat = Math.max(12.0, absDriveSpd * 0.65);
      this._driveLatVel = THREE.MathUtils.clamp(this._driveLatVel, -maxLat, maxLat);
      if (Math.abs(this._driveLatVel) < 0.02 && absDriveSpd < 0.2) this._driveLatVel = 0;
      this._driveDriftSlip = THREE.MathUtils.clamp(Math.abs(this._driveLatVel) / 10.0, 0, 1);
    } else if (!this.isGrounded) {
      this._driveLatVel *= Math.exp(-1.5 * dt);
      this._driveDriftSlip = 0;
    } else {
      this._driveLatVel = 0;
      this._driveDriftSlip = 0;
    }

    // fix/water: swept collision in <= 0.75 m sub-steps (no tunnelling at 230 km/h+); road/terrain support
    // is sampled every ~4 m as before, and the water check runs before the terrain floor clamp.
    const fwdX = Math.sin(this.yaw), fwdZ = Math.cos(this.yaw);
    const latX = Math.cos(this.yaw), latZ = -Math.sin(this.yaw);
    const vx = fwdX * this.speed + latX * this._driveLatVel;
    const vz = fwdZ * this.speed + latZ * this._driveLatVel;
    const totalMove = Math.hypot(this.speed, this._driveLatVel) * dt;
    const steps = Math.max(1, Math.min(32, Math.ceil(totalMove / 0.75)));
    const supportSteps = Math.max(1, Math.min(6, Math.ceil(totalMove / 4.0)));
    const supportEvery = Math.max(1, Math.floor(steps / supportSteps));
    const stepDt = dt / steps;
    const isPlaneSpec = spec.id === "fighter_jet" || spec.id === "propeller_plane" || spec.id === "plane";
    const colRad = Math.max(1.25, (spec.width || 2.1) * 0.55);
    const colSpan = isPlaneSpec ? 11.5 : (spec.length || 4.8);
    for (let s = 0; s < steps; s++) {
      const nx = this.pos.x + vx * stepDt;
      const nz = this.pos.z + vz * stepDt;
      const col = this.collision.resolveCar(nx, this.pos.y, nz, this.yaw, spec, this.pos.x, this.pos.z);
      this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col.x));
      this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, col.z));
      if (col.hit) {
        this._driveLatVel *= 0.45;
        const impact = this.collision.applyImpact(col.nx, col.nz);
        if (impact > 0 && !isTank && this.vehicleDamage) this.vehicleDamage.crashPlayer(impact, 1, "wall"); // [crash-damage]
      }
      // Collide player vehicle / plane against all airliners (parked, hero, runway, sky)
      if (this.airliner) {
        const airHit = this.airliner.resolveExternalCollision(
          this.pos,
          this.yaw,
          colRad,
          colSpan,
          { x: vx, y: this.driveVelY || 0, z: vz },
          isPlaneSpec
        );
        if (airHit && airHit.hit) {
          this._driveLatVel *= 0.45;
          this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, this.pos.x));
          this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, this.pos.z));
          const impact = this.collision.applyImpact(airHit.nx, airHit.nz);
          if (impact > 0 && !isTank && this.vehicleDamage) this.vehicleDamage.crashPlayer(impact, 1, "wall");
        }
      }
      // Collide player vehicle / plane against maritime ships & boats
      if (this.maritime && typeof this.maritime.resolveAircraftCollision === "function") {
        const shipHit = this.maritime.resolveAircraftCollision(
          this.pos,
          colRad,
          isPlaneSpec ? colSpan * 0.5 : 0,
          this.pos.y + 1.1,
          this.yaw,
          { x: vx, y: this.driveVelY || 0, z: vz },
          { halfLen: (spec.length || 4.8) * 0.5, halfH: (spec.height || 1.5) * 0.5, applyPosition: true }
        );
        if (shipHit && shipHit.hit && !shipHit.isDeckContact) {
          this._driveLatVel *= 0.45;
          this.pos.x = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, this.pos.x));
          this.pos.z = Math.max(-HALF_WORLD + 20, Math.min(HALF_WORLD - 20, this.pos.z));
          const impact = this.collision.applyImpact(shipHit.nx, shipHit.nz);
          if (impact > 0 && !isTank && this.vehicleDamage) this.vehicleDamage.crashPlayer(impact, 1, "wall");
        }
      }
      if ((s + 1) % supportEvery !== 0 && s !== steps - 1) continue;
      const stepCenter = evalSupportAt(this.pos.x, this.pos.z, this.pos.y);
      if (this.water.tryEnterWater(stepCenter.surf)) return;
      if (this.pos.y < stepCenter.y) {
        this.pos.y = stepCenter.y;
        this.driveVelY = 0;
      }
    }
    this.speed *= this.vegetation.ram(this.pos, this.yaw, this.speed, spec, this.isDrivingTank()); // [tree-damage] knock trees down
    if (this.streetFeatures) this.speed *= this.streetFeatures.collideVehicle(this.pos, this.yaw, this.speed, spec); // [prop-damage]
    if (this.places) this.speed *= this.places.collideVehicle(this.pos, this.yaw, this.speed, spec);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const centerSup = evalSupportAt(this.pos.x, this.pos.z, this.pos.y);
    const frontSup = evalSupportAt(this.pos.x + sinY * axleHalfSpan, this.pos.z + cosY * axleHalfSpan, this.pos.y);
    const rearSup = evalSupportAt(this.pos.x - sinY * axleHalfSpan, this.pos.z - cosY * axleHalfSpan, this.pos.y);

    // Ensure vehicle center sits on or above the bridge of front/center/rear axles so neither wheels nor bumpers clip into hills;
    // when driving off an elevated bridge deck (pos.y > minSupportY + 0.25), integrate gravitational free-fall (g = 22 m/s^2).
    const minSupportY = Math.max(centerSup.y, (frontSup.y + rearSup.y) * 0.5);
    const { chassis, wheels, frontSteerPivots } = this.vehicleMesh.userData;
    const reducedMotion = this._prefersReducedMotion();
    const wasAirborne = !this.isGrounded;
    if (this.pos.y <= minSupportY + 0.22 && (this.driveVelY || 0) <= 0) {
      if (wasAirborne) {
        const impactVy = Math.abs(this.driveVelY || 0);
        if (impactVy > 4.5) {
          if (chassis) chassis.position.y = -Math.min(0.24, (impactVy - 4.0) * 0.022);
          if (this.nitroFx && !reducedMotion) this.nitroFx.shake = Math.min(0.8, impactVy * 0.04);
          if (impactVy > 12.0 && !isTank && this.vehicleDamage) {
            const dmg = (impactVy - 10.0) * 4.2;
            this.vehicleDamage.crashPlayer(dmg, 1, "landing");
          }
        }
      }
      this.pos.y = minSupportY;
      this.driveVelY = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
      this.driveVelY = (this.driveVelY || 0) - 22.0 * dt;
      this.pos.y += this.driveVelY * dt;
      if (this.pos.y <= minSupportY) {
        const impactVy = Math.abs(this.driveVelY || 0);
        if (impactVy > 4.5) {
          if (chassis) chassis.position.y = -Math.min(0.24, (impactVy - 4.0) * 0.022);
          if (this.nitroFx && !reducedMotion) this.nitroFx.shake = Math.min(0.8, impactVy * 0.04);
          if (impactVy > 12.0 && !isTank && this.vehicleDamage) {
            const dmg = (impactVy - 10.0) * 4.2;
            this.vehicleDamage.crashPlayer(dmg, 1, "landing");
          }
        }
        this.pos.y = minSupportY;
        this.driveVelY = 0;
        this.isGrounded = true;
      }
    }

    this.water.recordSafe(dt, centerSup.surf); // fix/water: respawn pose
    if (centerSup.surf) {
      this.currentRoadName = centerSup.surf.seg.name;
      this._noteRoadZh(centerSup.surf.seg);
      this.currentLayer = centerSup.surf.seg.layer;
    } else {
      this.currentLayer = 0;
    }

    this.vehicleMesh.position.copy(this.pos);
    this.vehicleMesh.rotation.y = this.yaw;
    const rawSlopeDy = frontSup.y - rearSup.y;
    const trueSlopePitch = Math.abs(rawSlopeDy) < 3.4 ? Math.atan2(rawSlopeDy, axleHalfSpan * 2.0) : 0;
    const longAccel = (this.speed - (this._prevDriveSpeed || 0)) / Math.max(dt, 0.001);
    this._prevDriveSpeed = this.speed;
    const squatPitch = THREE.MathUtils.clamp(longAccel * 0.0028, -0.045, 0.045);
    this.vehicleMesh.rotation.x = THREE.MathUtils.lerp(
      this.vehicleMesh.rotation.x,
      -THREE.MathUtils.clamp(trueSlopePitch + squatPitch, -0.26, 0.26),
      Math.min(1, 14 * dt)
    );

    if (chassis) {
      chassis.position.y = THREE.MathUtils.lerp(chassis.position.y || 0, 0, Math.min(1, 14 * dt));
      const targetRoll = -this.steerAngle * speedRatio * 0.18;
      chassis.rotation.z = THREE.MathUtils.lerp(chassis.rotation.z, targetRoll, Math.min(1, 12 * dt));
      const targetSlipYaw = (this.isGrounded && absDriveSpd > 2.0)
        ? THREE.MathUtils.clamp(Math.atan2(-this._driveLatVel, Math.max(6.0, absDriveSpd)) * 0.85, -0.42, 0.42)
        : 0;
      chassis.rotation.y = THREE.MathUtils.lerp(chassis.rotation.y || 0, targetSlipYaw, Math.min(1, 10 * dt));
    }

    for (const piv of frontSteerPivots) {
      piv.rotation.y = this.steerAngle;
    }
    for (const w of wheels) {
      w.rotation.x += (this.speed * dt) / 0.36;
    }
    updateVehicleDriver(this.vehicleMesh, this.avatarMesh, this.steerAngle); // [drivers]

    const isBraking = !this.fsdActive
      ? (handbrake || (throttle < -0.1 && this.speed > 1.5))
      : (this._fsdBraking || false);
    this._updateBrakeLights(dt, isBraking);
    this._updateDriftVfx(dt, rearSup.y, handbrake);

    updateEntityNitroVfx(this.vehicleMesh, isNitro && Math.abs(this.speed) > 1.5, this.speed, this.vfxTime);
    updateEntityNitroVfx(this.avatarMesh, false, 0, this.vfxTime);
    updateEntityNitroVfx(this.heliMesh, false, 0, this.vfxTime);
  }

  _initDriftAndBrakeVfx() {
    this._brakeLightAlpha = 0;
    this._fsdBraking = false;

    // Pre-allocated zero-allocation Tire Skid Mark Pool (1 draw call)
    const skidGeo = new THREE.BufferGeometry();
    this._skidPosArr = new Float32Array(MAX_SKID_QUADS * 4 * 3);
    const skidIndices = new Uint16Array(MAX_SKID_QUADS * 6);
    for (let q = 0; q < MAX_SKID_QUADS; q++) {
      const v = q * 4;
      const k = q * 6;
      skidIndices[k] = v;
      skidIndices[k + 1] = v + 1;
      skidIndices[k + 2] = v + 2;
      skidIndices[k + 3] = v;
      skidIndices[k + 4] = v + 2;
      skidIndices[k + 5] = v + 3;
    }
    this._skidPosAttr = new THREE.BufferAttribute(this._skidPosArr, 3);
    this._skidPosAttr.setUsage(THREE.DynamicDrawUsage);
    skidGeo.setAttribute("position", this._skidPosAttr);
    skidGeo.setIndex(new THREE.BufferAttribute(skidIndices, 1));
    this._skidMesh = new THREE.Mesh(
      skidGeo,
      new THREE.MeshBasicMaterial({
        color: 0x14161a,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        side: THREE.DoubleSide,
      })
    );
    this._skidMesh.frustumCulled = false;
    this._skidMesh.renderOrder = 2;
    this.scene.add(this._skidMesh);
    this._skidHead = 0;
    this._skidActive = false;
    this._skidPrevLX = 0;
    this._skidPrevLY = 0;
    this._skidPrevLZ = 0;
    this._skidPrevRX = 0;
    this._skidPrevRY = 0;
    this._skidPrevRZ = 0;

    // Pre-allocated zero-allocation Drift Tire Smoke Pool (1 draw call)
    const smokeGeo = new THREE.BufferGeometry();
    this._smokePosArr = new Float32Array(MAX_SMOKE * 3);
    this._smokeSizeArr = new Float32Array(MAX_SMOKE);
    this._smokeAlphaArr = new Float32Array(MAX_SMOKE);
    this._smokeVelArr = new Float32Array(MAX_SMOKE * 3);
    this._smokeAgeArr = new Float32Array(MAX_SMOKE);
    this._smokeAgeArr.fill(-1);
    this._smokePosAttr = new THREE.BufferAttribute(this._smokePosArr, 3);
    this._smokePosAttr.setUsage(THREE.DynamicDrawUsage);
    this._smokeSizeAttr = new THREE.BufferAttribute(this._smokeSizeArr, 1);
    this._smokeSizeAttr.setUsage(THREE.DynamicDrawUsage);
    this._smokeAlphaAttr = new THREE.BufferAttribute(this._smokeAlphaArr, 1);
    this._smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute("position", this._smokePosAttr);
    smokeGeo.setAttribute("aSize", this._smokeSizeAttr);
    smokeGeo.setAttribute("aAlpha", this._smokeAlphaAttr);
    this._smokeMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: "attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float uScale; void main() { vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aAlpha > 0.002 ? clamp(aSize * (uScale / max(-mv.z, 0.5)), 2.0, 140.0) : 0.0; gl_Position = projectionMatrix * mv; }",
      fragmentShader: "varying float vAlpha; void main() { if (vAlpha <= 0.002) discard; vec2 uv = gl_PointCoord - vec2(0.5); float d = length(uv) * 2.0; if (d >= 1.0) discard; float soft = pow(1.0 - d, 1.65); gl_FragColor = vec4(0.84, 0.86, 0.89, soft * vAlpha); }",
      transparent: true,
      depthWrite: false,
    });
    this._smokePoints = new THREE.Points(smokeGeo, this._smokeMat);
    this._smokePoints.frustumCulled = false;
    this._smokePoints.visible = false;
    this._smokePoints.renderOrder = 4;
    this.scene.add(this._smokePoints);
    this._smokeHead = 0;
    this._smokeSpawnTimer = 0;
  }

  _clearDriftVfx() {
    if (this._skidPosArr) {
      this._skidPosArr.fill(0);
      this._skidHead = 0;
      this._skidActive = false;
      this._skidPosAttr.needsUpdate = true;
    }
    if (this._smokeAgeArr) {
      this._smokeAgeArr.fill(-1);
      this._smokeAlphaArr.fill(0);
      this._smokeSizeArr.fill(0);
      this._smokePosAttr.needsUpdate = true;
      this._smokeSizeAttr.needsUpdate = true;
      this._smokeAlphaAttr.needsUpdate = true;
      this._smokePoints.visible = false;
      this._smokeSpawnTimer = 0;
    }
  }

  _resetBrakeLights(mesh = this.vehicleMesh) {
    this._brakeLightAlpha = 0;
    this._fsdBraking = false;
    const ud = mesh && mesh.userData;
    if (!ud) return;
    if (ud.tailLightMat) {
      ud.tailLightMat.color.copy(TAIL_LAMP_RUN_COLOR);
      if (ud.tailLightMat.emissive) {
        ud.tailLightMat.emissive.copy(TAIL_LAMP_RUN_COLOR);
        ud.tailLightMat.emissiveIntensity = 0.35;
      }
    }
    if (ud.rearLightPool && ud.rearLightPool.intensity !== undefined) {
      ud.rearLightPool.intensity = 0;
    }
  }

  _updateBrakeLights(dt, isBraking) {
    const target = isBraking ? 1 : 0;
    const rate = isBraking ? 18 : 10;
    this._brakeLightAlpha = THREE.MathUtils.lerp(this._brakeLightAlpha || 0, target, Math.min(1, rate * dt));
    const tailMat = this.vehicleMesh?.userData?.tailLightMat;
    const nightAmt = this.atmosphere?.nightLights?.on || 0;
    if (tailMat) {
      tailMat.color.lerpColors(TAIL_LAMP_RUN_COLOR, TAIL_LAMP_BRAKE_COLOR, this._brakeLightAlpha);
      if (tailMat.emissive) {
        tailMat.emissive.lerpColors(TAIL_LAMP_RUN_COLOR, TAIL_LAMP_BRAKE_COLOR, this._brakeLightAlpha);
        tailMat.emissiveIntensity = THREE.MathUtils.lerp(
          0.35 + nightAmt * 0.25,
          1.55 + nightAmt * 0.45,
          this._brakeLightAlpha
        );
      }
    }
    const rearLightPool = this.vehicleMesh?.userData?.rearLightPool;
    if (rearLightPool && rearLightPool.intensity !== undefined) {
      rearLightPool.intensity = nightAmt > 0.05
        ? (0.35 + this._brakeLightAlpha * 1.15) * nightAmt
        : 0;
    }
  }

  _stampSkidQuad(px, py, pz, cx, cy, cz) {
    const dx = cx - px;
    const dz = cz - pz;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const nx = (-dz / len) * SKID_HALF_WIDTH;
    const nz = (dx / len) * SKID_HALF_WIDTH;
    const b = this._skidHead * 12;
    const a = this._skidPosArr;
    a[b] = px - nx;     a[b + 1] = py;  a[b + 2] = pz - nz;
    a[b + 3] = px + nx; a[b + 4] = py;  a[b + 5] = pz + nz;
    a[b + 6] = cx + nx; a[b + 7] = cy;  a[b + 8] = cz + nz;
    a[b + 9] = cx - nx; a[b + 10] = cy; a[b + 11] = cz - nz;
    this._skidHead = (this._skidHead + 1) % MAX_SKID_QUADS;
  }

  _spawnSmokePuff(x, y, z, vx, vy, vz) {
    const i = this._smokeHead;
    this._smokeHead = (this._smokeHead + 1) % MAX_SMOKE;
    const j = i * 3;
    this._smokePosArr[j] = x;
    this._smokePosArr[j + 1] = y;
    this._smokePosArr[j + 2] = z;
    this._smokeVelArr[j] = vx;
    this._smokeVelArr[j + 1] = vy;
    this._smokeVelArr[j + 2] = vz;
    this._smokeAgeArr[i] = 0;
    this._smokeSizeArr[i] = 0.72;
    this._smokeAlphaArr[i] = 0.05;
    this._smokePoints.visible = true;
  }

  _updateDriftVfx(dt, groundY, handbrake) {
    if (!this._skidPosArr) return;
    const inWater = Boolean(this._inWater || (this.water && this.water.sink));
    const groundedDrive = this.mode === "drive" && this.isGrounded && !inWater;
    const skidding = groundedDrive && (this._driveDriftSlip > 0.28 || (handbrake && Math.abs(this.speed) > 12));
    const smoking = groundedDrive && !this._prefersReducedMotion() && this._driveDriftSlip > 0.35 && Math.abs(this.speed) > 8;

    if (!skidding && !smoking) {
      this._skidActive = false;
      this._smokeSpawnTimer = 0;
      return;
    }

    const rw = this.vehicleMesh?.userData?.rearWheelOffset;
    const halfTrack = rw ? rw.halfTrack : 0.92;
    const rearZ = rw ? rw.rearZ : -1.35;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const axX = this.pos.x + sinY * rearZ;
    const axZ = this.pos.z + cosY * rearZ;
    const lx = axX - cosY * halfTrack;
    const lz = axZ + sinY * halfTrack;
    const rx = axX + cosY * halfTrack;
    const rz = axZ - sinY * halfTrack;
    const tireY = groundY + 0.04;

    if (skidding) {
      if (!this._skidActive) {
        this._skidPrevLX = lx; this._skidPrevLY = tireY; this._skidPrevLZ = lz;
        this._skidPrevRX = rx; this._skidPrevRY = tireY; this._skidPrevRZ = rz;
        this._skidActive = true;
      } else {
        const dL = Math.hypot(lx - this._skidPrevLX, lz - this._skidPrevLZ);
        const dR = Math.hypot(rx - this._skidPrevRX, rz - this._skidPrevRZ);
        if (dL > 12 || dR > 12) {
          this._skidPrevLX = lx; this._skidPrevLY = tireY; this._skidPrevLZ = lz;
          this._skidPrevRX = rx; this._skidPrevRY = tireY; this._skidPrevRZ = rz;
        } else if (Math.max(dL, dR) >= SKID_MIN_STEP) {
          this._stampSkidQuad(this._skidPrevLX, this._skidPrevLY, this._skidPrevLZ, lx, tireY, lz);
          this._stampSkidQuad(this._skidPrevRX, this._skidPrevRY, this._skidPrevRZ, rx, tireY, rz);
          this._skidPosAttr.needsUpdate = true;
          this._skidPrevLX = lx; this._skidPrevLY = tireY; this._skidPrevLZ = lz;
          this._skidPrevRX = rx; this._skidPrevRY = tireY; this._skidPrevRZ = rz;
        }
      }
    } else {
      this._skidActive = false;
    }

    if (smoking) {
      this._smokeSpawnTimer += dt;
      let bursts = 0;
      while (this._smokeSpawnTimer >= 0.045 && bursts < 2) {
        this._smokeSpawnTimer -= 0.045;
        bursts++;
        const backX = -sinY * 0.28;
        const backZ = -cosY * 0.28;
        const driftSign = Math.sign(this._driveLatVel || 0);
        const latVx = cosY * driftSign * 0.9;
        const latVz = -sinY * driftSign * 0.9;
        this._spawnSmokePuff(
          lx + backX, groundY + 0.22, lz + backZ,
          latVx + (Math.random() - 0.5) * 0.9, 1.35 + Math.random() * 0.75, latVz + (Math.random() - 0.5) * 0.9
        );
        this._spawnSmokePuff(
          rx + backX, groundY + 0.22, rz + backZ,
          latVx + (Math.random() - 0.5) * 0.9, 1.35 + Math.random() * 0.75, latVz + (Math.random() - 0.5) * 0.9
        );
      }
    } else {
      this._smokeSpawnTimer = 0;
    }
  }

  _tickDriftSmokePool(dt) {
    if (!this._smokePoints || !this._smokePoints.visible) return;
    const h = this.renderer?.domElement?.height || window.innerHeight || 720;
    const fovRad = THREE.MathUtils.degToRad(this.camera?.fov || 60);
    this._smokeMat.uniforms.uScale.value = (h * 0.5) / Math.tan(fovRad * 0.5);

    let activeCount = 0;
    const drag = Math.max(0, 1 - 1.8 * dt);
    for (let i = 0; i < MAX_SMOKE; i++) {
      let age = this._smokeAgeArr[i];
      if (age < 0) continue;
      age += dt;
      if (age >= SMOKE_LIFE) {
        this._smokeAgeArr[i] = -1;
        this._smokeAlphaArr[i] = 0;
        this._smokeSizeArr[i] = 0;
      } else {
        this._smokeAgeArr[i] = age;
        const t = age / SMOKE_LIFE;
        const j = i * 3;
        this._smokePosArr[j] += this._smokeVelArr[j] * dt;
        this._smokePosArr[j + 1] += this._smokeVelArr[j + 1] * dt;
        this._smokePosArr[j + 2] += this._smokeVelArr[j + 2] * dt;
        this._smokeVelArr[j] *= drag;
        this._smokeVelArr[j + 1] += 0.45 * dt;
        this._smokeVelArr[j + 2] *= drag;
        this._smokeSizeArr[i] = 0.72 + t * 2.15;
        this._smokeAlphaArr[i] = Math.sin(Math.min(1, t * 5.0) * Math.PI * 0.5) * Math.pow(1.0 - t, 1.45) * 0.36;
        activeCount++;
      }
    }
    this._smokePosAttr.needsUpdate = true;
    this._smokeSizeAttr.needsUpdate = true;
    this._smokeAlphaAttr.needsUpdate = true;
    if (activeCount === 0) this._smokePoints.visible = false;
  }

  _updateCamera(dt) {
    let activeOrbitDist = this.topDownHeight;
    if (this.camMode === "topdown") {
      // Heading-up: screen-up follows camYaw, so camera-relative and vehicle-relative input agree with the screen.
      const viewYaw = this.camYaw + this.camYawOffset;
      const back = this.topDownHeight * 0.24;
      const targetX = this.pos.x - Math.sin(viewYaw) * back;
      const targetY = this.pos.y + this.topDownHeight;
      const targetZ = this.pos.z - Math.cos(viewYaw) * back;
      this.camera.position.set(targetX, targetY, targetZ);
      this.camera.lookAt(this.pos.x, this.pos.y, this.pos.z);
      this.camPivot.copy(this.pos);
      this._camPivotInit = false;
      this._camBank = 0;
      this._camLatLead = 0;
    } else {
      const safeDt = Math.max(0.001, Math.min(dt || 0.016, 0.1));
      const isWalk = this.mode === "walk";
      const inFreefallCam = isWalk && this.isInFreefall();
      const isHeli = this.mode === "helicopter";
      const isAirliner = this.mode === "airliner";
      const isBoat = this.mode === "boat";
      if (isHeli && this.heli) {
        this.camPivot.copy(this.pos);
        this.heli.cameraPivot(this.camPivot, dt); // feature/heli-gta: lagged chase pivot
        this._camPivotInit = true;
      } else if (!this._camPivotInit || this.camPivot.distanceTo(this.pos) > 35) {
        this.camPivot.copy(this.pos);
        this._camPivotInit = true;
      } else {
        const kY = inFreefallCam ? 8 : isWalk ? 11 : (isBoat || isAirliner) ? 14 : 16;
        const kXZ = (isWalk || isBoat || isAirliner) ? 28 : 24;
        const aY = 1 - Math.exp(-kY * safeDt);
        const aXZ = 1 - Math.exp(-kXZ * safeDt);
        this.camPivot.x += (this.pos.x - this.camPivot.x) * aXZ;
        this.camPivot.z += (this.pos.z - this.camPivot.z) * aXZ;
        this.camPivot.y += (this.pos.y - this.camPivot.y) * aY;
      }
      const spec = VEHICLE_SPECS[this.vehicleIdx];
      const isBus = !isWalk && !isHeli && !isAirliner && !isBoat && spec && spec.id === "bus";
      const isUtility = !isWalk && !isHeli && !isAirliner && !isBoat && spec && (spec.id === "ambulance" || spec.id === "tow_truck" || spec.id === "cybertruck");
      const rawBaseDist = isAirliner
        ? this.camMode === "street" ? 42.0 : 68.0
        : isBoat
          ? this.camMode === "street" ? 12.0 : 24.5
          : isHeli
            ? this.camMode === "street" ? 12.5 : 18.5
            : inFreefallCam
              ? this.camMode === "street" ? 3.0 : 4.2
              : isWalk
                ? this.camMode === "street" ? 3.8 : 6.4
                : isBus
                  ? this.camMode === "street" ? 13.5 : 19.5
                  : isUtility
                    ? this.camMode === "street" ? 8.2 : 15.2
                    : this.camMode === "street" ? 6.8 : 13.5;
      const targetBaseDist = rawBaseDist * (this.camZoom || 1.0);
      const targetPivotH = isAirliner
        ? 6.8
        : isBoat
          ? 3.3
          : isHeli
            ? 2.45
            : inFreefallCam
              ? 0.95
              : isWalk
                ? 1.55
              : isBus
                ? this.camMode === "street" ? 3.85 : 4.25
                : isUtility
                  ? this.camMode === "street" ? 2.05 : 2.35
                  : this.camMode === "street" ? 1.65 : 1.95;
      const targetLookAhead = isAirliner ? 6.0 : isBoat ? 8.5 : isHeli ? 10.5 : inFreefallCam ? 0.35 : isWalk ? 4.5 : isBus ? 9.0 : 6.5;
      const blendA = 1 - Math.exp(-7.5 * safeDt);
      if (this._camPivotH == null || !Number.isFinite(this._camPivotH)) this._camPivotH = targetPivotH;
      else this._camPivotH += (targetPivotH - this._camPivotH) * blendA;
      if (this._camDist == null || !Number.isFinite(this._camDist)) this._camDist = targetBaseDist;
      else this._camDist += (targetBaseDist - this._camDist) * blendA;
      if (this._camLookAhead == null || !Number.isFinite(this._camLookAhead)) this._camLookAhead = targetLookAhead;
      else this._camLookAhead += (targetLookAhead - this._camLookAhead) * blendA;
      const baseDist = this._camDist;
      const pivotH = this._camPivotH;
      const lookAhead = this._camLookAhead;
      const isTank = this.isDrivingTank();
      const minPitch = isWalk ? -0.85 : (isTank || isAirliner) ? -0.65 : 0.05;
      const pitch = THREE.MathUtils.clamp(this.camPitch, minPitch, 1.18);
      const viewYaw = this.camYaw + this.camYawOffset;

      // [cam-collision] Spring arm: cast from the pivot (roof / head height) towards the wanted camera spot and
      // stop short of the first building or landmark wall (their colliders are prisms up to the roof). The arm
      // snaps in at once (never a frame behind a wall) and eases back out, so grazing an edge does not jitter.
      // Tree foliage is not an obstacle: the camera passes through leaves like GTA's.
      const CAM_PAD = 0.45;
      const armOx = this.camPivot.x, armOy = this.camPivot.y + pivotH, armOz = this.camPivot.z;
      const armHx = -Math.sin(viewYaw) * Math.cos(pitch), armHz = -Math.cos(viewYaw) * Math.cos(pitch);
      const frac = isAirliner ? 1.0 : this.collision.segmentHit(armOx, armOy, armOz, armHx, Math.sin(pitch), armHz, baseDist + CAM_PAD);
      const freeDist = Math.max(0.6, frac * (baseDist + CAM_PAD) - CAM_PAD);
      const armKey = this.mode + this.camMode;
      if (this._camArmKey !== armKey || !(this._camArm > 0)) { this._camArmKey = armKey; this._camArm = freeDist; }
      if (freeDist < this._camArm) this._camArm = freeDist;
      else this._camArm += (freeDist - this._camArm) * Math.min(1, dt * 2.5);
      activeOrbitDist = Math.min(baseDist, this._camArm);
      const horizDist = activeOrbitDist * Math.cos(pitch);
      const camX = this.camPivot.x - Math.sin(viewYaw) * horizDist;
      const camZ = this.camPivot.z - Math.cos(viewYaw) * horizDist;
      const rawCamY = this.camPivot.y + pivotH + activeOrbitDist * Math.sin(pitch);
      const minCamY = getBeijingTerrainElevation(camX, camZ) + 0.85;
      const camY = Math.max(minCamY, rawCamY);

      this.camera.position.set(camX, camY, camZ);
      const inGroundedDriveChase = this.mode === "drive" && this.isGrounded && this.camMode === "chase";
      const targetLatLead = inGroundedDriveChase
        ? THREE.MathUtils.clamp((this.steerAngle || 0) * 1.4 + (this._driveLatVel || 0) * 0.04, -0.6, 0.6)
        : 0;
      const latLeadA = 1 - Math.exp(-8.0 * safeDt);
      this._camLatLead = (this._camLatLead || 0) + (targetLatLead - (this._camLatLead || 0)) * latLeadA;
      const lookY = isAirliner ? (this.camPivot.y + 4.8) : isBoat ? (this.camPivot.y + 2.1) : (this.camPivot.y + pivotH);
      const perpX = Math.cos(viewYaw);
      const perpZ = -Math.sin(viewYaw);
      this.camera.lookAt(
        this.camPivot.x + Math.sin(viewYaw) * lookAhead + perpX * this._camLatLead,
        lookY,
        this.camPivot.z + Math.cos(viewYaw) * lookAhead + perpZ * this._camLatLead
      );
      if (this.mode !== "drive" || this.camMode !== "chase" || this._prefersReducedMotion()) {
        this._camBank = 0;
      } else {
        const maxBankSpd = (spec && spec.maxSpeed) || 50;
        const bankSpeedRatio = Math.min(1, Math.abs(this.speed || 0) / maxBankSpd);
        const driftSlip = this._driveDriftSlip || 0;
        const driftSign = Math.abs(this._driveLatVel || 0) > 0.05
          ? -Math.sign(this._driveLatVel)
          : Math.sign(this.steerAngle || 0);
        const targetBank = THREE.MathUtils.clamp(
          ((this.steerAngle || 0) * bankSpeedRatio + driftSign * driftSlip * 0.4) * 0.22,
          -0.035,
          0.035
        );
        const bankA = 1 - Math.exp(-8.5 * safeDt);
        this._camBank = (this._camBank || 0) + (targetBank - (this._camBank || 0)) * bankA;
        if (Math.abs(this._camBank) > 1e-5) {
          this.camera.rotateZ(this._camBank);
        }
      }
      if (isHeli && this.heli && !this._prefersReducedMotion()) this.heli.cameraShake(this.camera, dt);
    }

    const absSpd = Math.abs(this.speed);
    const boostFovAdd = this.nitroActive
      ? Math.min(20.0, 6.0 + (absSpd / 340.3) * 14.0)
      : Math.min(6.0, (absSpd / 145.0) * 6.0);
    const heliFov = this.mode === "helicopter" && this.heli && this.camMode !== "topdown";
    const targetFov = 58.0 + (heliFov ? this.heli.fovAdd() : boostFovAdd) + (this.nitroFx ? this.nitroFx.fovAdd : 0); // [nitro-fx] boost kick

    const camTerrY = getBeijingTerrainElevation(this.camera.position.x, this.camera.position.z);
    const camAlt = Math.max(1.0, this.camera.position.y - camTerrY);
    let maxSafeNear;
    if (this.camMode === "topdown") {
      maxSafeNear = Math.min(42.0, Math.max(1.5, this.topDownHeight * 0.4));
    } else if (this.mode === "walk") {
      maxSafeNear = Math.min(0.45, Math.max(0.25, activeOrbitDist * 0.22));
    } else if (this.mode === "airliner") {
      const modeCap = this.camMode === "street" ? 0.8 : 6.0;
      maxSafeNear = Math.min(modeCap, Math.max(0.25, activeOrbitDist * 0.12));
    } else if (this.mode === "helicopter") {
      maxSafeNear = Math.min(2.5, Math.max(0.25, activeOrbitDist * 0.18));
    } else {
      maxSafeNear = Math.max(0.25, Math.min(4.0, activeOrbitDist * 0.22));
    }
    if (this.camMode !== "topdown" && activeOrbitDist < 5.0) {
      maxSafeNear = Math.min(maxSafeNear, Math.max(0.25, activeOrbitDist * 0.3)); // [cam-collision] arm pulled in by a wall: keep the player in view
    }
    let targetNear = THREE.MathUtils.clamp(camAlt * 0.045, Math.min(1.5, maxSafeNear), maxSafeNear);
    if (camAlt > 400.0) {
      targetNear = Math.max(targetNear, Math.min(80.0, camAlt * 0.012));
    }
    targetNear = Math.min(maxSafeNear, targetNear);
    const targetFar = Math.max(36000, Math.min(138000, this.camera.position.y * 16.0 + 42000));
    if (Math.abs(this.camera.near - targetNear) > 0.10 || Math.abs(this.camera.fov - targetFov) > 0.15 || Math.abs(this.camera.far - targetFar) > 250) {
      this.camera.near = targetNear;
      this.camera.far = targetFar;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, 8.0 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  // [road-names-zh] remember the segment's native/Chinese name (only set when it differs from the EN-first name)
  _noteRoadZh(seg) {
    this._roadZh = seg && seg.nameZh ? { en: seg.name, zh: seg.nameZh } : null;
  }

  // [road-names-zh] pick the road label for the current language at display time
  _roadDisplayName(raw) {
    if (getLang() === "en") return translateRoadName(raw);
    return this._roadZh && this._roadZh.en === raw ? this._roadZh.zh : raw;
  }

  _updateHud() {
    const fsdBtn = document.getElementById("fsd-btn");
    const fsdLbl = document.getElementById("fsd-btn-label");
    if (fsdBtn && fsdLbl) {
      const fsdOn = Boolean(this.fsd && this.fsd.active);
      fsdBtn.classList.toggle("active", fsdOn);
      const fsdTag = t("fsd_btn");
      if (fsdOn) {
        const d = Math.round(Math.hypot(this.fsd.destX - this.pos.x, this.fsd.destZ - this.pos.z));
        const distTxt = d >= 1000 ? `${(d / 1000).toFixed(1)}km` : `${d}m`;
        fsdLbl.textContent = `${fsdTag} · ${distTxt}`;
      } else {
        fsdLbl.textContent = fsdTag;
      }
    }
    const roadRaw = this.currentRoadName || t("urban_road_fallback");
    const cityText = translateCityName(this.currentCityName || "Beijing, CN");
    let streetText;
    if (this.mode === "boat") {
      const isZh = getLang() === "zh";
      const cityBase = cityText.split(",")[0].trim();
      const nearCoast = Boolean(this.seaState && this.seaState.isCoastal) || Math.hypot(this.pos.x, this.pos.z) < 5500;
      streetText = isZh
        ? (nearCoast && cityBase ? `${cityBase} 港湾` : "海域")
        : (nearCoast && cityBase ? `${cityBase} Harbour` : "Open Water");
    } else {
      streetText = this._roadDisplayName(roadRaw);
    }

    const wo = this.worldOrigin;
    const liveLat = (wo && wo.mPerDegLat) ? (wo.centerLat - this.pos.z / wo.mPerDegLat) : (this.currentLat || 0);
    const liveLon = (wo && wo.mPerDegLon) ? (wo.centerLon + this.pos.x / wo.mPerDegLon) : (this.currentLon || 0);
    const baseAsl = this.demState?.baseAslM || 0;
    const altAslM = Math.round(Math.max(0, baseAsl + this.pos.y));
    const altFt = Math.round(altAslM * 3.28084);

    const pillTextEl = document.getElementById("location-pill-text");
    if (pillTextEl) {
      if (this.mode === "airliner" && this.airliner) {
        const latStr = `${Math.abs(liveLat).toFixed(4)}°${liveLat >= 0 ? "N" : "S"}`;
        const lonStr = `${Math.abs(liveLon).toFixed(4)}°${liveLon >= 0 ? "E" : "W"}`;
        pillTextEl.textContent = `${cityText} · ${latStr}, ${lonStr} · ALT ${altAslM}m (${altFt}ft)`;
      } else {
        pillTextEl.textContent = `${streetText} · ${cityText}`;
      }
    }

    const streetEl = document.getElementById("radar-street");
    if (streetEl) streetEl.textContent = streetText;

    const cityEl = document.getElementById("radar-city");
    if (cityEl) cityEl.textContent = cityText;

    const inFreefallHud = this.isInFreefall();
    const absSpd = inFreefallHud
      ? Math.hypot(
          Math.hypot(this.speed || 0, Math.hypot(this._freefallVelX || 0, this._freefallVelZ || 0)),
          this.walkVelY || 0
        )
      : Math.abs(this.speed);
    const kmh = Math.round(absSpd * 3.6);
    const kts = Math.round(absSpd * 1.94384);
    const isBoatHud = this.mode === "boat";
    const speedValEl = document.getElementById("speed-value");
    if (speedValEl) speedValEl.textContent = String(isBoatHud ? kts : kmh);
    const speedUnitEl = document.getElementById("speed-unit");
    if (speedUnitEl) speedUnitEl.textContent = isBoatHud ? "KTS" : "KM/H";

    const gearBadgeEl = document.getElementById("speed-gear-badge");
    if (gearBadgeEl) {
      const mach = absSpd / 340.3;
      gearBadgeEl.classList.toggle("boost", Boolean(this.nitroActive));
      if (this.nitroActive && mach >= 0.85) {
        gearBadgeEl.textContent = `MACH ${mach.toFixed(2)}`;
      } else if (this.nitroActive) {
        gearBadgeEl.textContent = "BOOST";
      } else if (this.mode === "airliner" && this.airliner) {
        if (this.airliner.stalling) {
          gearBadgeEl.textContent = `STALL · ${kts}KT · ${altAslM}m`;
        } else if (this.airliner.grounded) {
          gearBadgeEl.textContent = this.airliner.speed < -0.5 ? "REV PUSH" : `TAXI · ${kts}KT · ${altAslM}m`;
        } else if (this.pos.y >= 3000) {
          gearBadgeEl.textContent = `M${this.airliner.mach.toFixed(2)} · FL${Math.round(altAslM / 30.48)} (${altAslM}m)`;
        } else {
          gearBadgeEl.textContent = `ALT ${altAslM}m (${altFt}ft) · ${kts}KT`;
        }
      } else if (this.mode === "boat") {
        gearBadgeEl.textContent = getLang() === "zh" ? "航海" : "MARINE";
      } else if (this.mode === "helicopter") {
        if (this.heliLanded) {
          gearBadgeEl.textContent = getLang() === "zh" ? "已降落" : "LANDED";
        } else if (this.heliAutoLanding) {
          gearBadgeEl.textContent = getLang() === "zh" ? `降落 ${Math.round(this.pos.y)}m` : `LAND ${Math.round(this.pos.y)}m`;
        } else {
          gearBadgeEl.textContent = `ALT ${Math.round(this.pos.y)}m`;
        }
      } else if (this.mode === "walk") {
        if (inFreefallHud) {
          gearBadgeEl.textContent = `FREEFALL · ${Math.round(Math.max(0, this.pos.y))}m`;
        } else {
          gearBadgeEl.textContent = getLang() === "zh" ? "步行" : "WALK";
        }
      } else {
        const gear = kmh < 2 ? "N" : `D${Math.min(7, Math.max(1, Math.ceil(kmh / 42)))}`;
        gearBadgeEl.textContent = gear;
      }
    }

    const barFillEl = document.getElementById("speed-bar-fill");
    if (barFillEl) {
      const maxRefKmh = this.nitroActive ? 1225 : this.mode === "airliner" ? 950 : this.mode === "helicopter" ? 330 : 320;
      const pct = Math.min(100, Math.round((kmh / maxRefKmh) * 100));
      barFillEl.style.width = `${pct}%`;
      barFillEl.classList.toggle("boost", Boolean(this.nitroActive));
    }
  }

  _bindInputs() {

    window.addEventListener("keydown", (e) => {
      if (document.activeElement && document.activeElement.tagName === "INPUT") {
        if (e.code === "Escape") {
          document.activeElement.blur();
          const panel = document.getElementById("location-search-panel");
          if (panel) panel.classList.add("hidden");
        }
        return;
      }

      if (e.code === KEY.search && !e.shiftKey) { // Shift+/ ("?") opens the key list (controls.js)
        e.preventDefault();
        const panel = document.getElementById("location-search-panel");
        const input = document.getElementById("location-input");
        if (panel) {
          panel.classList.remove("hidden");
          if (input) input.focus();
        }
        return;
      }

      this.keys.add(e.code);

      if (e.code === KEY.heli_land && !e.repeat && this.mode === "helicopter") {
        this._ensureHeli().toggleAutoLand();
      } else if (e.code === KEY.heli_rockets && !e.repeat && this.mode === "helicopter") {
        this._ensureHeli().fireRockets();
      } else if (e.code === "KeyR" && !e.repeat && this.mode === "walk") {
        if (this.walkerWeapons) this.walkerWeapons.reloadOrCycle(); // [weapon-pickups] reload, or switch when full
      } else if (e.code === "Tab" && this.mode === "walk") {
        e.preventDefault(); // [weapon-pickups] Tab: next weapon you own
        if (!e.repeat && this.walkerWeapons) this.walkerWeapons.cycleWeapon();
      } else if (e.code === "KeyX" && !e.repeat) {
        if (this.mode === "walk" && this.walkerWeapons) this.walkerWeapons.quickFireRpg();
        else if (this.isDrivingTank() && this.walkerWeapons) this.walkerWeapons.fireTankCannon();
      } else if (e.code === "Space") {
        if (this.mode === "walk" && this.walkerWeapons) {
          // [weapon-pickups] Fire only with a gun in hand (Space is also jump, so no punch here; F / click punch).
          if (this.walkerWeapons.isArmed()) {
            this.walkerWeapons.isFiring = true;
            this.walkerWeapons.fireCurrentWeapon();
          }
        } else if (this.isDrivingTank() && this.walkerWeapons) {
          this.walkerWeapons.fireTankCannon();
        }
      } else if (e.code === "KeyQ" && (this.mode === "walk" || this.isDrivingTank())) {
        const isTank = this.isDrivingTank();
        const minPitch = this.mode === "walk" ? -0.85 : -0.65;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch - 0.08, minPitch, 1.18);
      } else if (e.code === KEY.fsd && !e.repeat) {
        this.toggleFsd();
      } else if (e.code === "KeyF" && !e.repeat) {
        if (this.mode === "airliner" && this.airliner) {
          this.airliner.exitToWalk();
        } else if (this.mode === "boat" && this.maritime) {
          this.maritime.exitToWalk();
        } else if (this.mode === "helicopter") {
          this._heliExitKey();
        } else if (this.mode === "walk") {
          // Try boarding nearby airliner, boat, helicopter, or parked/traffic car first; otherwise throw a punch
          if (!this.handleVehicleInteract()) {
            this.triggerPlayerPunch();
          }
        } else if (this.mode === "drive") {
          this.handleVehicleInteract();
        }
      } else if (e.code === "KeyC" && !e.repeat) {
        if (this.mode === "airliner") {
          // KeyC in airliner mode is Nose Down / Descend (handled in airliner_system.js)
        } else if (this.kaiju && this.kaiju.active) {
          this.kaiju.cyclePlayableUnit();
        } else {
          this.setMode(this.mode === "helicopter" ? (this.heliLanded ? "walk" : "drive") : "helicopter");
        }
      } else if (e.code === KEY.mode_drive && !e.repeat) {
        if (this.kaiju && this.kaiju.active) {
          this.kaiju.setPlayableUnit("heli");
        } else {
          this.setMode("drive");
        }
      } else if (e.code === KEY.mode_walk && !e.repeat) {
        if (this.kaiju && this.kaiju.active) {
          this.kaiju.setPlayableUnit("tank");
        } else {
          this.setMode("walk");
        }
      } else if (e.code === KEY.mode_helicopter && !e.repeat) {
        if (this.kaiju && this.kaiju.active) {
          this.kaiju.setPlayableUnit("soldier");
        } else {
          this.setMode("helicopter");
        }
      } else if (e.code === KEY.mode_kaiju && !e.repeat) {
        this.setMode("kaiju");
      } else if (e.code === KEY.camera && !e.repeat) { // V: cycle camera in all modes
        this.cycleCameraMode();
      } else if (e.code === KEY.vehicle_next) {
        if (this.mode === "airliner") return;
        if (this.mode !== "drive") this.setMode("drive");
        this.cycleVehicle();
      } else if (e.code === "KeyE" && !e.repeat && (this.mode === "walk" || this.mode === "drive" || this.mode === "airliner" || this.mode === "boat")) { // not the helicopter: E is its climb key, F leaves it
        this.handleVehicleInteract();
      } else if (e.code === KEY.drive_horn) {
        this.triggerHornOrSiren();
      } else if (e.code === KEY.audio_mute && !e.repeat) {
        this.toggleAudioMute();
      } else if (e.code === KEY.photo_mode && !e.repeat) {
        this.togglePhotoMode();
      } else if (e.code === KEY.map) {
        if (this.mapSystem) this.mapSystem.toggleModal();
      } else if (e.code === "Escape") {
        if (this.mapSystem && this.mapSystem.isOpen) {
          this.mapSystem.toggleModal(false);
        }
        const pop = document.getElementById("mode-vehicle-menu");
        if (pop) pop.classList.add("hidden");
        this.atmosphere?.closeMenu?.();
        const atmoMenu = document.getElementById("atmo-menu");
        if (atmoMenu) atmoMenu.classList.add("hidden");
        const panel = document.getElementById("location-search-panel");
        if (panel) panel.classList.add("hidden");
      }
    });

    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      if (e.code === "Space" && this.walkerWeapons) {
        this.walkerWeapons.isFiring = false;
      }
    });
    // A key released while the page/canvas lost focus never sends keyup; drop all held keys instead.
    const releaseAll = () => {
      this.keys.clear();
      if (this.heli) this.heli.cancelTrigger();
      this._canvasEngaged = false; // [weapon-pickups] the next canvas click is a focus click
      if (this.walkerWeapons) { this.walkerWeapons.cancelPress(); this.walkerWeapons.isFiring = false; }
    };
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });


    let pointerDownX = 0, pointerDownY = 0;
    let pointerStartX = 0, pointerStartY = 0;
    let isDragging = false;
    let dragPointerId = null;

    this.canvas.addEventListener("pointerdown", (e) => {
      if (isDragging && e.pointerId !== dragPointerId) return; // extra finger: pinch zoom (touch_controls.js), not a new drag
      dragPointerId = e.pointerId;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      isDragging = e.button === 0 || e.button === 2;
      // On touch the view only looks around; firing goes through the on-screen buttons.
      // [weapon-pickups] The first press after the window gains focus only focuses / looks (never attacks).
      const focusClick = !this._canvasEngaged;
      this._canvasEngaged = true;
      if (e.pointerType === "touch") {
        // fall through to the popover/panel cleanup below
      } else if (e.button === 2 && this.mode === "helicopter" && !(this.kaiju && this.kaiju.active)) {
        this._ensureHeli().pressTrigger(e.clientX, e.clientY); // hold to fire the cannon
      } else if (e.button === 2 && this.mode === "walk" && this.walkerWeapons) {
        // [weapon-pickups] On foot a press attacks only if it stays still (click = shot / punch, hold = auto
        // fire); a drag is camera look. Kaiju Defense's soldier has its own pointer path (kaiju_mode.js).
        if (!(this.kaiju && this.kaiju.active)) this.walkerWeapons.beginPress(e.button, e.clientX, e.clientY, focusClick);
      } else if (e.button === 2 && this.isDrivingTank() && this.walkerWeapons) {
        this.walkerWeapons.fireTankCannon();
      }
      const pop = document.getElementById("mode-vehicle-menu");
      if (pop) pop.classList.add("hidden");
      const panel = document.getElementById("location-search-panel");
      if (panel) panel.classList.add("hidden");
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (this.heli) this.heli.moveTrigger(e.clientX, e.clientY); // a drag orbits the camera instead of firing
      if (this.walkerWeapons) this.walkerWeapons.movePress(e.clientX, e.clientY); // [weapon-pickups] drag = look
      if (!isDragging || (e.buttons & 3) === 0 || e.pointerId !== dragPointerId) return;
      const dx = e.clientX - pointerDownX;
      const dy = e.clientY - pointerDownY;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;

      this.camYaw -= dx * 0.005;
      const isTank = this.isDrivingTank();
      const minPitch = this.mode === "walk" ? -0.85 : isTank ? -0.65 : 0.05;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.0042, minPitch, 1.18);
      this.lastMouseOrbitTime = performance.now();
    });

    this.canvas.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch") return;
      if (e.button === 2 && this.mode === "walk") {
        if (this.walkerWeapons) this.walkerWeapons.endPress(e.button); // [weapon-pickups] right-click: shot, or punch unarmed
      } else if (this.mode === "helicopter" && !(this.kaiju && this.kaiju.active)) {
        if (e.button === 2) this._ensureHeli().releaseTrigger(); // quick tap = one round
      }
    });

    const endDrag = (e) => {
      if (dragPointerId !== null && e.pointerId !== dragPointerId) return;
      isDragging = false;
      dragPointerId = null;
      if (this.heli) this.heli.cancelTrigger();
      if (this.walkerWeapons && !this.keys.has("Space")) this.walkerWeapons.isFiring = false; // Fire may still be held
      if (this.walkerWeapons) this.walkerWeapons.cancelPress(); // released off the canvas: no late auto-fire
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag); // e.g. a touch taken over by the browser

    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (this.camMode === "topdown") {
          this.topDownHeight = THREE.MathUtils.clamp(this.topDownHeight + e.deltaY * 0.15, 40, 650);
        } else {
          this.camZoom = THREE.MathUtils.clamp((this.camZoom || 1.0) + e.deltaY * 0.0012, 0.45, 3.8);
        }
      },
      { passive: true }
    );

    window.addEventListener("resize", () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  _showControlsHint(mode = this.mode) {
    if (!this.controlsHint) this.controlsHint = new ControlsHint(this);
    this.controlsHint.show(mode);
  }

  // Helicopter exit key: on the ground it leaves at once; in the air it asks for a second press within
  // 2.5 s, so nobody bails out into freefall by accident.
  _heliExitKey() {
    const grounded = Boolean(this.heliLanded || (this.heli && this.heli.state.grounded));
    const now = performance.now();
    if (!grounded && !(now < this._bailConfirmUntil)) {
      this._bailConfirmUntil = now + 2500;
      showVehicleToast(t("Press {key} again to bail out", { key: keyCaps("heli_exit") }), "");
      return true;
    }
    this._bailConfirmUntil = 0;
    return this.handleVehicleInteract();
  }

  _updateModeAndCamBadges() {
    const inSpace = Boolean(this.spaceLaunch && (this.spaceLaunch.isActive?.() || this.spaceLaunch.isControllingCamera?.()));
    const inKaiju = Boolean(this.kaiju && this.kaiju.active);
    const modeLabelEl = document.getElementById("mode-vehicle-label");
    if (modeLabelEl) {
      if (inSpace) {
        modeLabelEl.textContent = getLang() === "zh" ? "航天" : "SPACE";
      } else if (inKaiju) {
        modeLabelEl.textContent = t("kaiju_badge"); // [kaiju]
      } else if (this.mode === "drive") {
        const spec = VEHICLE_SPECS[this.vehicleIdx];
        const vName = spec ? getVehicleName(spec.id, spec.name) : "Drive";
        const prefix = getLang() === "zh" ? "驾驶" : "DRIVE";
        modeLabelEl.textContent = `${prefix} · ${vName.toUpperCase()}`;
      } else if (this.mode === "airliner") {
        const liv = this.airliner ? AIRLINER_LIVERIES[this.airliner.liveryIdx] : null;
        const isFighter = liv?.variant === "fighter_jet";
        const prefix = isFighter ? (getLang() === "zh" ? "战机" : "JET") : (getLang() === "zh" ? "客机" : "JET");
        modeLabelEl.textContent = `${prefix} · ${liv && liv.name ? (getLang() === "zh" ? liv.nameZh || liv.name : liv.name.toUpperCase()) : "BOEING 787"}`;
      } else if (this.mode === "boat") {
        const b = this.maritime?.activeBoat;
        const bType = b?.type || "speedboat";
        const bName = bType === "yacht" ? (getLang() === "zh" ? "游艇" : "YACHT") :
                      bType === "sailboat" ? (getLang() === "zh" ? "帆船" : "SAILBOAT") :
                      bType === "patrol" ? (getLang() === "zh" ? "巡逻艇" : "PATROL") :
                      (getLang() === "zh" ? "快艇" : "SPEEDBOAT");
        modeLabelEl.textContent = `${getLang() === "zh" ? "水上驾船" : "BOAT"} · ${bName}`;
      } else if (this.mode === "walk") {
        modeLabelEl.textContent = getLang() === "zh" ? "步行模式" : "WALK";
      } else {
        modeLabelEl.textContent = getLang() === "zh" ? "直升机巡航" : "HELICOPTER";
      }
    }

    document.querySelectorAll(".popover-mode-btn").forEach((btn) => {
      const activeMode = inSpace ? "space" : inKaiju ? "kaiju" : this.mode;
      btn.classList.toggle("active", btn.dataset.mode === activeMode);
    });

    this._renderVehiclePopoverList();

    const camLabels = {
      chase: getLang() === "zh" ? "追尾视角" : "CHASE",
      topdown: getLang() === "zh" ? "俯视视角" : "TOP-DOWN",
      street: getLang() === "zh" ? "低角街景" : "COCKPIT",
    };
    const camLabelEl = document.getElementById("camera-btn-label");
    if (camLabelEl) {
      camLabelEl.textContent = camLabels[this.camMode] || "CHASE";
    }

    const langLabelEl = document.getElementById("lang-btn-label");
    if (langLabelEl) {
      langLabelEl.textContent = getLang().toUpperCase();
    }
  }

  _renderVehiclePopoverList() {
    const listEl = document.getElementById("vehicle-menu-list");
    if (!listEl) return;
    listEl.innerHTML = "";
    const add = (label, meta, active, pick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `vehicle-option-btn${active ? " active" : ""}`;
      btn.innerHTML = `<span>${label}</span><span class="vehicle-option-meta">${meta}</span>`;
      btn.addEventListener("click", () => {
        pick();
        const pop = document.getElementById("mode-vehicle-menu");
        if (pop) pop.classList.add("hidden");
      });
      listEl.appendChild(btn);
    };
    if (this.mode === "boat") {
      const zh = getLang() === "zh";
      [
        { label: zh ? "双引擎运动快艇" : "Twin-Engine Speedboat", type: "speedboat", meta: "75 km/h" },
        { label: zh ? "豪华动力巡航游艇" : "Cabin Cruiser Yacht", type: "yacht", meta: "52 km/h" },
        { label: zh ? "双桅竞速帆船" : "Ocean Racing Sailboat", type: "sailboat", meta: "38 km/h" },
        { label: zh ? "海岸警备巡逻艇" : "Coast Guard Patrol Boat", type: "patrol", meta: "68 km/h" },
      ].forEach((bo) => add(bo.label, bo.meta, Boolean(this.maritime?.activeBoat?.type === bo.type), () => {
        if (this.maritime) {
          if (this.maritime.activeBoat) this.maritime.activeBoat.type = bo.type;
          this.maritime.ensurePlayerBoat();
        }
        this._updateModeAndCamBadges();
      }));
    } else if (this.mode === "airliner") {
      // Jet mode: selectable airliner and fighter jet options
      const zh = getLang() === "zh";
      const f22Idx = AIRLINER_LIVERIES.findIndex(l => l.variant === "fighter_jet");
      [
        { label: zh ? "波音 787-9 梦想客机" : "Boeing 787-9 Dreamliner", liveryIdx: 0, meta: "950 km/h" },
        { label: zh ? "空客 A350-1000 宽体客机" : "Airbus A350-1000 XWB", liveryIdx: 1, meta: "945 km/h" },
        { label: zh ? "F-22 猛禽超音速隐形战机" : "F-22 Raptor Stealth Fighter", liveryIdx: f22Idx >= 0 ? f22Idx : 2, meta: "2,410 km/h" },
      ].forEach((ao) => add(ao.label, ao.meta, Boolean(this.airliner && this.airliner.liveryIdx === ao.liveryIdx), () => {
        if (this.airliner) this.airliner.cycleLivery(ao.liveryIdx);
        this._updateModeAndCamBadges();
      }));
    } else {
      VEHICLE_SPECS.forEach((spec, idx) => add(
        getVehicleName(spec.id, spec.name),
        `${Math.round(spec.maxSpeed * 3.6)} km/h`,
        this.mode === "drive" && this.vehicleIdx === idx,
        () => this.selectVehicle(idx)
      ));
    }
    if (this.modeMenu) this.modeMenu.sync();
  }

  _currentVehicleLabel() {
    const spec = VEHICLE_SPECS[this.vehicleIdx];
    return spec ? getVehicleName(spec.id, spec.name) : t("mode_drive");
  }

  _refreshLocalizedUi() {
    if (this.quality) this.quality.syncMenu(); // [ui-mobile]
    this._updateModeAndCamBadges();
    if (this.modeMenu) this.modeMenu.sync();
    this._showControlsHint();
    this._renderQuickDestinationChips();
    const searchInput = document.getElementById("location-input");
    if (searchInput) {
      searchInput.placeholder =
        getLang() === "zh"
          ? "输入全球任意城市、街道或地标..."
          : "Type any address, street, or city...";
    }
    if (this.mapSystem) {
      this.mapSystem.renderWorldMap();
    }
    this.walkerWeapons?.refreshHud?.();
  }

  setMode(rawMode, keepKaiju = false) {
    if (rawMode === "space") {
      if (this.kaiju && this.kaiju.active) this.kaiju.exit();
      if (this.spaceLaunch) {
        this.spaceLaunch.launchFromSpaceport("spacex_starbase");
        this._updateModeAndCamBadges();
        this._showToast?.(getLang() === "zh" ? "星舰航天基地发射 — 德州博卡奇卡" : "SpaceX Starbase Launch — Boca Chica, TX", 3500);
      }
      return;
    }
    const wasSpaceLaunch = Boolean(
      this.spaceLaunch && (this.spaceLaunch.isActive?.() || this.spaceLaunch.isControllingCamera?.())
    );
    if (wasSpaceLaunch) {
      this.spaceLaunch.abortToGround?.();
    }
    if (rawMode === "kaiju") { if (this.kaiju && !this.kaiju.active) this.kaiju.enter(); if (!this._applyingStartupMode) this._syncUrlParams(undefined, undefined, "kaiju"); return; } // [kaiju]
    const wasKaiju = Boolean(this.kaiju && this.kaiju.active && !keepKaiju);
    if (wasKaiju) this.kaiju.exit(); // [kaiju] any other mode leaves Kaiju Defense
    const newMode = rawMode === "freecam" || rawMode === "fly" ? "helicopter" : rawMode;
    if (this.mode === "drive" && newMode !== "drive") {
      this._parkCurrentCar(newMode); // [parked-cars] before water.reset()
      this._driveLatVel = 0;
      this._driveDriftSlip = 0;
      if (this.vehicleMesh?.userData?.chassis) this.vehicleMesh.userData.chassis.rotation.y = 0;
    }
    if (this.mode === "boat" && newMode !== "boat") {
      this.maritime?.exitBoat?.();
    }
    if (this.water) this.water.reset(); // fix/water
    const prevMode = this.mode;
    this.mode = newMode;
    this.camYaw += this.camYawOffset;
    this.camYawOffset = 0;
    // Vehicle controls are vehicle-relative: put the camera behind it so A/D match screen left/right.
    if (newMode !== prevMode && newMode !== "walk") this.camYaw = this.yaw;
    if (this.walkerWeapons) this.walkerWeapons.onModeChange(newMode, prevMode);

    if ((wasKaiju || wasSpaceLaunch) && (newMode === "walk" || newMode === "drive")) {
      this._bailingOutMidAir = false;
      this.walkVelY = 0;
      this.isGrounded = true;
    }

    // [fix/water-spawn] When switching to Walk or Drive from helicopter / airliner / boat / kaiju / space over water, snap to nearest dry road
    const switchingToGround = (newMode === "walk" || newMode === "drive") && (prevMode === "helicopter" || prevMode === "airliner" || prevMode === "boat" || wasKaiju || wasSpaceLaunch);
    if (switchingToGround && !this._bailingOutMidAir && !(prevMode === "boat" && this.maritime?._exitingToPier)) {
      const inWater = (this.water && (this.water.isInWater(this.pos.x, this.pos.z))) ||
        (getBeijingTerrainElevation(this.pos.x, this.pos.z) <= 0.25);
      if (inWater && this.water && typeof this.water._respawn === "function") {
        this.water._respawn();
        if (this.avatarMesh) { this.avatarMesh.position.copy(this.pos); this.avatarMesh.rotation.set(0, this.yaw, 0); }
        if (this.vehicleMesh) { this.vehicleMesh.position.copy(this.pos); this.vehicleMesh.rotation.set(0, this.yaw, 0); }
        if (this.camPivot) this.camPivot.copy(this.pos);
      }
    }

    this._updateModeAndCamBadges();

    if (newMode === "drive") {
      this.avatarMesh.visible = false;
      this.heliMesh.visible = false;
      this.parkedHeli = null;
      if (prevMode !== "drive") this._placeCarForDrive(prevMode); // [parked-cars] get in / spawn on a road lane
      this.vehicleMesh.visible = true;
      const sampleY = (wasKaiju || wasSpaceLaunch) ? getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.5 : this.pos.y;
      const surf = this.sampleRoadSurface(this.pos.x, sampleY, this.pos.z);
      if (surf) this.pos.y = surf.y;
      else this.pos.y = getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.22;
      this.vehicleMesh.position.copy(this.pos);
      this.vehicleMesh.rotation.y = this.yaw;
      if (prevMode !== "walk" || this.camPivot.distanceTo(this.pos) > 35) this.camPivot.copy(this.pos);
    } else if (newMode === "walk") {
      this.avatarMesh.visible = true;
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.visible = false; // [parked-cars]
      const exitedLandedHeli = prevMode === "helicopter" && (this.heliLanded || (this.heli && this.heli.state.grounded));
      if (exitedLandedHeli) {
        this.parkedHeli = { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw };
        this.heliMesh.visible = true;
        this.heliMesh.position.set(this.parkedHeli.x, this.parkedHeli.y, this.parkedHeli.z);
        this.heliMesh.rotation.set(0, this.parkedHeli.yaw, 0);
        // Step out beside the landed helicopter if the same surface supports it
        const sideX = this.pos.x - Math.cos(this.yaw) * 2.8;
        const sideZ = this.pos.z + Math.sin(this.yaw) * 2.8;
        const sideRoof = this.getRoofSupportAt(sideX, this.pos.y + 0.6, sideZ);
        const curRoof = this.getRoofSupportAt(this.pos.x, this.pos.y + 0.6, this.pos.z);
        if (curRoof <= -1e4 || Math.abs(sideRoof - curRoof) < 1.0) {
          this.pos.x = sideX;
          this.pos.z = sideZ;
        }
      } else if (!this.parkedHeli) {
        this.heliMesh.visible = false;
      }
      const surf = this.sampleRoadSurface(this.pos.x, this.pos.y, this.pos.z);
      const minTerrY = getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.12;
      const roofY = this.getRoofSupportAt(this.pos.x, this.pos.y + 0.5, this.pos.z);
      const baseGroundY = surf ? Math.max(surf.y, minTerrY) : minTerrY;
      const groundSupportY = Math.max(baseGroundY, roofY + 0.12);
      const isMidAirBailout = !wasKaiju && !wasSpaceLaunch && Boolean(
        this._bailingOutMidAir ||
        ((prevMode === "airliner" || prevMode === "helicopter") && this.pos.y > groundSupportY + 10.0)
      );
      if (isMidAirBailout) {
        this._bailingOutMidAir = true;
        this._fallPeakY = this.pos.y;
        this.walkVelY = Math.min(-2.5, this.walkVelY || -2.5);
        this.isGrounded = false;
        this._freefallTime = 0;
        if (Math.hypot(this._freefallVelX || 0, this._freefallVelZ || 0) < 1.0) {
          const carrySpd = Math.max(14.0, Math.min(26.0, Math.abs(this.speed || 18.0) * 0.65));
          this._freefallVelX = Math.sin(this.yaw) * carrySpd;
          this._freefallVelZ = Math.cos(this.yaw) * carrySpd;
        }
      } else {
        this.pos.y = groundSupportY;
        this._fallPeakY = this.pos.y;
        this.walkVelY = 0;
        this.isGrounded = true;
        this._freefallTime = 0;
        this._freefallVelX = 0;
        this._freefallVelZ = 0;
      }
      this.avatarMesh.position.copy(this.pos);
      this.avatarMesh.rotation.set(0, this.yaw, 0);
      if (prevMode !== "drive" || this.camPivot.distanceTo(this.pos) > 35) this.camPivot.copy(this.pos);
    } else if (newMode === "airliner") {
      this.avatarMesh.visible = false;
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.visible = false;
      if (!this.parkedHeli) this.heliMesh.visible = false;
      if (this.airliner) {
        this.airliner.enterAirlinerMode(Boolean(this._enteringAirlinerDirectly));
        this.pos.copy(this.airliner.mesh.position);
        this.camYaw = this.yaw;
        this.camPivot.copy(this.pos);
      }
    } else if (newMode === "boat") {
      this.avatarMesh.visible = false;
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.visible = false;
      if (!this.parkedHeli) this.heliMesh.visible = false;
      if (this.maritime && typeof this.maritime.ensurePlayerBoat === "function") {
        this.maritime.ensurePlayerBoat();
      }
      this.camYaw = this.yaw;
      this.camPivot.copy(this.pos);
    } else {
      this.avatarMesh.visible = false;
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.vehicleMesh.visible = false; // [parked-cars]
      this.heliMesh.visible = true;
      if (prevMode !== "helicopter") {
        if (this.parkedHeli && prevMode === "walk" && Math.hypot(this.pos.x - this.parkedHeli.x, this.pos.z - this.parkedHeli.z) < 15) {
          this.pos.set(this.parkedHeli.x, this.parkedHeli.y, this.parkedHeli.z);
          this.yaw = this.parkedHeli.yaw;
          this.camYaw = this.yaw;
          this.parkedHeli = null;
          this.heliVelY = 0;
          this._ensureHeli().onEnter();
        } else {
          this.parkedHeli = null;
          // [heli-spawn] launch clear of buildings / landmarks: lifted above them, or the nearest open column
          const hs = findHeliSpawn(this, this.pos.x, this.pos.z, 150.0);
          this.pos.set(hs.x, Math.max(this.pos.y + 150.0, hs.y), hs.z);
          this.heliVelY = 0;
          this._ensureHeli().onEnter(); // feature/heli-gta
        }
      }
      this.heliMesh.position.copy(this.pos);
      this.heliMesh.rotation.y = this.yaw;
      this.camPivot.copy(this.pos);
    }
    if (prevMode === "drive" && newMode !== "drive") {
      this._skidActive = false;
      this._resetBrakeLights();
    }
    if (prevMode === "helicopter" && newMode !== "helicopter" && this.heli) this.heli.onExit();
    this._showControlsHint(this.mode);
    if (!this._applyingStartupMode) this._syncUrlParams(undefined, undefined, this.mode);
  }

  // [parked-cars] Getting out of the car leaves it parked where it stands (not when it is a wreck or sinking);
  // on foot you step out beside the driver's door.
  _parkCurrentCar(newMode) {
    const vd = this.vehicleDamage;
    if ((vd && vd.player.dead) || (this.water && this.water.sink) || !this.vehicleMesh || this.vehicleMesh.userData.charred) return;
    if (this.parkedCars.isParked(this.vehicleMesh)) return;
    stopVehicleSirenAudio();
    this.sirenActive = false;
    if (this.vehicleMesh.userData) this.vehicleMesh.userData.sirenActive = false;
    this._resetBrakeLights();
    updateEntityNitroVfx(this.vehicleMesh, false, 0, this.vfxTime);
    const e = this.parkedCars.park(this.vehicleMesh, this.vehicleIdx, this.pos.x, this.pos.y, this.pos.z, this.yaw, vd ? vd.playerHealth : 1);
    this.speed = 0;
    if (newMode !== "walk") return;
    const lht = Boolean(this.traffic && this.traffic.lht);
    const hx = Math.sin(this.yaw), hz = Math.cos(this.yaw);
    const side = e.hw + 0.75;
    // driver's door: left in right-hand-traffic countries; then the other door, then behind the car
    const tries = [lht ? 1 : -1, lht ? -1 : 1];
    for (const sgn of tries) {
      const x = this.pos.x - hz * side * sgn, z = this.pos.z + hx * side * sgn;
      if (!this.collision.insideAny(x, z, this.pos.y + 0.5) && !(this.water && this.water.isWaterAt(x, z))) { this.pos.x = x; this.pos.z = z; return; }
    }
    this.pos.x -= hx * (e.hl + 0.9);
    this.pos.z -= hz * (e.hl + 0.9);
  }

  // [parked-cars] Switching to drive: get into your parked car right next to you, else put a car on the nearest
  // proper road lane (aligned with the lane, clear of buildings and traffic) instead of under your feet.
  _placeCarForDrive(prevMode) {
    const how = this._driveEnter || "";
    this._driveEnter = "";
    if (how === "keep") return; // car-jacking: the car is already where the traffic car was
    const terrY = Math.max(
      getBeijingTerrainElevation(this.pos.x, this.pos.z),
      getChunkTerrainMeshElevation(this.pos.x, this.pos.z)
    );
    const highAboveGround = prevMode === "helicopter" || prevMode === "airliner" || this.pos.y > terrY + 10.0;
    if (how !== "fresh" && !highAboveGround) {
      const near = this.parkedCars.nearestEnterable(this.pos.x, this.pos.z, 7.5);
      if (near && Math.abs((near.y || terrY) - terrY) <= 10.0) { this._enterParked(near); return; }
    }
    if (this.parkedCars.isParked(this.vehicleMesh) || this.vehicleMesh.userData.charred) {
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.parkedCars.disposeMesh(this.vehicleMesh);
      this.vehicleMesh = createVehicleModel(VEHICLE_SPECS[this.vehicleIdx].id, { hero: true });
      this.scene.add(this.vehicleMesh);
    }
    if (this.vehicleDamage) this.vehicleDamage.resetPlayer(1);
    this.speed = 0;
    this.driveVelY = 0;
    const refY = highAboveGround ? terrY : this.pos.y;
    const sp = findDriveSpawn(this, this.pos.x, refY, this.pos.z, this.camYaw + this.camYawOffset, this.vehicleIdx, Boolean(this.traffic && this.traffic.lht));
    if (sp) {
      this.pos.set(sp.x, sp.y, sp.z);
      this.yaw = sp.yaw;
      this.camYaw = sp.yaw;
      this.camYawOffset = 0;
    } else {
      const col = this.collision ? this.collision.resolveCar(this.pos.x, terrY + 0.5, this.pos.z, this.yaw, VEHICLE_SPECS[this.vehicleIdx]) : null;
      if (col && col.hit) {
        this.pos.x = col.x;
        this.pos.z = col.z;
      }
      this.pos.y = Math.max(
        getBeijingTerrainElevation(this.pos.x, this.pos.z) + 0.16,
        getChunkTerrainMeshElevation(this.pos.x, this.pos.z) + 0.08
      );
    }
    this.vehicleMesh.rotation.set(0, this.yaw, 0);
  }

  _enterParked(e) {
    this.parkedCars.take(e);
    if (e.mesh !== this.vehicleMesh) {
      if (!this.parkedCars.isParked(this.vehicleMesh)) this.parkedCars.disposeMesh(this.vehicleMesh);
      this.vehicleMesh = e.mesh;
      this.vehicleIdx = e.specIdx;
    }
    this.pos.set(e.x, e.y, e.z);
    this.yaw = e.yaw;
    this.camYaw = e.yaw;
    this.camYawOffset = 0;
    this.speed = 0;
    this.vehicleMesh.rotation.set(0, e.yaw, 0);
    if (this.vehicleDamage) this.vehicleDamage.resetPlayer(e.hp / 8);
    this._updateModeAndCamBadges();
  }

  cycleCameraMode() {
    const order = ["chase", "topdown", "street"];
    const idx = (order.indexOf(this.camMode) + 1) % order.length;
    this.camMode = order[idx];
    this._updateModeAndCamBadges();
  }

  selectVehicle(idx, options = {}) {
    stopVehicleSirenAudio();
    this.sirenActive = false;
    this.vehicleIdx = ((idx % VEHICLE_SPECS.length) + VEHICLE_SPECS.length) % VEHICLE_SPECS.length;
    // [hero-vehicles] free the old car's GPU buffers; detailed bodies are several MB each ([parked-cars] unless parked)
    if (!this.parkedCars || !this.parkedCars.isParked(this.vehicleMesh)) {
      if (this.parkedCars) this.parkedCars.disposeMesh(this.vehicleMesh);
      else this.scene.remove(this.vehicleMesh);
    }
    if (this.vehicleDamage) this.vehicleDamage.resetPlayer(1); // [crash-damage] a new car is undamaged
    const spec = VEHICLE_SPECS[this.vehicleIdx];
    this.vehicleMesh = options.mesh || createVehicleModel(spec.id, { ...options, hero: true }); // [polish] carjack: the staged car
    this.vehicleMesh.position.copy(this.pos);
    this.vehicleMesh.rotation.y = this.yaw;
    this.scene.add(this.vehicleMesh);
    if (this.mode !== "drive") {
      this._driveEnter = options.keepPose ? "keep" : "fresh"; // [parked-cars] see _placeCarForDrive
      this.setMode("drive");
    } else {
      this.vehicleMesh.visible = true;
    }
    this._updateModeAndCamBadges();
    if (options.toast !== false) {
      const vName = getVehicleName(spec.id, spec.name);
      const subtitle = options.toastSub || `${Math.round(spec.maxSpeed * 3.6)} km/h`;
      showVehicleToast(vName, subtitle);
    }
  }

  selectVehicleById(typeId, options = {}) {
    const idx = VEHICLE_SPECS.findIndex((s) => s.id === typeId);
    if (idx >= 0) {
      this.selectVehicle(idx, options);
      return VEHICLE_SPECS[idx];
    }
    return null;
  }

  cycleVehicle() {
    this.selectVehicle(this.vehicleIdx + 1);
  }

  // [polish] opts.sequence: play the carjack (carjack.js) when possible; else (and from the API) claim instantly.
  hijackNearestTrafficCar(maxDist = 16, opts = {}) {
    if (!this.traffic || !Array.isArray(this.traffic.cars)) return null;
    let bestCar = null;
    let bestD = maxDist;
    for (const c of this.traffic.cars) {
      if (!c.active || c.kWreck) continue;
      const d = Math.hypot(c.x - this.pos.x, c.z - this.pos.z);
      if (d < bestD && Math.abs((c.y || 0) - this.pos.y) < 4.5) {
        bestD = d;
        bestCar = c;
      }
    }
    if (!bestCar) return null;

    const trafficType = CAR_TYPES[bestCar.type] || CAR_TYPES[0];
    const specId =
      trafficType.id === "sedan"
        ? "taxi"
        : trafficType.id === "coupe"
          ? "supercar"
          : trafficType.id;
    const specIdx = Math.max(0, VEHICLE_SPECS.findIndex((s) => s.id === specId));
    const claim = {
      x: bestCar.x, y: bestCar.y, z: bestCar.z,
      yaw: bestCar.ryaw != null ? bestCar.ryaw : Math.atan2(bestCar.ux || 0, bestCar.uz || 1),
      v: bestCar.v || 0, specIdx, specId: VEHICLE_SPECS[specIdx].id, typeId: trafficType.id,
      paintColor: bestCar.paint ? bestCar.paint.getHex() : undefined,
      hideTaxiSign: trafficType.id === "sedan",
    };
    if (opts.sequence && this.carjack.start(bestCar, claim)) return { typeId: trafficType.id, specId, sequence: true }; // [polish]
    bestCar.active = false;
    this._claimTrafficCar(claim, null);
    return { typeId: trafficType.id, specId };
  }

  // Sit in a claimed traffic car (instantly, or at the end of a carjack with its staged mesh, stopped).
  _claimTrafficCar(claim, mesh) {
    if (this.mode === "drive") this._parkCurrentCar("drive"); // [parked-cars] the car you jumped out of stays
    this.pos.set(claim.x, claim.y, claim.z);
    this.yaw = claim.yaw;
    this.camYaw = this.yaw;
    this.speed = mesh ? 0 : claim.v;
    this.selectVehicle(claim.specIdx, {
      paintColor: claim.paintColor,
      hideTaxiSign: claim.hideTaxiSign,
      keepPose: true, // [parked-cars]
      mesh, // [polish]
      toastSub: getLang() === "zh" ? "已接管街头车辆" : "CLAIMED",
    });
  }

  claimNearestWorldParkedCar(px, pz, maxDist = 7.5) {
    if (!this._claimedVenueCars) this._claimedVenueCars = new Set();
    if (!this._wreckedVenueCars) this._wreckedVenueCars = new Set();

    let hit = null;
    if (this.streetProps && typeof this.streetProps.claimNearestParkedCar === "function") {
      hit = this.streetProps.claimNearestParkedCar(px, pz, maxDist);
    }
    if (!hit && this.poiVenues && typeof this.poiVenues.claimNearestParkedCar === "function") {
      hit = this.poiVenues.claimNearestParkedCar(px, pz, maxDist);
    }
    // Direct scan of PoiVenueSystem tracked chunks (pv.inst.car, stride 8) if not claimed yet
    if (!hit && this.poiVenues && this.poiVenues.tracked) {
      let bestD2 = maxDist * maxDist;
      for (const g of this.poiVenues.tracked) {
        const pv = g.userData && g.userData.poiVenues;
        const a = pv && pv.inst && pv.inst.car;
        if (!a) continue;
        for (let i = 0; i < a.length; i += 8) {
          const cx = a[i], cy = a[i + 1], cz = a[i + 2];
          if (cy < -500) continue;
          const key = `${Math.round(cx * 2)}|${Math.round(cz * 2)}`;
          if (this._claimedVenueCars.has(key) || this._wreckedVenueCars.has(key)) continue;
          const d2 = (cx - px) * (cx - px) + (cz - pz) * (cz - pz);
          if (d2 < bestD2) {
            bestD2 = d2;
            hit = { key, arr: a, idx: i, x: cx, y: cy, z: cz, yaw: a[i + 3], typeIdx: a[i + 4] | 0, colorHex: a[i + 7] | 0 };
          }
        }
      }
      if (hit && hit.arr) {
        this._claimedVenueCars.add(hit.key);
        hit.arr[hit.idx + 1] = -9999;
        hit.arr[hit.idx] = 1e9;
        try { this.poiVenues._rebuild(this.pos.x, this.pos.z); } catch (_) {}
      }
    }
    if (!hit && this.placesInfo && typeof this.placesInfo.claimNearestParkedCar === "function") {
      hit = this.placesInfo.claimNearestParkedCar(px, pz, maxDist);
    }
    if (!hit) return null;

    // Map parked car type to playable VEHICLE_SPECS
    let specId = "taxi";
    if (hit.kind === "pi_policeCar") specId = "police";
    else if (hit.kind === "pi_fireTruck") specId = "tow_truck";
    else if (typeof hit.typeIdx === "number" && CAR_TYPES[hit.typeIdx]) {
      const tid = CAR_TYPES[hit.typeIdx].id;
      specId = tid === "sedan" ? "taxi" : tid === "coupe" ? "supercar" : tid;
    }
    const specIdx = Math.max(0, VEHICLE_SPECS.findIndex((s) => s.id === specId));
    this._driveEnter = "keep";
    this._claimTrafficCar({
      x: hit.x,
      y: hit.y,
      z: hit.z,
      yaw: hit.yaw || 0,
      v: 0,
      specIdx,
      specId: VEHICLE_SPECS[specIdx].id,
      typeId: specId,
      paintColor: hit.colorHex || undefined,
      hideTaxiSign: specId === "taxi",
    }, null);
    return hit;
  }

  damageWorldParkedCarsInRadius(wx, wz, radius = 5, damage = 45, wy = undefined) {
    if (!this._wreckedVenueCars) this._wreckedVenueCars = new Set();
    if (!this._venueCarHp) this._venueCarHp = new Map();
    let hits = 0;

    if (this.parkedCars && typeof this.parkedCars.impactSphere === "function") {
      hits += this.parkedCars.impactSphere(wx, Number.isFinite(wy) ? wy : this.pos.y, wz, radius, Math.max(1.5, damage / 14), "weapon");
    }
    if (this.streetProps && typeof this.streetProps.damageParkedCarsInRadius === "function") {
      hits += this.streetProps.damageParkedCarsInRadius(wx, wz, radius, damage) || 0;
    }
    if (this.poiVenues && typeof this.poiVenues.damageParkedCarsInRadius === "function") {
      hits += this.poiVenues.damageParkedCarsInRadius(wx, wz, radius, damage) || 0;
    }
    // Direct scan of PoiVenueSystem tracked chunks (pv.inst.car, stride 8)
    if (this.poiVenues && this.poiVenues.tracked) {
      const r2 = (radius + 2.2) * (radius + 2.2);
      let dirty = false;
      for (const g of this.poiVenues.tracked) {
        const pv = g.userData && g.userData.poiVenues;
        const a = pv && pv.inst && pv.inst.car;
        if (!a) continue;
        for (let i = 0; i < a.length; i += 8) {
          const cx = a[i], cy = a[i + 1], cz = a[i + 2];
          if (cy < -500) continue;
          const key = `${Math.round(cx * 2)}|${Math.round(cz * 2)}`;
          if (this._wreckedVenueCars.has(key)) continue;
          const d2 = (cx - wx) * (cx - wx) + (cz - wz) * (cz - wz);
          if (d2 <= r2) {
            const hp = (this._venueCarHp.has(key) ? this._venueCarHp.get(key) : 80) - damage;
            this._venueCarHp.set(key, hp);
            hits++;
            if (hp <= 0) {
              this._wreckedVenueCars.add(key);
              a[i + 7] = 0x1e1e22; // Charred dark hull
              dirty = true;
              const fx = this.vehicleDamage?._fx?.();
              if (fx) {
                fx.spawn("explosion", new THREE.Vector3(cx, cy + 1.0, cz), { scale: 0.95 });
                fx.spawn("smoke", new THREE.Vector3(cx, cy + 1.6, cz), { count: 3, scale: 0.45, life: 4 });
              }
              this.vehicleDamage?._sfx?.("explosion", cx, cy, cz, 0.85);
            }
          }
        }
      }
      if (dirty) {
        try { this.poiVenues._rebuild(this.pos.x, this.pos.z); } catch (_) {}
      }
    }
    if (this.placesInfo && typeof this.placesInfo.damageParkedCarsInRadius === "function") {
      hits += this.placesInfo.damageParkedCarsInRadius(wx, wz, radius, damage) || 0;
    }
    return hits;
  }

  handleVehicleInteract() {
    if (this.carjack.active) { this.carjack.skip(); return true; } // [polish] E again skips the carjack
    if (this.kaiju && this.kaiju.active) return false;
    if (this.mode === "airliner" && this.airliner) {
      this.airliner.exitToWalk();
      return true;
    }
    if (this.mode === "boat" && this.maritime) {
      this.maritime.exitToWalk();
      return true;
    }
    if (this.mode === "helicopter") {
      const grounded = Boolean(this.heliLanded || (this.heli && this.heli.state.grounded));
      if (!grounded) {
        this._bailingOutMidAir = true;
        this._fallPeakY = this.pos.y;
      }
      this.setMode("walk");
      return true;
    }
    if (this.mode === "walk") {
      // 1. Board nearby Airport Commercial Airliner (within 45 m)
      if (this.airliner && this.airliner.tryBoardNearest(this.pos.x, this.pos.y, this.pos.z, 45)) {
        return true;
      }
      // 2. Board nearby Docked / Water Boat (within 26 m)
      if (this.maritime && this.maritime.tryBoardNearest(this.pos.x, this.pos.y, this.pos.z, 26)) {
        return true;
      }
      // 3. Board landed Helicopter (within 12 m)
      if (this.parkedHeli && Math.hypot(this.pos.x - this.parkedHeli.x, this.pos.z - this.parkedHeli.z) < 12) {
        this.setMode("helicopter");
        return true;
      }
      // 4. Enter player's own parked car (within 7.5 m)
      const ownParked = this.parkedCars.nearestEnterable(this.pos.x, this.pos.z, 7.5);
      if (ownParked) {
        this.setMode("drive");
        return true;
      }
      // 5. Enter parked car in parking lot / curbside (within 7.5 m)
      if (this.claimNearestWorldParkedCar(this.pos.x, this.pos.z, 7.5)) {
        return true;
      }
      // 6. Carjack nearby AI traffic car (within 7.5 m) — NEVER summon a car out of thin air if none is nearby!
      if (this.hijackNearestTrafficCar(7.5, { sequence: true })) {
        return true;
      }
      return false;
    } else if (this.mode === "drive") {
      stopVehicleSirenAudio();
      this.sirenActive = false;
      this.setMode("walk");
      return true;
    }
    return false;
  }

  isDrivingTank() {
    if (this.kaiju && this.kaiju.active && this.kaiju.activeUnit === "tank") return true;
    return Boolean(this.mode === "drive" && this.vehicleMesh && this.vehicleMesh.userData && this.vehicleMesh.userData.isTank);
  }

  triggerPlayerPunch() {
    if (this.mode !== "walk") return 0;
    getWeaponSfx(this).play("punch", { gain: 0.6 });
    this._punchDuration = 0.32;
    this._punchTimer = this._punchDuration;
    this._punchHand = this._punchHand === "L" ? "R" : "L";
    const { leftArm, rightArm } = (this.avatarMesh && this.avatarMesh.userData) || {};
    const punchArm = this._punchHand === "R" ? rightArm : leftArm;
    const guardArm = this._punchHand === "R" ? leftArm : rightArm;
    if (punchArm) {
      punchArm.rotation.x = -1.65;
      punchArm.rotation.z = this._punchHand === "R" ? -0.22 : 0.22;
    }
    if (guardArm) {
      guardArm.rotation.x = -0.55;
      guardArm.rotation.z = 0;
    }
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const fx = this.pos.x + fwdX * 1.3;
    const fy = this.pos.y + 1.2;
    const fz = this.pos.z + fwdZ * 1.3;
    let hits = 0;
    if (this.traffic && typeof this.traffic.triggerImpactSphere === "function") {
      // Physically matched melee punch against a 75 kg human (~90-140 N*s momentum -> dv_xy <= 1.25 m/s, dv_y = 0.0 m/s)
      hits += this.traffic.triggerImpactSphere(fx, fy, fz, 2.2, {
        vx: fwdX * 1.2,
        vy: 0.0,
        vz: fwdZ * 1.2,
        force: 0.45,
        damage: 0,
        pedsOnly: true,
        source: "punch",
      });
      if (hits === 0) {
        hits += this.traffic.triggerImpactSphere(this.pos.x + fwdX * 0.5, fy, this.pos.z + fwdZ * 0.5, 1.8, {
          vx: fwdX * 1.2,
          vy: 0.0,
          vz: fwdZ * 1.2,
          force: 0.45,
          damage: 0,
          pedsOnly: true,
          source: "punch",
        });
      }
    }
    return hits;
  }

  triggerHornOrSiren() {
    if (this.mode !== "drive") return false;
    const spec = VEHICLE_SPECS[this.vehicleIdx];
    if (!spec) return false;
    const vName = getVehicleName(spec.id, spec.name);
    if (spec.id === "ambulance" || spec.id === "tow_truck" || spec.id === "police") {
      this.sirenActive = !this.sirenActive;
      if (this.vehicleMesh && this.vehicleMesh.userData) {
        this.vehicleMesh.userData.sirenActive = this.sirenActive;
      }
      if (!this._audioMuted) playVehicleHornOrSiren(spec.id, this.sirenActive);
      const sub = this.sirenActive
        ? spec.id === "tow_truck"
          ? getLang() === "zh" ? "工程警示灯开启" : "BEACON ON"
          : getLang() === "zh" ? "急救警笛开启" : "SIREN ON"
        : getLang() === "zh" ? "警报关闭" : "SIREN OFF";
      showVehicleToast(vName, sub);
    } else {
      playVehicleHornOrSiren(spec.id, false);
      showVehicleToast(vName, getLang() === "zh" ? "鸣笛" : "HORN");
    }
    return Boolean(this.sirenActive);
  }

  setTimeOfDay(preset) {
    if (this.atmosphere) {
      const h = preset === "noon"
        ? (this.atmosphere.presetHour?.("noon") ?? 12.5)
        : preset === "sunset"
          ? (this.atmosphere.presetHour?.("dusk") ?? 17.2)
          : preset === "night"
            ? (this.atmosphere.presetHour?.("night") ?? 22.0)
            : 12.0;
      this.atmosphere.setTime(h);
      if (preset === "overcast") this.atmosphere.setWeather("cloudy", true);
      else this.atmosphere.setWeather("clear", true);
    }
    const presets = {
      noon: {
        labelEn: "DAY",
        labelZh: "正午",
        zenith: 0x2b6cb0,
        horizon: 0xbfd8ec,
        ground: 0x636e72,
        fog: 0.00011,
        sunCol: 0xfff4dc,
        sunInt: 1.55,
        hemiSky: 0xe2f1ff,
        hemiGround: 0x687064,
        hemiInt: 0.95,
        ambCol: 0xffffff,
        ambInt: 0.35,
        sunOffset: [380, 680, 340],
      },
      sunset: {
        labelEn: "SUNSET",
        labelZh: "日落",
        zenith: 0x3b4d7a,
        horizon: 0xf08c5b,
        ground: 0x4a3b36,
        fog: 0.00016,
        sunCol: 0xff9a52,
        sunInt: 1.75,
        hemiSky: 0xffb284,
        hemiGround: 0x584858,
        hemiInt: 0.92,
        ambCol: 0xd89078,
        ambInt: 0.45,
        sunOffset: [-620, 260, 420],
      },
      night: {
        labelEn: "NIGHT",
        labelZh: "夜景",
        zenith: 0x091326,
        horizon: 0x1c2f4f,
        ground: 0x182234,
        fog: 0.00013,
        sunCol: 0x9cb8ff,
        sunInt: 1.08,
        hemiSky: 0x7498dc,
        hemiGround: 0x445372,
        hemiInt: 1.25,
        ambCol: 0x6882b8,
        ambInt: 0.92,
        sunOffset: [260, 520, -360],
      },
      overcast: {
        labelEn: "OVERCAST",
        labelZh: "阴天",
        zenith: 0x7c8b99,
        horizon: 0xb8c4cf,
        ground: 0x5c646b,
        fog: 0.00028,
        sunCol: 0xe2e8f0,
        sunInt: 0.85,
        hemiSky: 0xc8d4e0,
        hemiGround: 0x666e75,
        hemiInt: 0.95,
        ambCol: 0xd8e0e8,
        ambInt: 0.45,
        sunOffset: [200, 720, 200],
      },
    };
    const p = presets[preset] || presets.noon;
    this.scene.background.setHex(p.horizon);
    this.scene.fog.color.setHex(p.horizon);
    this.scene.fog.density = p.fog;
    this.sunLight.color.setHex(p.sunCol);
    this.sunLight.intensity = p.sunInt;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiInt;
    if (this.ambientLight) {
      this.ambientLight.color.setHex(p.ambCol);
      this.ambientLight.intensity = p.ambInt;
    }
    this.sunOffset.set(p.sunOffset[0], p.sunOffset[1], p.sunOffset[2]);
    this.sunDir.copy(this.sunOffset).normalize();

    const timeLabelEl = document.getElementById("time-btn-label");
    if (timeLabelEl) timeLabelEl.textContent = getLang() === "zh" ? p.labelZh : p.labelEn;

    const emInt = preset === "night" ? 1.25 : preset === "sunset" ? 0.52 : 0.06;
    if (this.mats && this.mats.buildingMats) {
      for (const m of Object.values(this.mats.buildingMats)) {
        m.emissiveIntensity = emInt;
      }
    }
    const wfcNightEm = preset === "night" ? 1.85 : preset === "sunset" ? 0.72 : 0.04;
    if (this.mats && this.mats.wfcBldgMat && this.mats.wfcBldgMat.userData.nightUniforms) {
      this.mats.wfcBldgMat.userData.nightUniforms.uNightEmissive.value = wfcNightEm;
    }
    if (
      this.skylineInstanced &&
      this.skylineInstanced.material &&
      this.skylineInstanced.material.userData.lodNightUniforms
    ) {
      this.skylineInstanced.material.userData.lodNightUniforms.uLodNightEmissive.value =
        preset === "night" ? 1.25 : preset === "sunset" ? 0.36 : 0.0;
    }
    if (this.playerLight) {
      this.playerLight.intensity = preset === "night" ? 4.5 : preset === "sunset" ? 3.0 : 0.0;
      this.playerLight.distance = 65;
    }

    if (this.skyDome && this.skyDome.uniforms) {
      this.skyDome.uniforms.uZenithColor.value.setHex(p.zenith);
      this.skyDome.uniforms.uHorizonColor.value.setHex(p.horizon);
      this.skyDome.uniforms.uGroundColor.value.setHex(p.ground);
      this.skyDome.uniforms.uSunColor.value.setHex(p.sunCol);
      this.skyDome.uniforms.uSunIntensity.value = preset === "night" ? 0.15 : 1.0;
      this.skyDome.uniforms.uSunDir.value.copy(this.sunDir);
    }
  }

  _renderQuickDestinationChips() {
    // Hardcoded destination suggestion chips intentionally removed so users type searches directly.
    const chipsSec = document.getElementById("location-chips-section");
    if (chipsSec) chipsSec.classList.add("hidden");
  }

  _updateActiveQuickChip(lat, lon) {
    document.querySelectorAll(".loc-chip").forEach((chip) => {
      const cLat = Number(chip.dataset.lat);
      const cLon = Number(chip.dataset.lon);
      const isMatch = Math.hypot(cLat - lat, cLon - lon) < 0.08;
      chip.classList.toggle("active", isMatch);
    });
  }

  _bindHudControls() {
    // Zone 1: Spotlight Location Pill & Address Search
    this._renderQuickDestinationChips();

    const locPill = document.getElementById("location-pill");
    const locPanel = document.getElementById("location-search-panel");
    const locInput = document.getElementById("location-input");
    const locEsc = document.getElementById("location-esc-badge");
    const resultsSec = document.getElementById("location-results-section");
    const resultsEl = document.getElementById("location-results");
    let debounceTimer = null;
    let lastResults = [];

    if (locPill && locPanel) {
      const toggleSearch = (e) => {
        if (e.target && e.target.closest && e.target.closest("#btn-copy-link")) return;
        e.stopPropagation();
        locPanel.classList.toggle("hidden");
        if (!locPanel.classList.contains("hidden") && locInput) {
          locInput.focus();
          locInput.select();
        }
      };
      locPill.addEventListener("click", toggleSearch);
      locPill.addEventListener("keydown", (e) => {
        if (e.target && e.target.closest && e.target.closest("#btn-copy-link")) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleSearch(e);
        }
      });
    }
    const copyLinkBtn = document.getElementById("btn-copy-link");
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyLinkBtn.blur();
        this._copyShareLink();
      });
    }

    if (locEsc && locPanel) {
      locEsc.addEventListener("click", () => {
        locPanel.classList.add("hidden");
      });
    }

    const locDropdown = document.getElementById("location-dropdown");
    const renderSearchResults = (items, hasQueried = false) => {
      const uniqueItems = dedupeSearchResults(items || []).slice(0, 7);
      lastResults = uniqueItems;
      if (!resultsSec || !resultsEl) return;
      if (uniqueItems.length === 0) {
        if (hasQueried) {
          resultsSec.classList.remove("hidden");
          if (locDropdown) locDropdown.classList.remove("hidden");
          resultsEl.innerHTML = `<div class="loc-result-item" style="color:rgba(255,255,255,0.45);cursor:default;padding:8px 12px;font-size:12px;">${getLang() === "zh" ? "无搜索结果" : "No results found"}</div>`;
          return;
        }
        resultsSec.classList.add("hidden");
        if (locDropdown) locDropdown.classList.add("hidden");
        resultsEl.innerHTML = "";
        return;
      }
      resultsEl.innerHTML = "";
      uniqueItems.forEach((item) => {
        const btn = document.createElement("div");
        btn.className = "loc-result-item";
        btn.style.display = "flex";
        btn.style.alignItems = "center";
        btn.style.gap = "8px";
        btn.innerHTML = `
          <div style="flex:1;min-width:0;cursor:pointer;">
            <div class="loc-result-main">${item.name}</div>
            <div class="loc-result-sub">${item.sub || `${item.lat.toFixed(4)}°, ${item.lon.toFixed(4)}°`}</div>
          </div>
          <button type="button" class="loc-fsd-btn" title="Auto-Drive / FSD to this destination">FSD</button>
        `;
        const fsdActionBtn = btn.querySelector(".loc-fsd-btn");
        if (fsdActionBtn) {
          fsdActionBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (locPanel) locPanel.classList.add("hidden");
            if (locInput) locInput.value = item.name;
            this.setFsdDestinationLatLon(item.lat, item.lon, item.name);
          });
        }
        btn.addEventListener("click", () => {
          if (locPanel) locPanel.classList.add("hidden");
          if (locInput) locInput.value = item.name;
          this.teleportToLocation(item.lat, item.lon, item.sub || item.name, item.name);
        });
        resultsEl.appendChild(btn);
      });
      resultsSec.classList.remove("hidden");
      if (locDropdown) locDropdown.classList.remove("hidden");
    };

    if (locInput) {
      locInput.addEventListener("input", () => {
        const q = locInput.value.trim();
        if (debounceTimer) clearTimeout(debounceTimer);
        if (q.length < 2) {
          renderSearchResults([]);
          return;
        }
        debounceTimer = setTimeout(async () => {
          const lmMatches = this.propertyInspector ? this.propertyInspector.searchLandmarks(q) : [];
          const addrResults = await searchAddress(q);
          renderSearchResults([...lmMatches, ...(addrResults || [])], true);
        }, 200);
      });

      locInput.addEventListener("keydown", async (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const q = locInput.value.trim();
          if (!q) return;
          const results = lastResults.length > 0 ? lastResults : await searchAddress(q);
          if (results && results.length > 0) {
            const top = results[0];
            if (locPanel) locPanel.classList.add("hidden");
            locInput.blur();
            await this.teleportToLocation(top.lat, top.lon, top.sub || top.name, top.name);
          }
        }
      });
    }

    // Zone 2: Top-Right Progressive Disclosure Action Dock
    const modeBtn = document.getElementById("mode-vehicle-btn");
    const popover = document.getElementById("mode-vehicle-menu");
    if (modeBtn && popover) {
      modeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        popover.classList.toggle("hidden");
      });
    }
    this.modeMenu = new ModeMenu(this);

    document.querySelectorAll(".popover-mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.blur();
        this.setMode(btn.dataset.mode);
        if (popover) popover.classList.add("hidden");
      });
    });

    const timeBtn = document.getElementById("time-btn");
    if (timeBtn) {
      timeBtn.addEventListener("click", () => {
        if (this.atmosphere) return; // feature/atmosphere owns the time & weather pill
        this.timePresetIdx = (this.timePresetIdx + 1) % TIME_PRESET_ORDER.length;
        this.setTimeOfDay(TIME_PRESET_ORDER[this.timePresetIdx]);
      });
    }

    const fsdBtn = document.getElementById("fsd-btn");
    if (fsdBtn) {
      fsdBtn.addEventListener("click", () => this.toggleFsd());
    }

    const camBtn = document.getElementById("camera-btn");
    if (camBtn) {
      camBtn.addEventListener("click", () => this.cycleCameraMode());
    }

    const muteBtn = document.getElementById("btn-audio-mute");
    if (muteBtn) {
      muteBtn.addEventListener("click", () => {
        muteBtn.blur();
        this.toggleAudioMute();
      });
    }
    this._syncAudioMuteBtn();

    const langBtn = document.getElementById("lang-btn");
    if (langBtn) {
      langBtn.addEventListener("click", () => {
        setLang(getLang() === "en" ? "zh" : "en");
        this._syncAudioMuteBtn();
      });
    }
  }

  _prefersReducedMotion() {
    return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }

  _showQuietToast(msg, durationMs = 2000) {
    if (typeof document === "undefined") return;
    let el = document.getElementById("hud-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "hud-toast";
      el.className = "hud-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    clearTimeout(this._quietToastTimer);
    if (!msg) {
      el.classList.remove("show");
      return;
    }
    el.textContent = msg;
    el.classList.add("show");
    this._quietToastTimer = setTimeout(() => el.classList.remove("show"), durationMs);
  }

  _nearestKnownCity(lat, lon) {
    const hubs = [
      { lat: 25.1972, lon: 55.2744, city: "Dubai" },
      { lat: -33.8688, lon: 151.2093, city: "Sydney" },
      { lat: 1.2834, lon: 103.8607, city: "Singapore" },
      { lat: 41.9028, lon: 12.4964, city: "Rome" },
      { lat: 52.5200, lon: 13.4050, city: "Berlin" },
      { lat: 43.6532, lon: -79.3832, city: "Toronto" },
      { lat: 39.9087, lon: 116.3975, city: "Beijing" },
    ];
    let bestCity = "";
    let bestDistKm = 40;
    const consider = (cLat, cLon, city) => {
      if (!city || !Number.isFinite(cLat) || !Number.isFinite(cLon)) return;
      const dLat = (lat - cLat) * 111.32;
      const dLon = (lon - cLon) * 111.32 * Math.cos(((lat + cLat) * 0.5 * Math.PI) / 180);
      const km = Math.hypot(dLat, dLon);
      if (km <= bestDistKm) {
        bestDistKm = km;
        bestCity = city;
      }
    };
    for (const d of QUICK_WORLD_DESTINATIONS) {
      consider(d.lat, d.lon, (d.city || "").split(",")[0].trim());
    }
    for (const s of SCENIC_STOPS) {
      consider(s.lat, s.lon, (s.name || "").split("·")[0].trim());
    }
    for (const h of hubs) {
      consider(h.lat, h.lon, h.city);
    }
    return bestCity;
  }

  _syncUrlParams(lat, lon, mode = this.mode, name = this.currentCityName) {
    if (typeof window === "undefined" || !window.history || !window.history.replaceState) return;
    try {
      const url = new URL(window.location.href);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        url.searchParams.set("lat", lat.toFixed(5));
        url.searchParams.set("lon", lon.toFixed(5));
      } else if (this.worldOrigin && this.worldOrigin.mPerDegLat) {
        const liveLat = this.worldOrigin.centerLat - this.pos.z / this.worldOrigin.mPerDegLat;
        const liveLon = this.worldOrigin.centerLon + this.pos.x / this.worldOrigin.mPerDegLon;
        url.searchParams.set("lat", liveLat.toFixed(5));
        url.searchParams.set("lon", liveLon.toFixed(5));
      }
      const activeMode = this.kaiju && this.kaiju.active ? "kaiju" : mode;
      if (activeMode) url.searchParams.set("mode", activeMode);
      const cleanName = String(name || "").trim();
      if (cleanName) url.searchParams.set("name", cleanName);
      else url.searchParams.delete("name");
      window.history.replaceState(null, "", url.toString());
    } catch (_) {}
  }

  async _copyShareLink() {
    this._syncUrlParams();
    const href = window.location.href;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(href);
        copied = true;
      }
    } catch (_) {}
    if (!copied && typeof document !== "undefined") {
      try {
        const ta = document.createElement("textarea");
        ta.value = href;
        ta.setAttribute("readonly", "");
        ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (_) {}
    }
    if (copied) this._showQuietToast(t("Link copied"), 2000);
  }

  _syncAudioMuteBtn() {
    const btn = document.getElementById("btn-audio-mute");
    if (!btn) return;
    const muted = Boolean(this._audioMuted);
    btn.classList.toggle("is-muted", muted);
    btn.setAttribute("aria-pressed", muted ? "true" : "false");
    const lbl = `${t(muted ? "Unmute" : "Mute")} [${keyCaps("audio_mute")}]`;
    btn.title = lbl;
    btn.setAttribute("aria-label", lbl);
  }

  toggleAudioMute() {
    const nextMuted = this.ambientAudio ? this.ambientAudio.toggleMute() : !this._audioMuted;
    this._audioMuted = Boolean(nextMuted);
    try { getWeaponSfx(this)?.setMuted(this._audioMuted); } catch (_) {}
    if (this._audioMuted) {
      try { stopVehicleSirenAudio(); } catch (_) {}
      this.sirenActive = false;
    }
    this._syncAudioMuteBtn();
    return this._audioMuted;
  }

  togglePhotoMode() {
    if (typeof document === "undefined") return false;
    const hidden = document.body.classList.toggle("hud-hidden");
    if (hidden) {
      this._showQuietToast(t("Photo mode · Press P to exit"), 2000);
    } else {
      this._showQuietToast("", 0);
    }
    return hidden;
  }

  _ensureFsdBeacon() {
    if (this.fsd.beaconMesh) return this.fsd.beaconMesh;
    const grp = new THREE.Group();
    const beamGeo = new THREE.CylinderGeometry(1.4, 1.4, 240, 16, 1, true);
    beamGeo.translate(0, 120, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringGeo = new THREE.RingGeometry(3.2, 5.2, 28);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    grp.add(new THREE.Mesh(beamGeo, beamMat));
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.35;
    grp.add(ring);
    grp.visible = false;
    this.scene.add(grp);
    this.fsd.beaconMesh = grp;
    return grp;
  }

  get signals() {
    return (this.streetFeatures && this.streetFeatures.activeSignals) || [];
  }

  get fsdActive() {
    return Boolean(this.fsd && this.fsd.active);
  }

  set fsdActive(val) {
    if (!this.fsd) return;
    const on = Boolean(val);
    if (on && !this.fsd.active) {
      if (this.fsd.destX === 0 && this.fsd.destZ === 0) {
        const dist = this.mode === "airliner" ? 2400 : this.mode === "helicopter" ? 850 : 480;
        this.fsd.destX = this.pos.x + Math.sin(this.yaw) * dist;
        this.fsd.destZ = this.pos.z + Math.cos(this.yaw) * dist;
      }
      this.setFsdDestination(this.fsd.destX, this.fsd.destZ, this.fsd.label || "Destination");
    } else if (!on && this.fsd.active) {
      this.stopFsd();
    }
  }

  get carSpeed() {
    return this.speed;
  }

  set carSpeed(v) {
    this.speed = Number(v) || 0;
  }

  isInTunnelCorridor(wx, wz) {
    return Boolean(sampleTunnelCorridorAt(this, wx, wz, 4.5));
  }

  _ensureFsdRouteActive() {
    if (!this.fsd || !this.fsd.active || !this.navigator) return;
    if (this.fsd.destX === 0 && this.fsd.destZ === 0) {
      this.fsd.destX = this.pos.x + Math.sin(this.yaw) * 420;
      this.fsd.destZ = this.pos.z + Math.cos(this.yaw) * 420;
    }
    const dGoal = this.navigator.dest
      ? Math.hypot(this.navigator.dest.x - this.fsd.destX, this.navigator.dest.z - this.fsd.destZ)
      : Infinity;
    if (!this.navigator.active || dGoal > 8.0) {
      const now = performance.now(); // routing rebuilds the road graph: retry every 2 s, not every frame
      if (now - (this.fsd.routeTryAt || 0) < 2000) return;
      this.fsd.routeTryAt = now;
      this.navigator.routeTo(this.pos, { x: this.fsd.destX, z: this.fsd.destZ }, this.fsd.label || "Destination");
    }
  }

  /**
   * Sidewalk & Footway FSD controller for human walker mode:
   * - Follows local A* sidewalk/footway waypoints tightly (lookAhead = 6m)
   * - Scans 9 candidate angles out to 8m for moving/parked cars, buildings, and water
   * - Yields/pauses if a fast moving car crosses directly in front (< 4.5m)
   */
  _computeWalkFsdInput(dt) {
    const distToDest = Math.hypot(this.fsd.destX - this.pos.x, this.fsd.destZ - this.pos.z);
    if (distToDest < 4.5) {
      this.speed = 0;
      this._onFsdArrived();
      return { yaw: this.yaw, spd: 0 };
    }
    this._ensureFsdRouteActive();
    if (this.navigator) this.navigator.update(this.pos, performance.now());

    const wp = (this.navigator && this.navigator.getLookaheadPoint && this.navigator.getLookaheadPoint(this.pos.x, this.pos.z, 6.0))
      || { x: this.fsd.destX, z: this.fsd.destZ };
    const baseYaw = Math.atan2(wp.x - this.pos.x, wp.z - this.pos.z);
    const inTunnel = Boolean((wp && wp.tunnel) || this.isInTunnelCorridor(this.pos.x, this.pos.z));

    const carObs = this.vehicleDamage
      ? this.vehicleDamage.getNearbyCarObstacles(this.pos.x, this.pos.z, this.pos.y, 15.0)
      : [];

    // Check if a moving traffic car is crossing right in front of the walker
    const sinB = Math.sin(baseYaw), cosB = Math.cos(baseYaw);
    for (let i = 0; i < carObs.length; i++) {
      const c = carObs[i];
      if (c.spd < 1.5) continue;
      const dx = c.x - this.pos.x, dz = c.z - this.pos.z;
      const fwdDist = dx * sinB + dz * cosB;
      const latDist = Math.abs(-dx * cosB + dz * sinB);
      if (fwdDist > 0.2 && fwdDist < 4.5 && latDist < c.hw + 1.25) {
        return { yaw: baseYaw, spd: 0 };
      }
    }

    const isWalkAngleBlocked = (ang) => {
      const sa = Math.sin(ang), ca = Math.cos(ang);
      for (const dist of [2.2, 4.2, 6.8]) {
        const px = this.pos.x + sa * dist;
        const pz = this.pos.z + ca * dist;
        if (!inTunnel && this.collision && this.collision.insideAny(px, pz, this.pos.y + 0.6)) return true;
        const surf = this.sampleRoadSurface(px, this.pos.y, pz);
        if (!inTunnel && this.water && this.water.isUnsupportedWater(px, pz, this.pos.y, surf)) return true;
        for (let i = 0; i < carObs.length; i++) {
          const c = carObs[i];
          const dx = px - c.x, dz = pz - c.z;
          const along = Math.abs(dx * c.ux + dz * c.uz);
          const lat = Math.abs(-dx * c.uz + dz * c.ux);
          if (along < c.hl + 0.85 && lat < c.hw + 0.85) return true;
        }
      }
      if (!inTunnel && this.collision) {
        const hitF = this.collision.segmentHit(this.pos.x, this.pos.y + 0.6, this.pos.z, sa, 0, ca, 4.5);
        if (hitF < 0.92) return true;
      }
      return false;
    };

    let chosenYaw = baseYaw;
    if (isWalkAngleBlocked(baseYaw)) {
      for (const off of [0.38, -0.38, 0.76, -0.76, 1.15, -1.15, 1.55, -1.55, 2.0, -2.0]) {
        if (!isWalkAngleBlocked(baseYaw + off)) {
          chosenYaw = baseYaw + off;
          break;
        }
      }
    }
    return {
      yaw: chosenYaw,
      spd: distToDest > 28.0 ? 11.5 : 6.2,
    };
  }

  /**
   * Autonomous Collision-Avoiding Car & Tank FSD Pilot:
   * - Follows road-network A* route with right-hand lane keeping & corner-safe intersection turns
   * - Evaluates a 15-angle LiDAR trajectory fan out to 28m against moving AI traffic (t = 0..1.3s),
   *   parked/wrecked cars, pedestrians, airliners, buildings, and unsupported water
   * - Overtakes / steers cleanly around slower or stopped vehicles when an adjacent lane is clear
   * - Applies Adaptive Cruise Control (ACC), Predictive Automatic Emergency Braking (AEB),
   *   and Auto-Reverse Unstick Recovery
   */
  _applyDriveFsd(dt, spec = VEHICLE_SPECS[this.vehicleIdx]) {
    // The trip ends at the destination or, when that is off-road (inside a building, a park),
    // at the end of the route to it: the nearest reachable road point.
    const nav = this.navigator;
    const navDest = nav && nav.dest;
    const routeEnd = navDest && Math.hypot(navDest.x - this.fsd.destX, navDest.z - this.fsd.destZ) < 8.0 ? nav.routeEnd : null;
    const distToDest = Math.min(
      Math.hypot(this.fsd.destX - this.pos.x, this.fsd.destZ - this.pos.z),
      routeEnd ? Math.hypot(routeEnd.x - this.pos.x, routeEnd.z - this.pos.z) : Infinity
    );
    if (distToDest < 10.0) {
      this.speed = 0;
      this._fsdBraking = true;
      this._onFsdArrived();
      return { throttle: 0, steerInput: 0, handbrake: true };
    }

    this._ensureFsdRouteActive();
    if (this.navigator) this.navigator.update(this.pos, performance.now());

    const lookDist = Math.max(10.5, Math.min(18.0, Math.abs(this.speed) * 0.68 + 8.5));
    const wp = (this.navigator && this.navigator.getLookaheadPoint && this.navigator.getLookaheadPoint(this.pos.x, this.pos.z, lookDist))
      || { x: this.fsd.destX, z: this.fsd.destZ, turnAngle: 0, distToRoute: 0, tunnel: false };

    let baseDesiredYaw = Math.atan2(wp.x - this.pos.x, wp.z - this.pos.z);
    const inTunnel = Boolean(wp.tunnel || this.isInTunnelCorridor(this.pos.x, this.pos.z));

    const pHL = (spec && spec.length ? spec.length : 4.6) * 0.5;
    const pHW = (spec && spec.width ? spec.width : 2.0) * 0.5;

    // Gather all nearby moving traffic cars, wrecks, player parked cars, and POI parked cars
    const carObs = this.vehicleDamage
      ? this.vehicleDamage.getNearbyCarObstacles(this.pos.x, this.pos.z, this.pos.y, 38.0)
      : [];

    // Also include pedestrians within 22m
    const pedObs = [];
    if (this.traffic && Array.isArray(this.traffic.peds)) {
      for (let i = 0; i < this.traffic.peds.length; i++) {
        const p = this.traffic.peds[i];
        if (!p || !p.active || p.state === "lying") continue;
        if (Math.abs((p.y || 0) - this.pos.y) > 3.5) continue;
        const d2 = (p.x - this.pos.x) * (p.x - this.pos.x) + (p.z - this.pos.z) * (p.z - this.pos.z);
        if (d2 <= 22 * 22) {
          pedObs.push({
            x: p.x, z: p.z,
            ux: p.hx || 0, uz: p.hz || 1,
            spd: p.state === "walking" ? 1.4 : 0,
            hl: 0.7, hw: 0.7,
          });
        }
      }
    }

    // Handle active reverse-and-turn unstick maneuver
    if (this.fsd.reverseTimer > 0) {
      this.fsd.reverseTimer = Math.max(0, this.fsd.reverseTimer - dt);
      const revSteer = this.fsd.reverseSteer || 1;
      // Check rear clearance before backing up
      const backX = this.pos.x - Math.sin(this.yaw) * (pHL + 2.2);
      const backZ = this.pos.z - Math.cos(this.yaw) * (pHL + 2.2);
      const rearBlocked = !inTunnel && this.collision && this.collision.insideAny(backX, backZ, this.pos.y + 0.6);
      if (rearBlocked) {
        this.fsd.reverseTimer = 0;
      } else {
        this.speed = -6.5;
        this.yaw += revSteer * 0.85 * dt;
        this._fsdBraking = false;
        return { throttle: -1, steerInput: revSteer, handbrake: false };
      }
    }

    // 15-Angle LiDAR Trajectory Fan around baseDesiredYaw
    const candOffsets = [0, 0.11, -0.11, 0.22, -0.22, 0.34, -0.34, 0.48, -0.48, 0.62, -0.62, 0.78, -0.78, 0.96, -0.96];
    const sampleDists = [3.2, 6.2, 9.8, 14.0, 19.0, 25.0];

    let bestYaw = baseDesiredYaw;
    let bestOffset = 0;
    let bestCost = Infinity;
    let bestMinObsDist = Infinity;
    let bestLeadSpd = Infinity;
    let bestWallDist = Infinity;

    for (let ci = 0; ci < candOffsets.length; ci++) {
      const off = candOffsets[ci];
      const candYaw = baseDesiredYaw + off;
      const sa = Math.sin(candYaw), ca = Math.cos(candYaw);
      let cost = Math.abs(off) * 18.0 + Math.abs(this._angleDiff(this.yaw, candYaw)) * 7.5;
      let minObsDist = Infinity;
      let leadSpd = Infinity;
      let wallDist = Infinity;

      for (let di = 0; di < sampleDists.length; di++) {
        const d = sampleDists[di];
        if (d > distToDest + 2.0) break;
        const px = this.pos.x + sa * d;
        const pz = this.pos.z + ca * d;

        // 1. Building & Water check
        if (!inTunnel) {
          const hitBldg = this.collision && (
            this.collision.insideAny(px, pz, this.pos.y + 0.6) ||
            (d <= 15.0 && this.collision.resolveCar(px, this.pos.y, pz, candYaw, spec).hit)
          );
          const surf = this.sampleRoadSurface(px, this.pos.y, pz);
          const hitWater = this.water && this.water.isUnsupportedWater(px, pz, this.pos.y, surf);
          if (hitBldg || hitWater) {
            cost += (32.0 - d) * 650.0;
            if (d < wallDist) wallDist = d;
            break;
          }
        }

        // 2. Moving & Parked Cars check (at current pose t=0 and predicted pose tPred)
        const tPred = Math.min(1.3, d / Math.max(8.5, Math.abs(this.speed) + 4.5));
        for (let oi = 0; oi < carObs.length; oi++) {
          const c = carObs[oi];
          for (let step = 0; step < 2; step++) {
            const tt = step === 0 ? 0 : tPred;
            const ox = c.x + c.ux * c.spd * tt;
            const oz = c.z + c.uz * c.spd * tt;
            const dx = px - ox, dz = pz - oz;
            const along = Math.abs(dx * c.ux + dz * c.uz);
            const lat = Math.abs(-dx * c.uz + dz * c.ux);
            const safeL = c.hl + pHL + 1.45;
            const safeW = c.hw + pHW + 1.15;
            if (along < safeL && lat < safeW) {
              cost += (32.0 - d) * 240.0;
              const clearD = Math.max(0, d - c.hl - pHL);
              if (clearD < minObsDist) {
                minObsDist = clearD;
                leadSpd = c.spd * (c.ux * sa + c.uz * ca);
              }
            } else if (along < safeL + 1.5 && lat < safeW + 0.85) {
              // Soft proximity cushion penalty
              cost += (30.0 - d) * 18.0;
            }
          }
        }

        // 3. Pedestrian check
        for (let pi = 0; pi < pedObs.length; pi++) {
          const p = pedObs[pi];
          const ox = p.x + p.ux * p.spd * tPred;
          const oz = p.z + p.uz * p.spd * tPred;
          if (Math.hypot(px - ox, pz - oz) < pHW + p.hw + 1.35) {
            cost += (32.0 - d) * 280.0;
            const clearD = Math.max(0, d - pHL - p.hl);
            if (clearD < minObsDist) {
              minObsDist = clearD;
              leadSpd = 0;
            }
          }
        }
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestYaw = candYaw;
        bestOffset = off;
        bestMinObsDist = minObsDist;
        bestLeadSpd = leadSpd;
        bestWallDist = wallDist;
      }
    }

    // Immediate forward-corridor scan along current heading AND bestYaw for ACC / AEB & lateral repulsion
    const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
    const sinBest = Math.sin(bestYaw), cosBest = Math.cos(bestYaw);
    let minClearAhead = bestMinObsDist;
    let leadAlongSpd = bestLeadSpd;
    let repulseYawDelta = 0;

    for (let oi = 0; oi < carObs.length; oi++) {
      const c = carObs[oi];
      const dx = c.x - this.pos.x, dz = c.z - this.pos.z;
      // Check along current heading
      const fwdCur = dx * sinY + dz * cosY;
      const latCur = -dx * cosY + dz * sinY; // + = right of player, - = left of player
      // Check along chosen bestYaw
      const fwdBest = dx * sinBest + dz * cosBest;
      const latBest = -dx * cosBest + dz * sinBest;

      const hdot = Math.abs(c.ux * sinY + c.uz * cosY);
      const oHalfL = hdot * c.hl + (1 - hdot) * c.hw;
      const oHalfW = hdot * c.hw + (1 - hdot) * c.hl;

      // If obstacle lies in the forward corridor of our chosen path (or in current heading before lane change completes)
      const inBestCorridor = fwdBest > -0.5 && fwdBest < 25.0 && Math.abs(latBest) < pHW + oHalfW + 0.95;
      const inImmediateCur = fwdCur > -0.4 && fwdCur < 18.0 && Math.abs(latCur) < pHW + oHalfW + 0.85;
      if (inBestCorridor || inImmediateCur) {
        const fwdRef = inBestCorridor ? Math.min(fwdBest, fwdCur > 0 ? fwdCur : fwdBest) : fwdCur;
        const clearD = Math.max(0, fwdRef - pHL - oHalfL);
        // When actively steering around an obstacle in an open passing lane, allow controlled passing speed unless very close
        const isOvertaking = Math.abs(bestOffset) > 0.12 && !inBestCorridor;
        const effClearD = isOvertaking ? Math.max(clearD, 5.8) : clearD;
        if (effClearD < minClearAhead) {
          minClearAhead = effClearD;
          leadAlongSpd = c.spd * (c.ux * sinBest + c.uz * cosBest);
        }
        if (isOvertaking && clearD < 8.5) {
          this.speed = Math.min(this.speed, Math.max(5.2, clearD * 1.05));
        }
      }

      // Close-proximity lateral repulsion cushion (< 10.5m)
      if (fwdCur > -1.0 && fwdCur < 10.5 && Math.abs(latCur) < pHW + oHalfW + 1.65) {
        // Steer away from the car (if car is on right latCur > 0, turn left +yaw; if on left latCur < 0, turn right -yaw)
        const awaySign = latCur >= 0 ? 1 : -1;
        const testYaw = bestYaw + awaySign * 0.32;
        const tx = this.pos.x + Math.sin(testYaw) * 5.0;
        const tz = this.pos.z + Math.cos(testYaw) * 5.0;
        if (inTunnel || !(this.collision && this.collision.insideAny(tx, tz, this.pos.y + 0.6))) {
          repulseYawDelta += awaySign * 0.26 * (1 - fwdCur / 11.0);
        }
      }
    }

    bestYaw += THREE.MathUtils.clamp(repulseYawDelta, -0.42, 0.42);

    const yawErr = this._angleDiff(this.yaw, bestYaw);
    const steerInput = THREE.MathUtils.clamp(yawErr * 2.55, -1, 1);
    const yawRateGain = Math.abs(bestOffset) > 0.11 ? 2.85 : 1.95;
    this.yaw += THREE.MathUtils.clamp(yawErr, -1.35, 1.35) * dt * yawRateGain;
    if ((performance.now() - this.lastMouseOrbitTime) * 0.001 > 1.2) {
      this.camYaw += this._angleDiff(this.camYaw, this.yaw) * Math.min(1, 3.5 * dt);
    }

    // Target speed modulation: road-class speed limit, traffic signals, cornering, upcoming route turn, passing, ACC, and AEB
    const roadClass = wp.cls || 'residential';
    const classLimits = {
      motorway: 28.0,
      trunk: 24.0,
      primary: 18.0,
      secondary: 14.0,
      tertiary: 12.0,
      residential: 9.5,
      service: 6.5,
      living_street: 6.0,
      unclassified: 9.5,
    };
    const classSpeedLimit = classLimits[roadClass] || 12.0;

    const cornerFactor = Math.max(0.32, 1.0 - Math.abs(yawErr) * 0.72);
    const turnLookFactor = Math.max(0.38, 1.0 - (wp.turnAngle || 0) * 0.52);
    const approachFactor = THREE.MathUtils.clamp(distToDest / 45.0, 0.28, 1.0);
    let targetFsdSpeed = Math.min(spec.maxSpeed * 0.76, Math.min(26.0, classSpeedLimit)) * cornerFactor * turnLookFactor * approachFactor;

    // Traffic signal compliance: smoothly brake to stop behind stop bar on red signal facing our approach
    let redSignalBraking = false;
    let redSignalHold = false;
    const sigs = this.signals;
    if (sigs && sigs.length > 0) {
      let bestRedFwd = Infinity;
      for (let si = 0; si < sigs.length; si++) {
        const s = sigs[si];
        const dx = s.x - this.pos.x, dz = s.z - this.pos.z;
        const fwd = dx * sinY + dz * cosY;
        const lat = -dx * cosY + dz * sinY;
        if (fwd >= 1.0 && fwd <= 34.0 && Math.abs(lat) < 7.5 && fwd < bestRedFwd) {
          if (Number.isFinite(s.c) && Number.isFinite(s.s)) {
            const faceDot = sinY * s.c - cosY * s.s;
            if (faceDot > -0.45) continue;
          } else if (s.axis !== undefined) {
            const sigAlongX = Boolean(s.axis);
            const carAlongX = Math.abs(sinY) > Math.abs(cosY);
            if (sigAlongX !== carAlongX) continue;
          }
          const phase = s.phase || getSignalPhase(s.key, undefined, s.axis ? 'ew' : 'ns');
          if (phase === 'red') {
            bestRedFwd = fwd;
          }
        }
      }
      if (bestRedFwd < Infinity) {
        const stopDist = Math.max(0, bestRedFwd - 7.5);
        const redBrakeSpeed = Math.min(targetFsdSpeed, stopDist * 0.85);
        targetFsdSpeed = Math.min(targetFsdSpeed, redBrakeSpeed);
        if (stopDist < 1.8 || targetFsdSpeed < this.speed - 0.5) redSignalBraking = true;
        if (stopDist < 1.8) {
          redSignalHold = true;
          this.speed = Math.max(0, this.speed - 30.0 * dt);
          if (this.speed < 0.6) { this.speed = 0; }
        }
      }
    }

    if (Math.abs(bestOffset) > 0.16) {
      // Controlled speed during lane change / overtaking maneuver
      targetFsdSpeed = Math.min(targetFsdSpeed, 13.5);
    }
    if (bestWallDist < 12.0) {
      targetFsdSpeed = Math.min(targetFsdSpeed, Math.max(4.5, bestWallDist * 0.85));
    }

    let throttle = 0;
    let handbrake = false;

    if (minClearAhead < 5.5) {
      // Full Automatic Emergency Braking (AEB) + pre-contact speed clamp
      const safeLead = Number.isFinite(leadAlongSpd) ? Math.max(0, leadAlongSpd) : 0;
      targetFsdSpeed = Math.max(0, safeLead - 3.0);
      this.speed = Math.min(this.speed, Math.max(0, safeLead * 0.75));
      if (minClearAhead < 3.6) {
        this.speed = 0;
      } else {
        this.speed = Math.max(0, this.speed - 42.0 * dt);
      }
      throttle = -1;
      handbrake = true;
    } else if (minClearAhead < 22.0) {
      // Adaptive Cruise Control (ACC)
      const safeLead = Number.isFinite(leadAlongSpd) ? Math.max(0, leadAlongSpd) : 0;
      const accSpd = Math.max(3.0, safeLead + (minClearAhead - 5.5) * 0.88);
      targetFsdSpeed = Math.min(targetFsdSpeed, accSpd);
      throttle = this.speed < targetFsdSpeed ? 1 : -0.55;
    } else if (redSignalHold) {
      throttle = 0;
      handbrake = true;
    } else {
      throttle = this.speed < targetFsdSpeed ? 1 : -0.45;
    }

    // Auto-Reverse Unstick Detection (when wedged against a building or static obstacle)
    const isBlockedByWall = bestWallDist < 3.4 || (!inTunnel && this.collision && this.collision.insideAny(this.pos.x + sinY * (pHL + 0.8), this.pos.z + cosY * (pHL + 0.8), this.pos.y + 0.6));
    if (Math.abs(this.speed) < 0.85 && (isBlockedByWall || (minClearAhead < 2.2 && (!Number.isFinite(leadAlongSpd) || Math.abs(leadAlongSpd) < 0.3)))) {
      this.fsd.stuckTimer = (this.fsd.stuckTimer || 0) + dt;
      if (this.fsd.stuckTimer > 1.15) {
        this.fsd.stuckTimer = 0;
        this.fsd.reverseTimer = 1.25;
        this.fsd.reverseSteer = yawErr >= 0 ? -1 : 1;
        this.fsd.unstickTries = (this.fsd.unstickTries || 0) + 1;
      }
    } else if (this.speed > 1.8) {
      this.fsd.stuckTimer = 0;
    }

    // Progress watchdog: 3 unstick attempts, or 20 s on a road clear of traffic, without getting 15 m away.
    const f = this.fsd;
    if (Math.hypot(this.pos.x - f.anchorX, this.pos.z - f.anchorZ) > 15.0) {
      f.anchorX = this.pos.x;
      f.anchorZ = this.pos.z;
      f.noProgressT = 0;
      f.unstickTries = 0;
    } else if (minClearAhead >= 22.0 && !redSignalHold) {
      f.noProgressT = (f.noProgressT || 0) + dt; // queuing behind traffic or waiting at red light is not being stuck
    }
    if (f.unstickTries >= 3 || f.noProgressT > 20.0) {
      this._fsdBraking = true;
      this._onFsdStuck();
      return { throttle: 0, steerInput: 0, handbrake: true };
    }

    this._fsdBraking = Boolean(handbrake || redSignalBraking || (throttle < -0.1 && this.speed > 1.0));
    return { throttle, steerInput, handbrake };
  }

  /** FSD made no progress: try one detour around the blocked stretch, then hand back control. */
  _onFsdStuck() {
    const f = this.fsd;
    f.noProgressT = 0;
    f.unstickTries = 0;
    if (!f.detoured && this.navigator && this.navigator.avoidAhead(this.pos.x, this.pos.y, this.pos.z)) {
      f.detoured = true;
      this.navigator.routeTo(this.pos, { x: f.destX, z: f.destZ }, f.label || "Destination");
      showVehicleToast("FSD rerouting");
      return;
    }
    this.stopFsd();
    this.speed = 0;
    showVehicleToast("FSD stopped · road blocked");
  }

  setFsdDestination(wx, wz, label = "Destination") {
    const cx = Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, Number(wx) || 0));
    const cz = Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, Number(wz) || 0));
    this.fsd.active = true;
    this.fsd.destX = cx;
    this.fsd.destZ = cz;
    this.fsd.label = label || "Destination";
    this.fsd.stuckTimer = 0;
    this.fsd.reverseTimer = 0;
    this.fsd.anchorX = this.pos.x;
    this.fsd.anchorZ = this.pos.z;
    this.fsd.noProgressT = 0;
    this.fsd.unstickTries = 0;
    this.fsd.detoured = false;
    if (this.navigator) this.navigator.avoid = [];

    const beacon = this._ensureFsdBeacon();
    const terrY = getBeijingTerrainElevation(cx, cz);
    beacon.position.set(cx, terrY, cz);
    beacon.visible = true;

    if (this.navigator) {
      this.navigator.routeTo(
        this.pos,
        { x: cx, z: cz },
        this.fsd.label
      );
    }
    this._updateHud();
    showVehicleToast(`FSD Engaged → ${this.fsd.label}`);
  }

  async setFsdDestinationLatLon(lat, lon, label = "Destination") {
    const numLat = Number(lat);
    const numLon = Number(lon);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return;
    const o = this.worldOrigin || BEIJING_DEFAULT_ORIGIN;
    const wx = (numLon - o.centerLon) * o.mPerDegLon;
    const wz = (o.centerLat - numLat) * o.mPerDegLat;
    if (Math.hypot(wx, wz) > HALF_WORLD * 0.92) {
      await this.teleportToLocation(numLat, numLon, label, label);
      const fwdX = this.pos.x + Math.sin(this.yaw) * 420;
      const fwdZ = this.pos.z + Math.cos(this.yaw) * 420;
      this.setFsdDestination(fwdX, fwdZ, label);
    } else {
      this.setFsdDestination(wx, wz, label);
    }
  }

  toggleFsd() {
    if (this.fsd && this.fsd.active) {
      this.stopFsd();
      showVehicleToast(getLang() === "zh" ? "自动驾驶已关闭" : "FSD Disengaged");
      return;
    }
    if (this.navigator && this.navigator.active && this.navigator.dest) {
      this.setFsdDestination(this.navigator.dest.x, this.navigator.dest.z, this.fsd.label || (getLang() === "zh" ? "导航终点" : "Destination"));
      return;
    }
    if (this.fsd && (this.fsd.destX !== 0 || this.fsd.destZ !== 0)) {
      const d = Math.hypot(this.fsd.destX - this.pos.x, this.fsd.destZ - this.pos.z);
      if (d > 25) {
        this.setFsdDestination(this.fsd.destX, this.fsd.destZ, this.fsd.label || (getLang() === "zh" ? "巡航目标" : "Destination"));
        return;
      }
    }
    const dist = this.mode === "airliner" ? 2400 : this.mode === "helicopter" ? 850 : 480;
    const tx = this.pos.x + Math.sin(this.yaw) * dist;
    const tz = this.pos.z + Math.cos(this.yaw) * dist;
    const cruiseLabel = this.currentRoadName || (getLang() === "zh" ? "前方道路巡航" : "Cruise Ahead");
    this.setFsdDestination(tx, tz, cruiseLabel);
  }

  stopFsd() {
    if (!this.fsd) return;
    this.fsd.active = false;
    if (this.fsd.beaconMesh) this.fsd.beaconMesh.visible = false;
    if (this.navigator) this.navigator.clearRoute();
    this._updateHud();
  }

  _onFsdArrived() {
    if (!this.fsd || !this.fsd.active) return;
    const lbl = this.fsd.label || (getLang() === "zh" ? "终点" : "Destination");
    this.fsd.active = false;
    if (this.fsd.beaconMesh) this.fsd.beaconMesh.visible = false;
    if (this.navigator) this.navigator.clearRoute();
    this._updateHud();
    showVehicleToast(getLang() === "zh" ? `自动驾驶到达 · ${lbl}` : `FSD Arrived · ${lbl}`);
  }

  _updateHighAltitudeHorizonAndLod(camAlt) {
    if (this.horizonSkirtMesh) {
      this.horizonSkirtMesh.position.x = this.camera.position.x;
      this.horizonSkirtMesh.position.z = this.camera.position.z;
      const su = this.horizonSkirtMesh.material?.uniforms;
      if (su) {
        if (su.uCamPos) su.uCamPos.value.copy(this.camera.position);
        const skyU = this.skyDome?.uniforms;
        if (su.uHorizonColor) {
          const hazeCol = skyU?.uHazeColor?.value;
          if (hazeCol && (skyU?.uHaze?.value ?? 0) > 0) {
            su.uHorizonColor.value.copy(hazeCol);
          } else {
            su.uHorizonColor.value.copy(SURFACE_UNIFORMS.uSkyHorizon.value).convertLinearToSRGB();
          }
        }
        if (skyU) {
          if (su.uGlow && skyU.uGlow) su.uGlow.value = skyU.uGlow.value;
          if (su.uSunDir && skyU.uSunDir) su.uSunDir.value.copy(skyU.uSunDir.value);
          if (su.uCityGlow && skyU.uCityGlow) su.uCityGlow.value = skyU.uCityGlow.value;
          if (su.uFogMix && skyU.uFogMix) su.uFogMix.value = skyU.uFogMix.value;
          if (su.uFogColor && skyU.uFogColor) su.uFogColor.value.copy(skyU.uFogColor.value);
        }
        if (su.uFogDensity) su.uFogDensity.value = this.scene.fog?.density ?? 0.00011;
        if (su.uSunIntensity) su.uSunIntensity.value = SURFACE_UNIFORMS.uLightLevel.value;
        if (su.uOceanFactor) {
          let waterChunks = 0;
          for (const grp of this.loadedChunks.values()) {
            const mask = grp.userData?.waterMask;
            const maskBits = mask && (mask.bits || mask.bytes);
            if (maskBits) {
              for (let i = 0; i < maskBits.length; i += 16) {
                if (maskBits[i] !== 0) { waterChunks++; break; }
              }
            }
          }
          const waterRatio = this.loadedChunks.size > 0 ? waterChunks / this.loadedChunks.size : 0;
          su.uOceanFactor.value = THREE.MathUtils.clamp((waterRatio - 0.22) / 0.28, 0.0, 1.0);
        }
      }
      const oceanFactor = su?.uOceanFactor?.value ?? 0;
      this.horizonSkirtMesh.position.y = -0.65 + (this.seaState?.tideOffset || 0) * oceanFactor;
    }
    if (this.skylineInstanced) {
      this.skylineInstanced.visible = camAlt <= 620;
    }
    const [pcx, pcz] = this.worldToChunk(this.pos.x, this.pos.z);
    const centerOx = -HALF_WORLD + pcx * CHUNK_SIZE + 500;
    const centerOz = -HALF_WORLD + pcz * CHUNK_SIZE + 500;
    SURFACE_UNIFORMS.uChunkCenter.value.set(centerOx, centerOz);
    SURFACE_UNIFORMS.uCamAlt.value = camAlt;

    let ring2Complete = LOAD_RADIUS >= 2;
    if (ring2Complete && this.loadedChunks) {
      for (let dx = -2; dx <= 2 && ring2Complete; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) < 2 && Math.abs(dz) < 2) continue;
          const cx = pcx + dx, cz = pcz + dz;
          if (cx >= 0 && cx < GRID_DIM && cz >= 0 && cz < GRID_DIM && !this.loadedChunks.has(`${cx},${cz}`)) {
            ring2Complete = false;
            break;
          }
        }
      }
    }
    const maxR = ring2Complete ? 2500.0 : 1500.0;
    SURFACE_UNIFORMS.uChunkFadeInner.value = maxR * 0.54;
    SURFACE_UNIFORMS.uChunkFadeOuter.value = maxR * 0.94;

    if (this.loadedChunks) {
      for (const group of this.loadedChunks.values()) {
        const ud = group.userData;
        const sg = ud && ud.subGroups;
        if (!sg) continue;
        const cheb = Math.max(Math.abs((ud.cx ?? pcx) - pcx), Math.abs((ud.cz ?? pcz) - pcz));
        if (camAlt > 320) {
          if (sg.facilities) sg.facilities.visible = false;
          if (sg.markings) sg.markings.visible = false;
          if (sg.vegetation) sg.vegetation.visible = false;
          if (sg.buildings && (camAlt > 600 || cheb >= 2)) {
            sg.buildings.visible = false;
          }
          if (sg.roads) {
            sg.roads.visible = ring2Complete || cheb <= 1;
          }
        } else if (sg.roads && !sg.roads.visible) {
          sg.roads.visible = true;
        }
      }
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this._guardFrameSteps();
    try {
      this._frame();
    } catch (err) {
      this._frameFailed(err);
    }
  }

  /** Wraps the FRAME_STEPS methods (also ones created or replaced later): 3 throws in a row switch a step off. */
  _guardFrameSteps() {
    for (const [owner, method] of FRAME_STEPS) {
      const obj = this[owner];
      const fn = obj && obj[method];
      if (typeof fn !== "function" || fn.guarded) continue;
      const step = `${owner}.${method}`;
      let fails = 0;
      let logged = false;
      const guarded = function (...args) {
        if (fails >= 3) return undefined;
        try {
          const result = fn.apply(this, args);
          fails = 0;
          return result;
        } catch (err) {
          fails++;
          if (!logged) console.error(`[frame] ${step} failed`, err);
          logged = true;
          if (fails === 3) console.error(`[frame] ${step} failed 3 frames in a row; switched off`);
          return undefined;
        }
      };
      guarded.guarded = true;
      obj[method] = guarded;
    }
  }

  /** Something outside the guarded steps threw: log each distinct error once and still draw the frame. */
  _frameFailed(err) {
    const seen = (this._frameErrors ||= new Set());
    const msg = String(err?.message || err);
    if (!seen.has(msg) && seen.size < 20) {
      seen.add(msg);
      console.error("[frame] update failed; still rendering", err);
    }
    try {
      this.renderer.render(this.scene, this.camera);
    } catch {
      // the renderer itself is what failed
    }
  }

  _frame() {
    this._rendering = true;

    const rawDt = Math.min(0.05, this.clock.getDelta());
    const dt = this.kaiju ? this.kaiju.scaleDt(rawDt) : rawDt; // [kaiju] pause / death slow-mo
    const inLaunch = this.spaceLaunch && this.spaceLaunch.isControllingCamera();
    const inOuterSpace = this.spaceLaunch && this.spaceLaunch.isInOuterSpace();
    if (!inLaunch) {
      this._updatePhysics(dt);
      this._tickDriftSmokePool(dt);
      if (this.kaiju) this.kaiju.update(dt, rawDt); // [kaiju]
      if (this.walkerWeapons) this.walkerWeapons.update(dt);
      if (this.weaponPickups) this.weaponPickups.update(dt); // [weapon-pickups]
      this.parkedCars.update(dt); // [parked-cars]
      this.carjack.update(dt); // [polish] after the physics step: drives the avatar during a carjack
      this._updateCamera(dt);
    }
    if (this.propertyInspector) this.propertyInspector.update(dt); // [feature/property-inspector]
    if (this.spaceLaunch) this.spaceLaunch.update(dt); // [feature/space-launch]
    if (inOuterSpace) {
      if (this.quality) this.quality.update(rawDt);
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.nitroFx) this.nitroFx.update(dt); // [nitro-fx] after the camera: shake + world-space boost effects
    if (!this._prefersReducedMotion()) this.collision.applyCameraShake(this.camera, dt); // fix/water: impact shake
    else this.collision.shake = 0;
    if (this.kaiju) this.kaiju.postCamera(dt, rawDt); // [kaiju]
    // [integration] atmosphere first: daylight/sun/weather are then current for traffic, street, places and shadows
    if (this.atmosphere) this.atmosphere.update(dt); // feature/atmosphere
    this._updateStreamingChunks(false);
    this._processChunkBuildQueue(5.5);
    this.traffic.update(dt, this.pos, this.loadedChunks);
    if (this.maritime) this.maritime.update(dt); // [feature/ferries-ships]
    this.streetFeatures.update(dt, this.camera.position, this.loadedChunks, this.layerVisibility, this.worldOrigin); // [feature/street]
    this.streetDetail.update(dt, this.camera.position, this.loadedChunks, this.worldOrigin, this.layerVisibility); // [feature/street-detail]
    this.vegetation.update(this.camera, this.loadedChunks, dt); // [feature/vegetation]
    if (this.places) this.places.update(dt, this.camera, this.pos, this.loadedChunks); // feature/places
    if (this.airliner) this.airliner.updateAmbient(dt, this.pos);
    if (this.railTransit) this.railTransit.update(dt); // [feature/rail-transit]
    if (this.liveSky) this.liveSky.update(dt); // [live-sky-weather] after places: may hide simulated jets
    if (this.liveWeather) this.liveWeather.update(dt); // [live-sky-weather]
    if (this.aurora) this.aurora.update(dt); // [aurora]
    if (this.seaState) this.seaState.update(dt); // [sea-state] after live weather (reads its wind)
    if (this.satellites) this.satellites.update(dt); // [satellites]
    if (this.reflections) this.reflections.update(dt, [this.vehicleMesh, this.avatarMesh, this.heliMesh]); // [hero-vehicles]
    if (this.venueRides) this.venueRides.update(dt, this.camera, this.loadedChunks); // [venues]
    if (this.poiVenues) this.poiVenues.update(dt); // [venues-poi]
    if (this.placesInfo) this.placesInfo.update(dt); // places-info
    if (this.landmarks) this.landmarks.update(dt); // feature/famous-landmarks
    if (this.scenicTour) this.scenicTour.update(dt);
    if (this.wildlife) this.wildlife.update(dt);
    this._updateHud();

    if (this.skyDome && this.skyDome.mesh) {
      this.skyDome.mesh.position.copy(this.camera.position);
    }
    if (this.playerLight) {
      const camDx = this.camera.position.x - this.pos.x;
      const camDz = this.camera.position.z - this.pos.z;
      const camLen = Math.hypot(camDx, camDz) || 1;
      const fwdX = camDx / camLen;
      const fwdZ = camDz / camLen;
      this.playerLight.position.set(
        this.pos.x + fwdX * 3.5 - fwdZ * 2.5,
        this.pos.y + 7.5,
        this.pos.z + fwdZ * 3.5 + fwdX * 2.5
      );
    }

    const camTerrY = getBeijingTerrainElevation(this.camera.position.x, this.camera.position.z);
    const camAlt = Math.max(2.0, this.camera.position.y - camTerrY);
    if (this.ambientAudio) {
      const playerTerrY = getBeijingTerrainElevation(this.pos.x, this.pos.z);
      const curAlt = Math.max(0, this.pos.y - playerTerrY);
      const curSpeed = (this.mode === "airliner" && this.airliner)
        ? Math.abs(this.airliner.speed || this.speed || 0)
        : Math.abs(this.speed || 0);
      const inWater = this.mode === "boat" || Boolean(this.water && (this.water.sink || (!this.water._roadSupports(this.pos.x, this.pos.z) && this.water.isPointInWater(this.pos.x, this.pos.z))));
      this._inWater = inWater;
      this._nearWaterCheckT = (this._nearWaterCheckT || 0) - rawDt;
      if (inWater) {
        this._nearWater = true;
      } else if (this._nearWaterCheckT <= 0) {
        this._nearWaterCheckT = 0.25;
        let nw = false;
        if (this.water && typeof this.water.isPointInWater === "function") {
          const r = 28.0;
          nw = this.water.isPointInWater(this.pos.x + r, this.pos.z) ||
            this.water.isPointInWater(this.pos.x - r, this.pos.z) ||
            this.water.isPointInWater(this.pos.x, this.pos.z + r) ||
            this.water.isPointInWater(this.pos.x, this.pos.z - r);
        }
        this._nearWater = nw;
      }
      try {
        this.ambientAudio.update(rawDt, {
          mode: this.mode,
          speed: curSpeed,
          alt: curAlt,
          inWater: !!this._inWater,
          nearWater: !!this._nearWater,
          driftSlip: this._driveDriftSlip || 0,
        });
      } catch (_) {}
    }

    let baseShadowBounds;
    if (camAlt <= 25.0) {
      baseShadowBounds = 165.0;
    } else if (camAlt < 120.0) {
      const tLow = (camAlt - 25.0) / 95.0;
      const sLow = tLow * tLow * (3.0 - 2.0 * tLow);
      baseShadowBounds = THREE.MathUtils.lerp(165.0, 550.0, sLow);
    } else {
      const tHigh = Math.min(1.0, (camAlt - 120.0) / 480.0);
      baseShadowBounds = THREE.MathUtils.lerp(550.0, 1600.0, tHigh);
    }
    const targetShadowBounds = baseShadowBounds * QUALITY.shadowDist; // [ui-mobile]
    const tBias = THREE.MathUtils.clamp((camAlt - 25.0) / 95.0, 0.0, 1.0);
    const sBias = tBias * tBias * (3.0 - 2.0 * tBias);
    this.sunLight.shadow.normalBias = THREE.MathUtils.lerp(0.28, 0.75, sBias);
    this.sunLight.shadow.bias = THREE.MathUtils.lerp(-0.0004, -0.0005, sBias);
    if (Math.abs(this.currentShadowBounds - targetShadowBounds) > 6.0) {
      this.currentShadowBounds = targetShadowBounds;
      const sc = this.sunLight.shadow.camera;
      sc.left = -targetShadowBounds;
      sc.right = targetShadowBounds;
      sc.top = targetShadowBounds;
      sc.bottom = -targetShadowBounds;
      sc.updateProjectionMatrix();
    }

    const activeYaw = this.mode === "freecam" ? this.freeCamYaw : this.camYaw + this.camYawOffset;
    const activePitch =
      this.mode === "freecam" ? this.freeCamPitch : this.camMode === "topdown" ? -1.35 : -this.camPitch;
    const horizFactor = Math.max(0.0, Math.cos(activePitch));
    const fwdShift = horizFactor * Math.min(360, this.currentShadowBounds * 0.34);

    const rawFocusX = this.camera.position.x + Math.sin(activeYaw) * fwdShift;
    const rawFocusZ = this.camera.position.z + Math.cos(activeYaw) * fwdShift;
    const mapSize = this.sunLight.shadow.mapSize.x || 2048;
    const texelSize = (2.0 * this.currentShadowBounds) / mapSize;
    const focusX = Math.round(rawFocusX / texelSize) * texelSize;
    const focusZ = Math.round(rawFocusZ / texelSize) * texelSize;
    if (focusX !== this._lastShadowFocusX || focusZ !== this._lastShadowFocusZ) {
      this._lastShadowFocusX = focusX;
      this._lastShadowFocusZ = focusZ;
      const focusY = Math.round(getBeijingTerrainElevation(focusX, focusZ) / texelSize) * texelSize;
      this.sunLight.target.position.set(focusX, focusY, focusZ);
      const sunDist = 2600;
      this.sunLight.position.set(
        focusX + this.sunDir.x * sunDist,
        focusY + this.sunDir.y * sunDist,
        focusZ + this.sunDir.z * sunDist
      );
    }

    if (this.mapSystem) {
      const minimapYaw = this.mode === "freecam" ? this.freeCamYaw : this.yaw;
      this.mapSystem.updateMinimap(this.pos, minimapYaw, this.loadedChunks);
    }

    if (this.quality) this.quality.update(rawDt); // [ui-mobile] governor, chunk detail distance, shadows
    this._updateHighAltitudeHorizonAndLod(camAlt);
    this.renderer.render(this.scene, this.camera);
  }
}

const app = new WorldExplorerApp();
if (typeof window !== "undefined") window.app = app;
// Promise rejections that nothing handled: log each distinct one once rather than on every occurrence.
const seenRejections = new Set();
window.addEventListener("unhandledrejection", (e) => {
  const msg = String(e.reason?.message || e.reason);
  e.preventDefault();
  if (seenRejections.has(msg) || seenRejections.size >= 50) return;
  seenRejections.add(msg);
  console.error("[unhandled rejection]", e.reason);
});
app.start().catch((err) => {
  console.error(err);
  window.__loading?.fail(`Couldn't start: ${err?.message || err}`);
});
