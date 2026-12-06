import type { Position } from "./network";
import type { ConnectionStatus } from "./entrance-evidence";
import type { WheelchairType, assessRouteEvidence, CheckName } from "./route-accessibility";
import type { WheelchairMode } from "./wheelchair";
import type { CriticalGap, RouteRanking, rankWheelchairRoutes } from "./wheelchair-ranking";
import type { RiskSegment } from "./wheelchair-segment-risk";
import type { phase8Endpoint } from "./phase8-endpoints";
import type { diagnoseRouting } from "./routing";
import type { SurveyGuide } from "./survey-guide";

export type EndpointType="OUTDOOR_POINT"|"PLACE_APPROACH"|"FACILITY_ENTRANCE"|"INDOOR_DESTINATION"|"TRANSIT_ACCESS";
export type MovementStatus="complete_connected"|"approach_only"|"endpoint_unverified"|"blocked"|"no_route";
export type RouteEndpoint = { position: Position; entranceId?: string; placeId?:string; type?:EndpointType };
export type ExternalSearchInput = {
  origin: RouteEndpoint; destination: RouteEndpoint; wheelchair: boolean;
  avoidSteps: boolean; verifiedOnly: boolean; wheelchairMode?:WheelchairMode; maxSlope?: number; maxDistance?: number;
  wheelchairType?:WheelchairType; maxKerbMeters?:number; minWidthMeters?:number;
  localOnly?:boolean;
  allowApproach?:boolean;
  allowDetour?:boolean;
  walkingAid?:boolean;
  preferElevator?:boolean;
  /** Korea-time "YYYY-MM-DDTHH:mm" the trip starts; opening hours are checked at this moment. Omitted means now. */
  departAt?:string;
};
export type DisplayLastMeter = {
  status:ConnectionStatus; representativePoint:Position|null; entrancePoint:Position|null; providerSnappedPoint:Position|null;
  connectedGraphNodeId:string|null; entranceToSnapMeters:number|null;
  documentedOuterWidth?:{meters:number;source:{sourceUrl?:string}}|null;
  entranceId?:string|null; alternativeEntrance?:boolean;
  graphPoint?:Position|null; requestedToGraphMeters?:number|null;
  experimentalConnector?:{from:Position;to:Position;meters:number};
};
export type DisplayRoute = {
  id: string; source: "phase55" | "ors" | "valhalla"; profile: "walk" | "wheelchair";
  geometry: Position[]; distance: number; seconds: number; unknownRatio: number;
  originConnected: boolean; destinationConnected: boolean; warnings: string[];
  attribution: string; role?: string;
  routeAssessment?:ReturnType<typeof assessRouteEvidence>;
  lastMeter?:{origin:DisplayLastMeter;destination:DisplayLastMeter};
  survey?:SurveyGuide;
  evidenceScore?:number; unknownItems?:string[]; knownSteps?:boolean|null;
  dataUpdatedAt?:string|null; collectedAt?:string|null; recommendationReason?:string;
  evidenceLegs?:{geometry:Position[];recorded:boolean}[];
  ranking?:RouteRanking;
  criticalGaps?:CriticalGap[];
  segmentRisks?:RiskSegment[];
  obstacleEvidenceCoverage?:number;
  observedObstacles?:number;
  recordedProvider?:boolean;
  usesElevator?:boolean;
  movement?:{status:MovementStatus;originType:EndpointType;destinationType:EndpointType;facilityEntryVerified:false;
    outdoor:{meters:number;estimatedSeconds:number;source:string;failedChecks:CheckName[];unresolvedChecks:CheckName[]};
    destinationEntry:"not_requested"|"unverified"|"restricted";originAccess:"connected"|"unverified"};
};
export type ExternalSearchResponse = {
  routes: DisplayRoute[];
  providers: { provider: string; status: string; attempted: boolean; elapsedMs: number }[];
  reason?: string;
  notice?: string;
  movementStatus?:MovementStatus;
  rejectedChecks?:CheckName[];
  providerRejected?:number;
  rankingSummary?:ReturnType<typeof rankWheelchairRoutes>["summary"];
  failureCodes?:RouteFailureCode[];
  trace?:{
    checkedAt:string; profile:ExternalSearchInput;
    origin:ReturnType<typeof phase8Endpoint>["trace"]; destination:ReturnType<typeof phase8Endpoint>["trace"];
    pairs:{originId:string;destinationId:string;candidateCount:number;failure?:string}[];
    graph?:ReturnType<typeof diagnoseRouting>;
    geometryRejected?:number; savedCandidates?:number; rankingInput?:number; rankingOutput?:number;
    officialNotice:"not_needed"|"offline_replay"|"checked"|"unavailable"|"active";
    timing?:Record<string,number>;
    nearbyAudit?:Record<string,{indexed:number;nearestEligibleMeters:number|null;widerDiagnosticMeters:number|null}>;
    outdoorSnaps?:Record<"origin"|"destination",{id:string;meters:number;documented:boolean;edgeIds:string[];
      projection?:{edgeId:string;fraction:number}}[]>;
  };
  diagnostics?: {localFailure:string; originPartial:Position[]; destinationPartial:Position[];
    originMapped:boolean; destinationMapped:boolean};
};
export type RouteFailureCode="ENTRANCE_VERIFIED_CLOSED"|"ENTRANCE_STATUS_UNKNOWN"|"ENTRANCE_ID_MISMATCH"|
  "ENTRANCE_SNAP_FAILED"|"OUTDOOR_NETWORK_NOT_FOUND"|"REQUEST_RESTRICTION"|"GRAPH_COMPONENT_DISCONNECTED"|"GRAPH_NO_VALID_PATH"|
  "VERIFIED_ACCESSIBILITY_BLOCK"|"PROVIDER_NO_CANDIDATE"|"PROVIDER_REQUEST_FAILED"|"ROUTE_TIMEOUT"|"GEOMETRY_INVALID"|"RANKING_REJECTED"|"UNKNOWN_FAILURE";
