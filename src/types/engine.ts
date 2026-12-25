export type EngineCategory =
  | 'automotive'
  | 'motorcycle'
  | 'heavy'
  | 'aircraft'
  | 'experimental';

export type EngineLayout =
  | 'V8_CROSS'
  | 'V8_FLAT'
  | 'V10_ODD'
  | 'V10_EVEN'
  | 'V12'
  | 'FLAT6'
  | 'I6'
  | 'I5'
  | 'I4'
  | 'BOXER4'
  | 'ROTARY2'
  | 'ROTARY4'
  | 'VTWIN'
  | 'SINGLE_2T'
  | 'TRIPLE_2T'
  | 'DIESEL_I6'
  | 'RADIAL9';

export type AspirationType = 'NA' | 'TURBO' | 'TWIN_TURBO' | 'SUPERCHARGED';

export type ExhaustType =
  | 'stock_touring'
  | 'sport_catback'
  | 'chambered_muscle'
  | 'titanium_race'
  | 'straight_pipe'
  | 'expansion_chamber'
  | 'open_stubs'
  | 'diesel_stack';

export type HeaderType =
  | 'cast_manifold'
  | 'equal_length'
  | 'unequal_length'
  | 'tri_y'
  | 'long_tube'
  | 'inconel_f1'
  | 'individual_stubs';

export type IntakeType =
  | 'stock_airbox'
  | 'cold_air_cone'
  | 'itb_trumpets'
  | 'velocity_stacks'
  | 'compressor_plenum';

export type BovType = 'recirc' | 'atmospheric' | 'flutter_surge';

export type SuperchargerType = 'roots' | 'twin_screw' | 'centrifugal';

export type RevLimiterType = 'fuel_cut' | 'ignition_cut' | 'race_bounce';

export type AcousticEnvironment =
  | 'dyno_cell'
  | 'trackside'
  | 'tunnel'
  | 'cabin'
  | 'anechoic';

export type IgnitionState = 'OFF' | 'CRANKING' | 'RUNNING' | 'STALLING';

export interface FiringEvent {
  cylinder: number;
  /** Firing angle in degrees inside [0, cycleDeg) */
  angleDeg: number;
  /** Bank index: 0 = left / single, 1 = right */
  bank: 0 | 1;
  /** Physical primary runner length in meters for wave propagation delay */
  runnerLengthM: number;
  /** Cylinder-to-cylinder acoustic amplitude weighting */
  volumeScale: number;
}

export interface TorquePoint {
  rpm: number;
  nm: number;
}

export interface FormantSpec {
  freqHz: number;
  q: number;
  gainDb: number;
}

export interface EngineAcousticProfile {
  /** Fundamental blowdown pulse rise time in milliseconds */
  attackMs: number;
  /** Fundamental blowdown pulse decay time in milliseconds */
  decayMs: number;
  /** Secondary gas-scavenging tail decay in milliseconds */
  tailMs: number;
  /** Harmonic brightness multiplier (0.4 .. 2.2) */
  brightness: number;
  /** Sub-harmonic body rumble factor (0 .. 1.6) */
  subWeight: number;
  /** Metallic combustion edge / ping (0 .. 1.5) */
  metallicEdge: number;
  /** Raspy turbulence / exhaust crackle energy (0 .. 1.5) */
  rasp: number;
  /** Cycle-to-cycle combustion variability at idle (0 .. 0.45) */
  idleCov: number;
  /** Cam lope periodic amplitude/timing modulation at idle (0 .. 0.5) */
  camLope: number;
  /** Base bank-to-bank collector crossover mix (0 = independent duals, 1 = single collector) */
  bankCrossMix: number;
  /** Primary exhaust waveguide length in meters */
  pipeLengthM: number;
  /** Base exhaust waveguide feedback coefficient (clamped <= 0.85) */
  waveguideFeedback: number;
  /** Exhaust waveguide damping factor (0.1 .. 0.9) */
  waveguideDamping: number;
  /** 3-band engine-specific acoustic formant resonances */
  formants: [FormantSpec, FormantSpec, FormantSpec];
  /** Intake induction formant center frequency */
  intakeFreqHz: number;
  /** Intake induction level (0 .. 1.5) */
  intakeGain: number;
  /** Mechanical valvetrain / gear / injector clatter level (0 .. 1.5) */
  mechanicalGain: number;
  /** Asymmetric waveshaper drive (1.0 .. 5.5) */
  saturationDrive: number;
  /** Asymmetric bias for even/odd harmonic sculpting */
  saturationBias: number;
  /** Compression-ignition diesel knock intensity (0 .. 1.5) */
  dieselKnock: number;
  /** Number of propeller blades (0 if not aircraft) */
  propBlades: number;
  /** Air-cooled cooling fan whine ratio (0 if liquid cooled) */
  coolingFanGain: number;
  /** Two-stroke expansion chamber resonance multiplier */
  expansionChamberQ: number;
  /** Stereo panning width for left/right exhaust banks (0 .. 1) */
  stereoWidth: number;
  /** Default overrun crackle/pop intensity (0 .. 1.2) */
  overrunPopDefault: number;
}

export interface EngineSpec {
  id: string;
  name: string;
  shortName: string;
  code: string;
  category: EngineCategory;
  layout: EngineLayout;
  cylinders: number;
  /** Displacement in liters (cc / 1000) */
  displacementL: number;
  cycleDeg: 360 | 720;
  aspiration: AspirationType;
  firingOrder: string;
  firingEvents: FiringEvent[];
  idleRpm: number;
  redlineRpm: number;
  maxRpm: number;
  /** Effective rotational inertia in kg·m² */
  flywheelInertia: number;
  /** Base naturally aspirated or baseline torque curve */
  torqueCurve: TorquePoint[];
  /** Approximate peak power string/number for cards */
  peakHp: number;
  peakTorqueNm: number;
  /** Vehicle mass in kg used for in-gear acceleration simulation */
  vehicleMassKg: number;
  /** Drag coefficient * frontal area */
  dragAreaM2: number;
  /** Final drive ratio */
  finalDrive: number;
  /** Wheel radius in meters (ignored/prop-mapped for aircraft) */
  wheelRadiusM: number;
  /** Forward gear ratios (1st .. Nth) */
  gearRatios: number[];
  /** Reverse ratio (positive magnitude) */
  reverseRatio: number;
  /** True if direct-drive / propeller aircraft (no road wheels) */
  isAircraft?: boolean;
  /** True if diesel compression-ignition (supports Jake brake) */
  isDiesel?: boolean;
  /** True if rotary engine (apex/eccentric shaft geometry) */
  isRotary?: boolean;
  /** Accent color hex unique to engine card identity */
  accentColor: string;
  /** Short evocative engineering description */
  description: string;
  /** Key acoustic landmarks users should listen for */
  acousticNotes: string;
  /** Default forced-induction configuration */
  defaultTurbo?: {
    enabled: boolean;
    size: number;
    targetBoostBar: number;
    bovType: BovType;
  };
  defaultSupercharger?: {
    enabled: boolean;
    type: SuperchargerType;
    pulleyRatio: number;
    whineLevel: number;
  };
  defaultExhaust: ExhaustType;
  defaultHeader: HeaderType;
  defaultIntake: IntakeType;
  defaultRevLimiterType: RevLimiterType;
  acoustics: EngineAcousticProfile;
  /** Maximum coolant temp in °C */
  operatingTempC: number;
  /** Nominal oil pressure at redline in bar */
  maxOilPressureBar: number;
  /** Cranking RPM target during ignition start */
  crankRpm: number;
  /** Starter motor duration before catch (seconds) */
  starterDurationS: number;
}

export interface EngineTuning {
  exhaustType: ExhaustType;
  headerType: HeaderType;
  /** 0 = quiet baffled, 1 = wide-open valve */
  exhaustValve: number;
  mufflerLevel: number;
  overrunPopLevel: number;
  intakeType: IntakeType;
  turboEnabled: boolean;
  /** 0.3 (small snappy) .. 1.0 (huge laggy) */
  turboSize: number;
  targetBoostBar: number;
  bovType: BovType;
  superchargerEnabled: boolean;
  superchargerType: SuperchargerType;
  pulleyRatio: number;
  superchargerWhine: number;
  idleRpm: number;
  revLimiterRpm: number;
  revLimiterType: RevLimiterType;
  /** Displacement scale multiplier (0.7 .. 1.4) */
  displacementScale: number;
  /** Flywheel inertia multiplier (0.5 .. 1.8) */
  inertiaScale: number;
  /** True enables Jake brake on diesel deceleration */
  jakeBrakeEnabled: boolean;
}

export interface ExhaustAcousticParams {
  bankCrossMix: number;
  pipeLengthM: number;
  waveguideFeedback: number;
  waveguideDamping: number;
  lowpassCutoffHz: number;
  chamberFreqHz: number;
  chamberQ: number;
  chamberGainDb: number;
  runnerScaleL: number;
  runnerScaleR: number;
  /** Override to force equal-length vs unequal-length primary runners */
  forceEqualRunners: boolean;
  forceUnequalRunners: boolean;
  flowEfficiency: number;
  brightnessMult: number;
  overrunMult: number;
  exhaustGain: number;
}

export type ColdStartStage =
  | 'OFF'
  | 'PRIME'
  | 'CRANKING'
  | 'CATCH_FLARE'
  | 'COLD_IDLE'
  | 'WARM'
  | 'SHUTOFF';

export interface SimulationState {
  engineId: string;
  ignitionState: IgnitionState;
  rpm: number;
  targetIdleRpm: number;
  /** 0 .. 1 driver throttle command */
  throttle: number;
  /** 0 .. 1 brake command */
  brake: number;
  /** 0 .. 1 engine torque load fraction */
  load: number;
  /** Gear: -1 = Reverse, 0 = Neutral, 1..N = forward gear */
  gear: number;
  autoTransmission: boolean;
  tractionControl: boolean;
  tcActive: boolean;
  autoDrive: boolean;
  revLimiterActive: boolean;
  /** Exhaust/intake manifold gauge pressure in bar (negative = vacuum) */
  boostBar: number;
  /** Normalized turbo shaft speed 0 .. 1.2 */
  turboSpool: number;
  /** Momentary BOV / compressor surge trigger 0 .. 1 */
  bovEvent: number;
  /** Supercharger bypass ratio 0 .. 1 */
  superchargerLoad: number;
  /** Vehicle road speed in km/h (or airspeed proxy for aircraft) */
  speedKmh: number;
  /** Current engine power in kW */
  powerKw: number;
  /** Current engine torque in Nm */
  torqueNm: number;
  /** Coolant/cylinder-head temp in °C */
  engineTempC: number;
  /** Oil pressure in bar */
  oilPressureBar: number;
  /** Warmup enrichment factor 0 (cold) .. 1 (warm) */
  warmupFactor: number;
  /** True when diesel Jake brake is hammering on overrun */
  jakeBrakeActive: boolean;
  /** Crank angle degrees (0 .. cycleDeg) for live cylinder visualizer */
  crankAngleDeg: number;
  /** Most recently fired cylinder index (1-based) */
  lastFiredCylinder: number;
  /** Starter crank timer */
  crankTimerS: number;
  /** Current simulation elapsed seconds */
  elapsedS: number;
  /** Simulated exhaust gas temperature in °C */
  exhaustTempC: number;
  /** Rev blip timer */
  revBlipActive: boolean;
  /** Shift cut timer (seconds) for crisp upshift audio/torque cut */
  shiftCutTimerS: number;
  /** Active auto-drive phase label */
  autoDrivePhase: string;
  /** Cold-start catch bark / enrichment flare intensity (0 .. 1) */
  startupFlare: number;
  /** Normalized cranking progress (0 .. 1) */
  crankProgress: number;
  /** Current cold-start / thermal / shutoff phase */
  coldStartStage: ColdStartStage;
  /** Normalized engine shutoff spin-down intensity (0 .. 1) */
  shutoffSpinDown: number;
}

export interface PresetData {
  id: string;
  name: string;
  description: string;
  engineId: string;
  tuning: EngineTuning;
  builtIn?: boolean;
  createdAt: string;
}

export interface AppSettings {
  masterVolume: number;
  acousticEnvironment: AcousticEnvironment;
  outputDeviceId: string;
  speedUnit: 'kmh' | 'mph';
  powerUnit: 'hp' | 'kw';
  dspSampleMix: number;
  autoCheckUpdates: boolean;
  lastUpdateCheckAt: string | null;
  postponedVersion: string | null;
}

export interface SampleZoneMeta {
  id: string;
  name: string;
  rpm: number;
  onLoad: boolean;
  fileName: string;
  buffer?: AudioBuffer;
}

export interface AudioDiagnostics {
  initialized: boolean;
  contextState: string;
  sampleRate: number;
  baseLatencyMs: number;
  workletActive: boolean;
  setSinkIdSupported: boolean;
  activeOutputDevice: string;
  provenance: 'dsp' | 'hybrid';
  loadedSampleCount: number;
  peakLevelDb: number;
  rmsLevelDb: number;
  errorMessage: string | null;
}
